import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import dotenv from 'dotenv';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  addCreation,
  createMediaFilename,
  deleteCreation,
  ensureStorageReady,
  findCreationByFilename,
  findCreationById,
  listCreations,
  resolveSafeMediaPath,
  type CreationFeatureType,
  type CreationRecord,
} from './server/storage.ts';
import {
  DAILY_VIDEO_LIMIT,
  consumeDailyVideoQuota,
  getDailyVideoQuota,
} from './server/quota.ts';
import {
  convertImageToPng,
  enforceExact10SecAudio,
  enforceExact10SecVideo,
  extractAudioFromVideo,
  extractBestFrameFromVideo,
  fitAudioToMaxDuration,
  muxAudioIntoVideo,
  normalizeRealDurationVideo,
  probeMedia,
  renderMotionReelFromImage,
} from './server/media.ts';
import {
  analyzeAndEnhancePrompt,
  expandStoryToScript,
  generateSpeechWav,
  parseGeminiError,
  prepareVoiceScriptFor10Seconds,
  prepareVoiceScriptForDuration,
  transcribeAndTranslateVideoAudio,
  type VoiceGender,
} from './server/gemini.ts';
import {
  ZEROGPU_SPACE_CATALOG,
  ZeroGpuError,
  generateImageToVideoWithZeroGpu,
  generateImageWithZeroGpu,
  generateTalkingAvatarWithZeroGpu,
  generateTextToVideoWithZeroGpu,
  type ModaEmotion,
} from './server/zerogpu.ts';
import {
  completeJob,
  createJob,
  failJob,
  getJob,
  updateJobStage,
} from './server/jobs.ts';
import {
  HF_AUTHORIZE_URL,
  HF_OAUTH_SCOPE,
  HF_TOKEN_URL,
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteHfSession,
  fetchHfUserProfile,
  fetchHfZeroGpuQuota,
  getHfSession,
  getRedirectUri,
  getValidHfUserTokenFromRequest,
  isAllowedRequestOrigin,
  isHfOAuthConfigured,
  renderOAuthCallbackHtml,
  saveHfSession,
} from './server/hfOAuth.ts';
import {
  appendMediaTokenUrl,
  resolveAuthOrGuest,
  verifyBearerIdToken,
  verifyMediaToken,
  type AuthenticatedRequest,
} from './server/auth.ts';

dotenv.config();

const PORT = Number(process.env['PORT']) || 3000;
const TMP_UPLOAD_DIR = path.join(os.tmpdir(), 'visionai-uploads');
try {
  fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true });
} catch {
  // Handled lazily by multer / route handlers
}

const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);
const ALLOWED_VIDEO_MIME = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);
const ALLOWED_IMPORT_MIME = new Set([
  ...ALLOWED_IMAGE_MIME,
  ...ALLOWED_VIDEO_MIME,
]);

const uploadImage = multer({
  dest: TMP_UPLOAD_DIR,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIME.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(
        new Error(
          'Unsupported image format. Please upload a JPG, PNG, or WebP image.'
        )
      );
    }
  },
});

const uploadVideo = multer({
  dest: TMP_UPLOAD_DIR,
  limits: { fileSize: 80 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_VIDEO_MIME.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(
        new Error(
          'Unsupported video format. Please upload an MP4, WebM, or MOV video.'
        )
      );
    }
  },
});

const uploadImportMedia = multer({
  dest: TMP_UPLOAD_DIR,
  limits: { fileSize: 80 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMPORT_MIME.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(
        new Error(
          'Unsupported file format. Please upload an MP4, WebM, MOV, PNG, JPG, or WebP file.'
        )
      );
    }
  },
});

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

function parseAspectRatio(val: unknown): '16:9' | '9:16' | '1:1' {
  if (val === '9:16' || val === '1:1') return val;
  return '16:9';
}

function parseResolution(val: unknown): '720p' | '1080p' {
  return val === '1080p' ? '1080p' : '720p';
}

function parseGender(val: unknown): VoiceGender {
  return val === 'male' ? 'male' : 'female';
}

const ALLOWED_LANGUAGE_CODES = new Set([
  'en',
  'ur',
  'ar',
  'hi',
  'pa',
  'fa',
  'tr',
  'es',
  'fr',
  'de',
  'it',
  'pt',
  'ru',
  'zh',
  'ja',
  'ko',
]);

const SERVER_LANG_LABELS: Record<string, string> = {
  en: 'English',
  ur: 'Urdu',
  ar: 'Arabic',
  hi: 'Hindi',
  pa: 'Punjabi',
  fa: 'Persian',
  tr: 'Turkish',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  pt: 'Portuguese',
  ru: 'Russian',
  zh: 'Chinese',
  ja: 'Japanese',
  ko: 'Korean',
};

function parseLanguage(val: unknown): string {
  const code = String(val ?? '').trim().toLowerCase();
  return ALLOWED_LANGUAGE_CODES.has(code) ? code : 'en';
}

function parseRequestedDuration(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 5;
  return Math.min(8, Math.max(2, num));
}

// Vercel serverless functions cap HTTP response bodies at 4.5 MB (~4,718,592 bytes).
// Base64 expands binary bytes by ~1.333x, so keep JSON-inlined data URLs <= 3.25 MB raw.
// Larger files up to 4.45 MB can be streamed directly as raw binary when the client opts in.
const VERCEL_INLINE_BASE64_MAX_BYTES = 3_250_000;
const VERCEL_BINARY_STREAM_MAX_BYTES = 4_450_000;
const VERCEL_LIST_INLINE_BUDGET_BYTES = 3_100_000;

function withSignedMediaUrl(record: CreationRecord, uid: string): CreationRecord {
  if (record.mediaUrl.startsWith('data:')) {
    return record;
  }
  if (IS_VERCEL) {
    try {
      const safePath = resolveSafeMediaPath(record.filename);
      if (safePath && fs.existsSync(safePath)) {
        const stat = fs.statSync(safePath);
        if (stat.size > 0 && stat.size <= VERCEL_INLINE_BASE64_MAX_BYTES) {
          const buf = fs.readFileSync(safePath);
          const cleanMime = (record.mimeType || 'application/octet-stream').split(';')[0].trim();
          return {
            ...record,
            mediaUrl: `data:${cleanMime};base64,${buf.toString('base64')}`,
          };
        }
      }
    } catch {
      // Handled by sendCreationResponse on completion endpoints
    }
  }
  return {
    ...record,
    mediaUrl: appendMediaTokenUrl(record.filename, uid),
  };
}

function withSignedMediaUrlForList(items: CreationRecord[], uid: string): CreationRecord[] {
  if (!IS_VERCEL) {
    return items.map((item) => withSignedMediaUrl(item, uid));
  }
  let usedRawBytes = 0;
  return items.map((item) => {
    if (item.mediaUrl.startsWith('data:')) {
      return item;
    }
    try {
      const safePath = resolveSafeMediaPath(item.filename);
      if (safePath && fs.existsSync(safePath)) {
        const stat = fs.statSync(safePath);
        if (
          stat.size > 0 &&
          stat.size <= VERCEL_INLINE_BASE64_MAX_BYTES &&
          usedRawBytes + stat.size <= VERCEL_LIST_INLINE_BUDGET_BYTES
        ) {
          const buf = fs.readFileSync(safePath);
          usedRawBytes += stat.size;
          const cleanMime = (item.mimeType || 'application/octet-stream').split(';')[0].trim();
          return {
            ...item,
            mediaUrl: `data:${cleanMime};base64,${buf.toString('base64')}`,
          };
        }
      }
    } catch {
      // Keep fallback reference
    }
    return {
      ...item,
      mediaUrl: appendMediaTokenUrl(item.filename, uid),
    };
  });
}

function sendCreationResponse(
  req: express.Request | undefined,
  res: express.Response,
  record: CreationRecord,
  uid: string,
  statusCode = 200
): void {
  const prepared = withSignedMediaUrl(record, uid);

  if (!IS_VERCEL || prepared.mediaUrl.startsWith('data:')) {
    res.status(statusCode).json({ creation: prepared });
    return;
  }

  const safePath = resolveSafeMediaPath(record.filename);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(500).json({
      error:
        'Generated media file could not be read on Vercel serverless storage. Please try generating again.',
    });
    return;
  }

  const stat = fs.statSync(safePath);
  const acceptsBinaryStream =
    String(req?.headers?.['x-visionai-inline-stream'] ?? '') === '1';

  if (acceptsBinaryStream && stat.size > 0 && stat.size <= VERCEL_BINARY_STREAM_MAX_BYTES) {
    const cleanMime = (record.mimeType || 'video/mp4').split(';')[0].trim();
    const { mediaUrl: _omit, ...meta } = record;
    const encodedMeta = Buffer.from(
      JSON.stringify({ ...meta, mimeType: cleanMime }),
      'utf-8'
    ).toString('base64url');

    res.status(statusCode);
    res.setHeader('Content-Type', cleanMime);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', `inline; filename="${path.basename(safePath)}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-VisionAI-Creation', encodedMeta);
    res.setHeader('Access-Control-Expose-Headers', 'X-VisionAI-Creation');
    fs.createReadStream(safePath).pipe(res);
    return;
  }

  const sizeMb = (stat.size / (1024 * 1024)).toFixed(2);
  res.status(413).json({
    error: `Generated file (${sizeMb} MB) exceeds Vercel's 4.5 MB serverless response limit, and /tmp files do not persist across Vercel requests. Try a lower resolution (720p) or shorter clip, or deploy on AI Studio Publish / Render / Railway for full HD MP4 delivery.`,
  });
}

async function cleanupFiles(paths: Array<string | undefined>): Promise<void> {
  for (const p of paths) {
    if (p) {
      await fsp.unlink(p).catch(() => undefined);
    }
  }
}

async function verifySavedMediaFile(filePath: string): Promise<void> {
  const stat = await fsp.stat(filePath);
  if (!stat.isFile() || stat.size <= 0) {
    throw new Error('Generated media file is empty or missing on disk.');
  }
}

function formatGenerationError(err: unknown): {
  status: number;
  message: string;
  spaceUrl?: string;
  isQuotaError?: boolean;
} {
  if (err instanceof ZeroGpuError) {
    return {
      status: err.status,
      message: err.message,
      spaceUrl: err.spaceUrl,
      isQuotaError: err.isQuotaError,
    };
  }
  return parseGeminiError(err);
}

const FEMALE_VOICE_NAMES = new Set(['Kore', 'Zephyr', 'Aoede', 'Leda']);
const MALE_VOICE_NAMES = new Set(['Puck', 'Charon', 'Fenrir', 'Orus']);

function resolveVoiceGender(voiceName?: string, fallback: VoiceGender = 'female'): VoiceGender {
  if (voiceName && MALE_VOICE_NAMES.has(voiceName)) return 'male';
  if (voiceName && FEMALE_VOICE_NAMES.has(voiceName)) return 'female';
  return fallback;
}

function parseBoolDefaultTrue(val: unknown): boolean {
  if (val === false || val === 'false' || val === '0' || val === 0) return false;
  return true;
}

async function resolveHfTokenForRequest(req: express.Request): Promise<string | null> {
  const userToken = await getValidHfUserTokenFromRequest(req);
  if (userToken) return userToken;
  const serverToken = (process.env['HF_TOKEN'] || '').trim();
  return serverToken || null;
}

async function enforceDailyQuotaOrRespond(
  uid: string,
  res: express.Response
): Promise<boolean> {
  const quota = await getDailyVideoQuota(uid);
  if (quota.remaining <= 0) {
    res.status(429).json({
      error: `Daily limit reached (${DAILY_VIDEO_LIMIT}/${DAILY_VIDEO_LIMIT}). You can generate up to ${DAILY_VIDEO_LIMIT} free 10-second videos per day. Please come back tomorrow for ${DAILY_VIDEO_LIMIT} more!`,
      dailyLimitReached: true,
      quota,
    });
    return false;
  }
  return true;
}

async function synthesizeNarrationForVideo(params: {
  sourceText: string;
  language: string;
  voiceGender: VoiceGender;
  voiceName?: string;
  voiceStyle?: string;
  targetDurationSec: number;
  tmpFiles: string[];
}): Promise<{ audioPath: string; script: string; detectedLanguage: string }> {
  const safeDur = Math.max(2, Math.min(10, params.targetDurationSec || 4));
  const prepared = await prepareVoiceScriptForDuration({
    text: params.sourceText,
    language: params.language,
    targetSeconds: safeDur,
  });

  const resolvedGender = resolveVoiceGender(params.voiceName, params.voiceGender);
  const rawWavBuffer = await generateSpeechWav({
    text: prepared.script,
    language: params.language,
    gender: resolvedGender,
    voiceName: params.voiceName,
    style: params.voiceStyle || 'Cinematic Narrator',
  });

  const rawWavTmp = path.join(TMP_UPLOAD_DIR, `vid_voice_raw_${crypto.randomUUID()}.wav`);
  const fitWavTmp = path.join(TMP_UPLOAD_DIR, `vid_voice_fit_${crypto.randomUUID()}.wav`);
  params.tmpFiles.push(rawWavTmp, fitWavTmp);
  await fsp.writeFile(rawWavTmp, rawWavBuffer);
  await fitAudioToMaxDuration(rawWavTmp, fitWavTmp, safeDur, {
    padToExact: true,
    sampleRate: 24000,
    channels: 1,
  });

  return {
    audioPath: fitWavTmp,
    script: prepared.script,
    detectedLanguage: prepared.detectedLanguage || params.language,
  };
}

const IS_VERCEL = Boolean(process.env['VERCEL']);

async function dispatchJob(
  res: express.Response,
  job: ReturnType<typeof createJob>,
  runner: () => Promise<void>
): Promise<void> {
  if (!IS_VERCEL) {
    res.status(202).json({
      jobId: job.id,
      status: job.status,
      stage: job.stage,
    });
    void runner();
    return;
  }

  await runner();
  const finalJob = getJob(job.id);
  if (finalJob?.status === 'completed' && finalJob.creation) {
    sendCreationResponse(res.req, res, finalJob.creation, finalJob.uid, 200);
    return;
  }
  const status = finalJob?.isQuotaError ? 429 : 500;
  res.status(status).json({
    error: finalJob?.error || 'Generation failed on serverless runtime.',
    spaceUrl: finalJob?.spaceUrl,
    isQuotaError: finalJob?.isQuotaError,
  });
}

export async function createApp(): Promise<express.Express> {
  await ensureStorageReady();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => {
    const key = (process.env['GEMINI_API_KEY'] || '').trim();
    const { isBinaryAvailable } = await import('./server/media.ts');
    const [ffmpegAvailable, ffprobeAvailable] = await Promise.all([
      isBinaryAvailable('ffmpeg'),
      isBinaryAvailable('ffprobe'),
    ]);
    res.json({
      ok: true,
      aiConfigured: Boolean(key && key !== 'MY_GEMINI_API_KEY'),
      hfOAuthConfigured: isHfOAuthConfigured(),
      hfServerTokenConfigured: Boolean((process.env['HF_TOKEN'] || '').trim()),
      serverless: IS_VERCEL,
      ffmpegAvailable,
      ffprobeAvailable,
    });
  });

  app.get('/api/quota/daily', resolveAuthOrGuest, async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const quota = await getDailyVideoQuota(authUser.uid);
    res.json({ quota });
  });

  app.get('/api/hf/spaces', (_req, res) => {
    res.json({
      oauthConfigured: isHfOAuthConfigured(),
      spaces: ZEROGPU_SPACE_CATALOG,
    });
  });

  // Hugging Face OAuth 2.0 Popup Flow (User-Specific Free ZeroGPU Quota)
  app.get('/api/hf/auth/url', (_req, res) => {
    const clientId = (process.env['HF_CLIENT_ID'] || '').trim();
    const clientSecret = (process.env['HF_CLIENT_SECRET'] || '').trim();
    if (!clientId || !clientSecret) {
      res.status(500).json({
        error:
          'Hugging Face OAuth app is not configured yet (missing HF_CLIENT_ID / HF_CLIENT_SECRET in Settings > Secrets).',
      });
      return;
    }

    const { state, nonce, codeChallenge } = createOAuthState();
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_OPTIONS,
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getRedirectUri('/auth/callback'),
      response_type: 'code',
      scope: HF_OAUTH_SCOPE,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });

    res.json({ url: `${HF_AUTHORIZE_URL}?${params.toString()}` });
  });

  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const errorDesc =
      typeof req.query['error_description'] === 'string'
        ? req.query['error_description']
        : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

    const consumed = consumeOAuthState(state, stateNonce);
    if (error || !code || !consumed.ok) {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            errorDesc || error || 'Invalid or expired Hugging Face OAuth state.'
          )
        );
      return;
    }

    try {
      const tokenResp = await fetch(HF_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: (process.env['HF_CLIENT_ID'] || '').trim(),
          client_secret: (process.env['HF_CLIENT_SECRET'] || '').trim(),
          code,
          code_verifier: consumed.codeVerifier,
          redirect_uri: getRedirectUri('/auth/callback'),
        }),
      });

      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      };

      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(
          tokenData.error_description || tokenData.error || 'Token exchange failed.'
        );
      }

      const userInfo = await fetchHfUserProfile(tokenData.access_token);
      const sessionId = crypto.randomBytes(32).toString('hex');

      saveHfSession({
        sessionId,
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        expiresInSec: tokenData.expires_in,
        user: userInfo,
      });

      res.cookie(SESSION_COOKIE_NAME, sessionId, {
        ...BASE_COOKIE_OPTIONS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      res.type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error('Hugging Face OAuth callback error:', err);
      res
        .status(500)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            err instanceof Error ? err.message : 'Hugging Face token exchange failed.'
          )
        );
    }
  });

  app.get('/api/hf/auth/status', async (req, res) => {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const session = getHfSession(sid);
    const oauthConfigured = isHfOAuthConfigured();

    if (!session) {
      res.json({
        oauthConfigured,
        connected: false,
      });
      return;
    }

    const freshToken = await getValidHfUserTokenFromRequest(req);
    const quota = freshToken ? await fetchHfZeroGpuQuota(freshToken) : undefined;
    if (!session.user && freshToken) {
      session.user = await fetchHfUserProfile(freshToken);
    }

    res.json({
      oauthConfigured,
      connected: Boolean(freshToken),
      user: session.user
        ? {
            username: session.user.username,
            name: session.user.name,
            picture: session.user.picture,
            isPro: session.user.isPro,
          }
        : undefined,
      quota,
    });
  });

  app.post('/api/hf/auth/logout', (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    deleteHfSession(sid);
    res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ ok: true });
  });

  app.get('/api/jobs/:id', resolveAuthOrGuest, (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const id = String(req.params.id || '').trim();
    const job = getJob(id);
    if (!job) {
      res.status(404).json({ error: 'Generation job not found or expired.' });
      return;
    }
    if (job.uid !== authUser.uid) {
      res.status(403).json({ error: 'Access denied for this generation job.' });
      return;
    }

    const safeJob = {
      ...job,
      creation: job.creation
        ? withSignedMediaUrl(job.creation, authUser.uid)
        : undefined,
    };
    res.json({ job: safeJob });
  });

  app.get('/api/creations', resolveAuthOrGuest, async (req, res) => {
    try {
      const authUser = (req as AuthenticatedRequest).authUser!;
      const items = await listCreations(authUser.uid);
      res.json({
        creations: withSignedMediaUrlForList(items, authUser.uid),
      });
    } catch (err) {
      const parsed = formatGenerationError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // Import media downloaded from Hugging Face Spaces directly into My Creations
  app.post(
    '/api/creations/import',
    resolveAuthOrGuest,
    uploadImportMedia.single('file'),
    async (req, res) => {
      const authUser = (req as AuthenticatedRequest).authUser!;
      if (!req.file) {
        res
          .status(400)
          .json({ error: 'Please select an MP4/WebM video or PNG/JPG/WebP image to import.' });
        return;
      }

      const uploadedPath = req.file.path;
      const isImage = ALLOWED_IMAGE_MIME.has(req.file.mimetype);
      const featureTypeRaw = String(req.body?.featureType ?? '').trim();
      const allowedTypes: CreationFeatureType[] = [
        'text-to-video',
        'image-to-video',
        'talking-avatar',
        'story-to-video',
        'text-to-image',
        'urdu-studio',
      ];
      const type: CreationFeatureType = allowedTypes.includes(
        featureTypeRaw as CreationFeatureType
      )
        ? (featureTypeRaw as CreationFeatureType)
        : isImage
          ? 'text-to-image'
          : 'text-to-video';

      const title =
        String(req.body?.title ?? '').trim() ||
        (isImage ? 'Imported Hugging Face Image' : 'Imported Hugging Face Video');
      const prompt =
        String(req.body?.prompt ?? '').trim() ||
        'Generated on Hugging Face ZeroGPU Space and imported into My Creations.';

      let outPath: string | null = null;
      try {
        if (isImage) {
          const outFilename = createMediaFilename('hf_img', 'png');
          outPath = resolveSafeMediaPath(outFilename);
          if (!outPath) throw new Error('Invalid output path.');
          await convertImageToPng(uploadedPath, outPath);
          await verifySavedMediaFile(outPath);

          const record: CreationRecord = {
            id: crypto.randomUUID(),
            userId: authUser.uid,
            type,
            title,
            prompt,
            language: 'en',
            style: 'Hugging Face ZeroGPU Import',
            duration: 0,
            filename: outFilename,
            mediaUrl: `/api/media/${outFilename}`,
            mediaKind: 'image',
            mimeType: 'image/png',
            createdAt: new Date().toISOString(),
          };

          await addCreation(record);
          sendCreationResponse(req, res, record, authUser.uid, 201);
        } else {
          const outFilename = createMediaFilename('hf_vid', 'mp4');
          outPath = resolveSafeMediaPath(outFilename);
          if (!outPath) throw new Error('Invalid output path.');
          const realDuration = await normalizeRealDurationVideo(uploadedPath, outPath, {
            preserveOriginalDimensions: true,
          });
          await verifySavedMediaFile(outPath);

          const record: CreationRecord = {
            id: crypto.randomUUID(),
            userId: authUser.uid,
            type,
            title,
            prompt,
            language: 'en',
            style: 'Hugging Face ZeroGPU Import',
            duration: realDuration,
            filename: outFilename,
            mediaUrl: `/api/media/${outFilename}`,
            mediaKind: 'video',
            mimeType: 'video/mp4',
            createdAt: new Date().toISOString(),
          };

          await addCreation(record);
          sendCreationResponse(req, res, record, authUser.uid, 201);
        }
      } catch (err) {
        if (outPath) {
          await fsp.unlink(outPath).catch(() => undefined);
        }
        const parsed = formatGenerationError(err);
        res.status(parsed.status).json({ error: parsed.message });
      } finally {
        await cleanupFiles([uploadedPath]);
      }
    }
  );

  app.delete('/api/creations/:id', resolveAuthOrGuest, async (req, res) => {
    try {
      const authUser = (req as AuthenticatedRequest).authUser!;
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({ error: 'Creation ID is required.' });
        return;
      }
      const outcome = await deleteCreation(id, authUser.uid);
      if (outcome === 'not_found') {
        res.status(404).json({ error: 'Creation not found.' });
        return;
      }
      if (outcome === 'forbidden') {
        res
          .status(403)
          .json({ error: 'You do not have permission to delete this creation.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      const parsed = formatGenerationError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // Add AI Voiceover narration to any existing video creation in one click
  app.post('/api/creations/:id/add-voice', resolveAuthOrGuest, async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ error: 'Creation ID is required.' });
      return;
    }

    const existing = await findCreationById(id);
    if (!existing) {
      res.status(404).json({ error: 'Video creation not found.' });
      return;
    }
    if (existing.userId && existing.userId !== authUser.uid) {
      res.status(403).json({ error: 'Access denied for this creation.' });
      return;
    }
    if (existing.mediaKind !== 'video') {
      res.status(400).json({ error: 'Voiceover can only be added to video files.' });
      return;
    }

    const inputPath = resolveSafeMediaPath(existing.filename);
    if (!inputPath || !fs.existsSync(inputPath)) {
      res.status(404).json({
        error: IS_VERCEL
          ? 'This video file is no longer present in Vercel temporary storage. Please regenerate the video to add a new voiceover.'
          : 'Invalid or missing source media path.',
      });
      return;
    }

    const language = parseLanguage(req.body?.language ?? existing.language);
    const voiceName = req.body?.voiceName ? String(req.body.voiceName) : undefined;
    const voiceGender = resolveVoiceGender(voiceName, parseGender(req.body?.voiceGender));
    const voiceStyle = String(req.body?.voiceStyle ?? 'Cinematic Narrator').trim();
    const customScript = String(req.body?.script ?? '').trim();
    const sourceText = customScript || existing.translatedText || existing.prompt || existing.title;

    const tmpFiles: string[] = [];
    let outPath: string | null = null;
    try {
      const probe = await probeMedia(inputPath);
      const vidDur = probe.duration > 0 ? probe.duration : existing.duration || 4;

      const narration = await synthesizeNarrationForVideo({
        sourceText,
        language,
        voiceGender,
        voiceName,
        voiceStyle,
        targetDurationSec: vidDur,
        tmpFiles,
      });

      const outFilename = createMediaFilename('voiced', 'mp4');
      outPath = resolveSafeMediaPath(outFilename);
      if (!outPath) throw new Error('Invalid output path.');

      const finalDuration = await muxAudioIntoVideo(inputPath, narration.audioPath, outPath);
      await verifySavedMediaFile(outPath);

      const newRecord: CreationRecord = {
        id: crypto.randomUUID(),
        userId: authUser.uid,
        type: existing.type,
        title: existing.title.includes('(Voiced)') ? existing.title : `${existing.title} (Voiced)`,
        prompt: existing.prompt,
        language: narration.detectedLanguage,
        style: `${existing.style || 'Video'} · ${voiceStyle}`,
        aspectRatio: existing.aspectRatio,
        resolution: existing.resolution,
        duration: finalDuration,
        filename: outFilename,
        mediaUrl: `/api/media/${outFilename}`,
        mediaKind: 'video',
        mimeType: 'video/mp4',
        translatedText: narration.script,
        subtitles: [{ start: 0, end: finalDuration, text: narration.script }],
        hasAudio: true,
        createdAt: new Date().toISOString(),
      };

      await addCreation(newRecord);
      sendCreationResponse(req, res, newRecord, authUser.uid, 201);
    } catch (err) {
      if (outPath) {
        await fsp.unlink(outPath).catch(() => undefined);
      }
      const parsed = formatGenerationError(err);
      res.status(parsed.status).json({ error: parsed.message });
    } finally {
      await cleanupFiles(tmpFiles);
    }
  });

  app.get('/api/media/:filename', async (req, res) => {
    const filename = String(req.params.filename || '').trim();
    const safePath = resolveSafeMediaPath(filename);
    if (!safePath) {
      res.status(400).json({ error: 'Invalid media filename.' });
      return;
    }

    const mt = typeof req.query['mt'] === 'string' ? req.query['mt'] : '';
    let authorizedUid: string | null = null;

    if (mt) {
      const verified = verifyMediaToken(mt, filename);
      if (verified) {
        authorizedUid = verified.uid;
      }
    }

    if (!authorizedUid && req.headers.authorization) {
      try {
        const bearerUser = await verifyBearerIdToken(req.headers.authorization);
        if (bearerUser) {
          authorizedUid = bearerUser.uid;
        }
      } catch {
        authorizedUid = null;
      }
    }

    if (!authorizedUid) {
      const headerGuest = req.headers['x-guest-id'];
      const cookieGuest = (req as unknown as { cookies?: Record<string, string> }).cookies?.[
        'visionai_guest_id'
      ];
      const candidate =
        typeof headerGuest === 'string' && /^guest_[a-f0-9-]{16,64}$/.test(headerGuest.trim())
          ? headerGuest.trim()
          : typeof cookieGuest === 'string' && /^guest_[a-f0-9-]{16,64}$/.test(cookieGuest.trim())
            ? cookieGuest.trim()
            : '';
      if (candidate) {
        authorizedUid = candidate;
      }
    }

    if (!authorizedUid) {
      res.status(401).json({
        error: 'Authentication required to stream or download this media file.',
      });
      return;
    }

    const record = await findCreationByFilename(filename);
    if (record && record.userId && record.userId !== authorizedUid) {
      res.status(403).json({ error: 'Access denied for this media file.' });
      return;
    }

    try {
      const stat = await fsp.stat(safePath);
      const ext = path.extname(safePath).toLowerCase();
      const mimeMap: Record<string, string> = {
        '.wav': 'audio/wav',
        '.mp3': 'audio/mpeg',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.webm': 'video/webm',
        '.mov': 'video/quicktime',
        '.mp4': 'video/mp4',
      };
      const contentType = mimeMap[ext] ?? 'application/octet-stream';

      if (req.query['download'] === '1') {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${path.basename(safePath)}"`
        );
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Accept-Ranges', 'bytes');

      const range = req.headers.range;
      if (range) {
        const parts = range.replace(/bytes=/, '').split('-');
        const start = Number.parseInt(parts[0] || '0', 10);
        const end = parts[1] ? Number.parseInt(parts[1], 10) : stat.size - 1;
        if (
          Number.isNaN(start) ||
          Number.isNaN(end) ||
          start < 0 ||
          end >= stat.size ||
          start > end
        ) {
          res.status(416).end();
          return;
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(safePath, { start, end }).pipe(res);
      } else {
        res.setHeader('Content-Length', String(stat.size));
        fs.createReadStream(safePath).pipe(res);
      }
    } catch {
      res.status(404).json({ error: 'Media file not found.' });
    }
  });

  // 1. Text to Video (Exact 10.00s HD MP4 + Voiceover · 4 Videos / Day Quota)
  app.post('/api/generate/text-to-video', resolveAuthOrGuest, async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    if (!(await enforceDailyQuotaOrRespond(authUser.uid, res))) return;
    const prompt = String(req.body?.prompt ?? '').trim();
    if (!prompt) {
      res.status(400).json({ error: 'Please enter a video prompt in English or Urdu.' });
      return;
    }

    const style = String(req.body?.style ?? 'cinematic').trim();
    const cameraMotion = String(
      req.body?.cameraMotion ?? 'smooth cinematic tracking'
    ).trim();
    const characters = String(req.body?.characters ?? '').trim();
    const scene = String(req.body?.scene ?? '').trim();
    const action = String(req.body?.action ?? '').trim();
    const aspectRatio = parseAspectRatio(req.body?.aspectRatio);
    const resolution = parseResolution(req.body?.resolution);
    const requestedDuration = parseRequestedDuration(req.body?.durationSeconds);
    const featureType: CreationFeatureType =
      req.body?.featureType === 'urdu-studio' ? 'urdu-studio' : 'text-to-video';
    const includeVoice = parseBoolDefaultTrue(req.body?.includeVoice);
    const voiceLanguage = req.body?.voiceLanguage ? parseLanguage(req.body?.voiceLanguage) : '';
    const voiceName = req.body?.voiceName ? String(req.body.voiceName) : undefined;
    const voiceGender = resolveVoiceGender(voiceName, parseGender(req.body?.voiceGender));
    const voiceStyle = String(req.body?.voiceStyle ?? 'Cinematic Narrator').trim();
    const customVoiceScript = String(req.body?.voiceScript ?? '').trim();

    const hfUserToken = await resolveHfTokenForRequest(req);
    const job = createJob({
      uid: authUser.uid,
      type: featureType,
      initialStage: 'Analyzing English / Urdu prompt...',
    });

    await dispatchJob(res, job, async () => {
      const tmpFiles: string[] = [];
      let outPath: string | null = null;
      try {
        const enhanced = await analyzeAndEnhancePrompt({
          prompt,
          style,
          cameraMotion,
          characters,
          scene,
          action,
        }).catch(() => ({
          visualPrompt: prompt,
          detectedLanguage: 'en' as const,
          title: 'VISIONAI ZeroGPU Video',
          urduSubtitle: '',
          englishSubtitle: '',
        }));

        const finalVisualPrompt = `${enhanced.visualPrompt}. Visual style: ${style}. Camera movement: ${cameraMotion}. Smooth cinematic sequence.`;

        const zg = await generateTextToVideoWithZeroGpu({
          prompt: finalVisualPrompt,
          aspectRatio,
          requestedDurationSec: Math.min(5, Math.max(3, requestedDuration)),
          hfToken: hfUserToken,
          onProgress: (stage) => updateJobStage(job.id, stage),
        });
        const modelUsed = zg.modelUsed;
        const rawZeroGpuPath = path.join(TMP_UPLOAD_DIR, `raw_zg_${crypto.randomUUID()}.mp4`);
        tmpFiles.push(rawZeroGpuPath);
        await fsp.writeFile(rawZeroGpuPath, zg.buffer);

        let audioTrackPath: string | undefined;
        let spokenScript = '';
        let spokenLang =
          voiceLanguage ||
          (enhanced.detectedLanguage === 'ur' || enhanced.detectedLanguage === 'roman-ur'
            ? 'ur'
            : 'en');
        if (includeVoice) {
          try {
            updateJobStage(job.id, 'Generating 10-second AI voiceover...');
            const narrationSource =
              customVoiceScript ||
              (spokenLang === 'ur' && enhanced.urduSubtitle
                ? enhanced.urduSubtitle
                : enhanced.englishSubtitle || prompt);
            const narration = await synthesizeNarrationForVideo({
              sourceText: narrationSource,
              language: spokenLang,
              voiceGender,
              voiceName,
              voiceStyle,
              targetDurationSec: 10,
              tmpFiles,
            });
            audioTrackPath = narration.audioPath;
            spokenScript = narration.script;
            spokenLang = narration.detectedLanguage;
          } catch (ttsErr) {
            console.warn('[VISIONAI] Video voiceover skipped due to TTS error:', ttsErr);
          }
        }

        updateJobStage(job.id, 'Finalizing exact 10.00s HD MP4 with voice...');
        const outFilename = createMediaFilename(featureType, 'mp4');
        outPath = resolveSafeMediaPath(outFilename);
        if (!outPath) throw new Error('Invalid output path.');

        const finalDuration = await enforceExact10SecVideo(rawZeroGpuPath, outPath, {
          aspectRatio,
          resolution,
          audioTrackPath,
        });
        await verifySavedMediaFile(outPath);

        const record: CreationRecord = {
          id: crypto.randomUUID(),
          userId: authUser.uid,
          type: featureType,
          title: enhanced.title,
          prompt,
          language: spokenLang,
          style: `${style} · ${modelUsed}`,
          aspectRatio,
          resolution,
          duration: finalDuration,
          filename: outFilename,
          mediaUrl: `/api/media/${outFilename}`,
          mediaKind: 'video',
          mimeType: 'video/mp4',
          translatedText: spokenScript || undefined,
          hasAudio: Boolean(audioTrackPath),
          subtitles: spokenScript
            ? [{ start: 0, end: finalDuration, text: spokenScript }]
            : enhanced.detectedLanguage !== 'en' && enhanced.urduSubtitle
              ? [
                  {
                    start: 0,
                    end: finalDuration,
                    text: enhanced.urduSubtitle,
                    originalText: enhanced.englishSubtitle,
                  },
                ]
              : enhanced.englishSubtitle
                ? [{ start: 0, end: finalDuration, text: enhanced.englishSubtitle }]
                : undefined,
          createdAt: new Date().toISOString(),
        };

        await addCreation(record);
        await consumeDailyVideoQuota(authUser.uid);
        completeJob(job.id, withSignedMediaUrl(record, authUser.uid), modelUsed);
      } catch (err) {
        if (outPath) {
          await fsp.unlink(outPath).catch(() => undefined);
        }
        const parsed = formatGenerationError(err);
        failJob(job.id, parsed.message, parsed.status, {
          spaceUrl: parsed.spaceUrl,
          isQuotaError: parsed.isQuotaError,
        });
      } finally {
        await cleanupFiles(tmpFiles);
      }
    });
  });

  // 2. Image to Video (ZeroGPU Wan 2.2 14B / LTX-Video I2V — honest duration)
  app.post(
    '/api/generate/image-to-video',
    resolveAuthOrGuest,
    uploadImage.single('image'),
    async (req, res) => {
      const authUser = (req as AuthenticatedRequest).authUser!;
      if (!(await enforceDailyQuotaOrRespond(authUser.uid, res))) {
        await cleanupFiles([req.file?.path]);
        return;
      }
      if (!req.file) {
        res
          .status(400)
          .json({ error: 'Please upload an image (JPG, PNG, or WebP) to animate.' });
        return;
      }

      const uploadedPath = req.file.path;
      const uploadedName = req.file.originalname || 'reference.png';
      const uploadedMime = req.file.mimetype;
      const prompt =
        String(req.body?.prompt ?? '').trim() ||
        'Bring this still image to life with subtle natural motion, realistic expression, and smooth cinematic camera movement.';
      const motionStyle = String(req.body?.motionStyle ?? 'natural').trim();
      const cameraMotion = String(req.body?.cameraMotion ?? 'slow dolly in').trim();
      const aspectRatio = parseAspectRatio(req.body?.aspectRatio);
      const resolution = parseResolution(req.body?.resolution);
      const requestedDuration = parseRequestedDuration(req.body?.durationSeconds);
      const includeVoice = parseBoolDefaultTrue(req.body?.includeVoice);
      const voiceLanguage = req.body?.voiceLanguage ? parseLanguage(req.body?.voiceLanguage) : '';
      const voiceName = req.body?.voiceName ? String(req.body.voiceName) : undefined;
      const voiceGender = resolveVoiceGender(voiceName, parseGender(req.body?.voiceGender));
      const voiceStyle = String(req.body?.voiceStyle ?? 'Cinematic Narrator').trim();
      const customVoiceScript = String(req.body?.voiceScript ?? '').trim();
      const hfUserToken = await resolveHfTokenForRequest(req);

      const job = createJob({
        uid: authUser.uid,
        type: 'image-to-video',
        initialStage: 'Preparing image animation prompt...',
      });

      await dispatchJob(res, job, async () => {
        const tmpFiles: string[] = [uploadedPath];
        let outPath: string | null = null;
        try {
          const enhanced = await analyzeAndEnhancePrompt({
            prompt,
            style: motionStyle,
            cameraMotion,
          }).catch(() => ({
            visualPrompt: prompt,
            detectedLanguage: 'en' as const,
            title: 'Animated Image',
            urduSubtitle: '',
            englishSubtitle: '',
          }));

          const imgBytes = await fsp.readFile(uploadedPath);
          const animationPrompt = `Animate the exact subject from this image while keeping appearance consistent. ${enhanced.visualPrompt}. Camera: ${cameraMotion}.`;

          const zg = await generateImageToVideoWithZeroGpu({
            imageBuffer: imgBytes,
            imageFilename: uploadedName,
            imageMimeType: uploadedMime,
            prompt: animationPrompt,
            aspectRatio,
            requestedDurationSec: Math.min(5, Math.max(3, requestedDuration)),
            hfToken: hfUserToken,
            onProgress: (stage) => updateJobStage(job.id, stage),
          });
          const modelUsed = zg.modelUsed;
          const rawTmp = path.join(TMP_UPLOAD_DIR, `raw_img_${crypto.randomUUID()}.mp4`);
          tmpFiles.push(rawTmp);
          await fsp.writeFile(rawTmp, zg.buffer);

          let audioTrackPath: string | undefined;
          let spokenScript = '';
          let spokenLang =
            voiceLanguage ||
            (enhanced.detectedLanguage === 'ur' || enhanced.detectedLanguage === 'roman-ur'
              ? 'ur'
              : 'en');
          if (includeVoice) {
            try {
              updateJobStage(job.id, 'Generating 10-second AI voiceover...');
              const narrationSource =
                customVoiceScript ||
                (spokenLang === 'ur' && enhanced.urduSubtitle
                  ? enhanced.urduSubtitle
                  : enhanced.englishSubtitle || prompt);
              const narration = await synthesizeNarrationForVideo({
                sourceText: narrationSource,
                language: spokenLang,
                voiceGender,
                voiceName,
                voiceStyle,
                targetDurationSec: 10,
                tmpFiles,
              });
              audioTrackPath = narration.audioPath;
              spokenScript = narration.script;
              spokenLang = narration.detectedLanguage;
            } catch (ttsErr) {
              console.warn('[VISIONAI] Image-to-video voiceover skipped:', ttsErr);
            }
          }

          updateJobStage(job.id, 'Finalizing exact 10.00s HD MP4...');
          const outFilename = createMediaFilename('img2vid', 'mp4');
          outPath = resolveSafeMediaPath(outFilename);
          if (!outPath) throw new Error('Invalid output path.');

          const finalDuration = await enforceExact10SecVideo(rawTmp, outPath, {
            aspectRatio,
            resolution,
            audioTrackPath,
          });
          await verifySavedMediaFile(outPath);

          const record: CreationRecord = {
            id: crypto.randomUUID(),
            userId: authUser.uid,
            type: 'image-to-video',
            title: enhanced.title || 'Animated Image',
            prompt,
            language: spokenLang,
            style: `${motionStyle} · ${modelUsed}`,
            aspectRatio,
            resolution,
            duration: finalDuration,
            filename: outFilename,
            mediaUrl: `/api/media/${outFilename}`,
            mediaKind: 'video',
            mimeType: 'video/mp4',
            translatedText: spokenScript || undefined,
            subtitles: spokenScript
              ? [{ start: 0, end: finalDuration, text: spokenScript }]
              : undefined,
            hasAudio: Boolean(audioTrackPath),
            createdAt: new Date().toISOString(),
          };

          await addCreation(record);
          await consumeDailyVideoQuota(authUser.uid);
          completeJob(job.id, withSignedMediaUrl(record, authUser.uid), modelUsed);
        } catch (err) {
          if (outPath) {
            await fsp.unlink(outPath).catch(() => undefined);
          }
          const parsed = formatGenerationError(err);
          failJob(job.id, parsed.message, parsed.status, {
            spaceUrl: parsed.spaceUrl,
            isQuotaError: parsed.isQuotaError,
          });
        } finally {
          await cleanupFiles(tmpFiles);
        }
      });
    }
  );

  // 3. AI Talking Avatar (Gemini Free TTS + ZeroGPU MoDA / OmniAvatar)
  app.post(
    '/api/generate/talking-avatar',
    resolveAuthOrGuest,
    uploadImage.single('image'),
    async (req, res) => {
      const authUser = (req as AuthenticatedRequest).authUser!;
      if (!(await enforceDailyQuotaOrRespond(authUser.uid, res))) {
        await cleanupFiles([req.file?.path]);
        return;
      }
      const uploadedPath = req.file?.path;
      const dialogue = String(req.body?.dialogue ?? '').trim();
      if (!dialogue) {
        await cleanupFiles([uploadedPath]);
        res.status(400).json({ error: 'Please enter dialogue for your talking avatar.' });
        return;
      }

      const usePresetAvatar = req.body?.usePresetAvatar === 'true';
      const presetRel = String(req.body?.presetPath ?? '');
      if (!req.file && (!usePresetAvatar || !presetRel.includes('avatar_studio_preset'))) {
        await cleanupFiles([uploadedPath]);
        res.status(400).json({
          error: usePresetAvatar
            ? 'Invalid avatar preset selection.'
            : 'Please upload a character or portrait photo.',
        });
        return;
      }

      const imageMime = req.file?.mimetype ?? 'image/jpeg';
      const imageFilename = req.file?.originalname ?? 'avatar_preset.jpg';
      const language = parseLanguage(req.body?.language);
      const voiceGender = parseGender(req.body?.voiceGender);
      const expression = String(req.body?.expression ?? 'warm and expressive').trim();
      const aspectRatio = parseAspectRatio(req.body?.aspectRatio);
      const resolution = parseResolution(req.body?.resolution);
      const hfUserToken = await resolveHfTokenForRequest(req);

      const job = createJob({
        uid: authUser.uid,
        type: 'talking-avatar',
        initialStage: 'Synthesizing spoken avatar audio...',
      });

      await dispatchJob(res, job, async () => {
        const tmpFiles: string[] = uploadedPath ? [uploadedPath] : [];
        let outPath: string | null = null;
        try {
          const imgBytes = uploadedPath
            ? await fsp.readFile(uploadedPath)
            : await fsp.readFile(
                path.resolve(
                  process.cwd(),
                  'src/assets/images/avatar_studio_preset_1796913376411.jpg'
                )
              );

          const prepared = await prepareVoiceScriptFor10Seconds({
            text: dialogue,
            language,
          });

          const rawWavBuffer = await generateSpeechWav({
            text: prepared.script,
            language,
            gender: voiceGender,
            style: `Expressive talking presenter, ${expression}`,
          });

          const rawWavTmp = path.join(
            TMP_UPLOAD_DIR,
            `avatar_raw_${crypto.randomUUID()}.wav`
          );
          const fittedWavTmp = path.join(
            TMP_UPLOAD_DIR,
            `avatar_fit_${crypto.randomUUID()}.wav`
          );
          tmpFiles.push(rawWavTmp, fittedWavTmp);
          await fsp.writeFile(rawWavTmp, rawWavBuffer);
          await fitAudioToMaxDuration(rawWavTmp, fittedWavTmp, 8.0);
          const fittedAudioBytes = await fsp.readFile(fittedWavTmp);

          const exact10WavTmp = path.join(
            TMP_UPLOAD_DIR,
            `avatar_10s_${crypto.randomUUID()}.wav`
          );
          tmpFiles.push(exact10WavTmp);
          await enforceExact10SecAudio(rawWavTmp, exact10WavTmp);

          const lowerExpr = expression.toLowerCase();
          const isEnthusiastic =
            lowerExpr.includes('enthusiastic') || lowerExpr.includes('smiling');
          const isCalm =
            lowerExpr.includes('calm') || lowerExpr.includes('storyteller');
          const isNewsOrExecutive =
            lowerExpr.includes('executive') ||
            lowerExpr.includes('authoritative') ||
            lowerExpr.includes('mature') ||
            lowerExpr.includes('news') ||
            lowerExpr.includes('serious') ||
            lowerExpr.includes('corporate');

          const demeanorDirection = isEnthusiastic
            ? 'confident, engaging warmth with poised positivity and controlled, natural expressions—never giggling or overacting'
            : isCalm
              ? 'mature, serene, composed documentary host demeanor with thoughtful gaze, reflective micro-expressions, and calm poise—avoid excessive smiling or shy expressions'
              : 'mature, composed, serious, and authoritative demeanor like a seasoned news anchor or executive corporate host—avoid excessive smiling, giggling, or shy expressions';

          const gestureDirection = isEnthusiastic
            ? 'balanced, confident hand gestures synchronized to key spoken phrases with upright posture'
            : isCalm
              ? 'slow, measured, graceful hand movements and poised posture matching a calm storytelling pace'
              : 'measured, natural, authoritative hand gestures near chest level while explaining, with relaxed confident posture';

          const baseVideoPrompt = [
            `Photorealistic broadcast-studio video of the exact person from the reference portrait presenting directly to camera with a ${expression} presence.`,
            `Demeanor: ${demeanorDirection}.`,
            `Natural human movement: ${gestureDirection}, steady direct eye contact with the camera, realistic eye blinking, gentle head nods, and subtle relaxed shoulder movement.`,
            'Realistic studio key lighting, crisp natural depth of field, and consistent mature facial identity—never stiff, static, shy, or overly smiling.',
          ].join(' ');

          const modaEmotion: ModaEmotion = isEnthusiastic ? 'Happiness' : 'Neutral';
          const modaCfgScale = isNewsOrExecutive ? 1.28 : isCalm ? 1.25 : 1.32;

          let avatarInputBuffer = imgBytes;
          let avatarInputFilename = imageFilename;
          let avatarInputMime = imageMime;
          let usedStage1BaseVideo = false;
          let stage1BaseVideoPath: string | null = null;

          // Stage 1: Generate a natural moving base video first (Image-to-Video) on persistent Node hosts.
          // Safe fallback: if Stage 1 fails, times out, or runs inside Vercel's 60s window, use the original portrait image directly.
          if (!IS_VERCEL) {
            try {
              updateJobStage(
                job.id,
                'Stage 1/2: Animating mature presenter base video (Image-to-Video)...'
              );
              const baseVideo = await generateImageToVideoWithZeroGpu({
                imageBuffer: imgBytes,
                imageFilename,
                imageMimeType: imageMime,
                prompt: baseVideoPrompt,
                aspectRatio,
                requestedDurationSec: 5.0,
                hfToken: hfUserToken,
                timeoutMs: 90_000,
                onProgress: (stage) => updateJobStage(job.id, `Stage 1/2: ${stage}`),
              });
              stage1BaseVideoPath = path.join(
                TMP_UPLOAD_DIR,
                `avatar_base_${crypto.randomUUID()}.mp4`
              );
              tmpFiles.push(stage1BaseVideoPath);
              await fsp.writeFile(stage1BaseVideoPath, baseVideo.buffer);

              // MoDA's live API accepts a Source Image (not an MP4 video), so extract the sharpest mid-motion keyframe.
              const keyframePath = path.join(
                TMP_UPLOAD_DIR,
                `avatar_kf_${crypto.randomUUID()}.jpg`
              );
              tmpFiles.push(keyframePath);
              const extracted = await extractBestFrameFromVideo(
                stage1BaseVideoPath,
                keyframePath,
                1.5
              );
              if (extracted) {
                avatarInputBuffer = await fsp.readFile(keyframePath);
                avatarInputFilename = 'presenter_keyframe.jpg';
                avatarInputMime = 'image/jpeg';
                usedStage1BaseVideo = true;
              }
            } catch (stage1Err) {
              if (stage1Err instanceof ZeroGpuError && stage1Err.isQuotaError) {
                throw stage1Err;
              }
              console.warn(
                '[VISIONAI] Talking Avatar Stage 1 base video failed/timed out, falling back safely to portrait image:',
                stage1Err
              );
              updateJobStage(
                job.id,
                'Stage 2/2: Base video unavailable — falling back to portrait lip-sync...'
              );
            }
          }

          updateJobStage(job.id, 'Stage 2/2: Applying lip-sync (MoDA) with composed host tone...');
          const avatarMotionPrompt = [
            baseVideoPrompt,
            'Synchronize lips accurately to the spoken voiceover with smooth, natural breathing and subtle camera micro-motion.',
          ].join(' ');

          const zg = await generateTalkingAvatarWithZeroGpu({
            imageBuffer: avatarInputBuffer,
            imageFilename: avatarInputFilename,
            imageMimeType: avatarInputMime,
            audioBuffer: fittedAudioBytes,
            audioFilename: 'avatar_speech.wav',
            expressionPrompt: avatarMotionPrompt,
            emotion: modaEmotion,
            cfgScale: modaCfgScale,
            hfToken: hfUserToken,
            onProgress: (stage) => updateJobStage(job.id, `Stage 2/2: ${stage}`),
          });
          const modelUsed = usedStage1BaseVideo
            ? `I2V Keyframe + ${zg.modelUsed}`
            : zg.modelUsed;
          const rawVidTmp = path.join(TMP_UPLOAD_DIR, `avatar_vid_${crypto.randomUUID()}.mp4`);
          tmpFiles.push(rawVidTmp);
          await fsp.writeFile(rawVidTmp, zg.buffer);

          updateJobStage(job.id, 'Finalizing exact 10.00s talking avatar MP4...');
          const outFilename = createMediaFilename('avatar', 'mp4');
          outPath = resolveSafeMediaPath(outFilename);
          if (!outPath) throw new Error('Invalid output path.');

          const finalDuration = await enforceExact10SecVideo(rawVidTmp, outPath, {
            aspectRatio,
            resolution,
            audioTrackPath: exact10WavTmp,
          });
          await verifySavedMediaFile(outPath);

          const record: CreationRecord = {
            id: crypto.randomUUID(),
            userId: authUser.uid,
            type: 'talking-avatar',
            title: prepared.title || 'Talking Avatar',
            prompt: dialogue,
            language: prepared.detectedLanguage,
            style: `${expression} · ${modelUsed}`,
            aspectRatio,
            resolution,
            duration: finalDuration,
            filename: outFilename,
            mediaUrl: `/api/media/${outFilename}`,
            mediaKind: 'video',
            mimeType: 'video/mp4',
            subtitles: [{ start: 0, end: finalDuration, text: prepared.script }],
            hasAudio: true,
            createdAt: new Date().toISOString(),
          };

          await addCreation(record);
          await consumeDailyVideoQuota(authUser.uid);
          completeJob(job.id, withSignedMediaUrl(record, authUser.uid), modelUsed);
        } catch (err) {
          if (outPath) {
            await fsp.unlink(outPath).catch(() => undefined);
          }
          const parsed = formatGenerationError(err);
          failJob(job.id, parsed.message, parsed.status, {
            spaceUrl: parsed.spaceUrl,
            isQuotaError: parsed.isQuotaError,
          });
        } finally {
          await cleanupFiles(tmpFiles);
        }
      });
    }
  );

  // 4. AI Voice Generator & Urdu Voiceover (Exact 10-Second Gemini Free Audio)
  app.post('/api/generate/voice', resolveAuthOrGuest, async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const text = String(req.body?.text ?? '').trim();
    if (!text) {
      res
        .status(400)
        .json({ error: 'Please enter text in English or Urdu to generate voice audio.' });
      return;
    }

    const language = parseLanguage(req.body?.language);
    const voiceGender = parseGender(req.body?.voiceGender);
    const voiceName = req.body?.voiceName ? String(req.body.voiceName) : undefined;
    const voiceStyle = String(req.body?.voiceStyle ?? 'cinematic narrator').trim();
    const recordType: CreationFeatureType =
      req.body?.featureType === 'urdu-studio' ? 'urdu-studio' : 'voice-generator';

    const job = createJob({
      uid: authUser.uid,
      type: recordType,
      initialStage: 'Preparing 10-second voice script...',
    });

    await dispatchJob(res, job, async () => {
      const tmpFiles: string[] = [];
      let outPath: string | null = null;
      try {
        const prepared = await prepareVoiceScriptFor10Seconds({
          text,
          language,
        });

        updateJobStage(job.id, 'Synthesizing studio voice audio...');
        const rawWavBuffer = await generateSpeechWav({
          text: prepared.script,
          language,
          gender: voiceGender,
          voiceName,
          style: voiceStyle,
        });

        updateJobStage(job.id, 'Locking audio duration to 10.00 seconds...');
        const rawWavTmp = path.join(TMP_UPLOAD_DIR, `voice_raw_${crypto.randomUUID()}.wav`);
        tmpFiles.push(rawWavTmp);
        await fsp.writeFile(rawWavTmp, rawWavBuffer);

        const outFilename = createMediaFilename('voice', 'wav');
        outPath = resolveSafeMediaPath(outFilename);
        if (!outPath) throw new Error('Invalid output path.');

        const finalDuration = await enforceExact10SecAudio(rawWavTmp, outPath);
        await verifySavedMediaFile(outPath);

        const record: CreationRecord = {
          id: crypto.randomUUID(),
          userId: authUser.uid,
          type: recordType,
          title: prepared.title || '10s AI Voice',
          prompt: text,
          language: prepared.detectedLanguage,
          style: `${voiceGender === 'male' ? 'Male' : 'Female'} · ${voiceStyle}`,
          duration: finalDuration,
          filename: outFilename,
          mediaUrl: `/api/media/${outFilename}`,
          mediaKind: 'audio',
          mimeType: 'audio/wav',
          translatedText: prepared.script,
          createdAt: new Date().toISOString(),
        };

        await addCreation(record);
        completeJob(job.id, withSignedMediaUrl(record, authUser.uid));
      } catch (err) {
        if (outPath) {
          await fsp.unlink(outPath).catch(() => undefined);
        }
        const parsed = formatGenerationError(err);
        failJob(job.id, parsed.message, parsed.status);
      } finally {
        await cleanupFiles(tmpFiles);
      }
    });
  });

  // 5. Video Translator (Exact 10-Second Gemini Free Pipeline)
  app.post(
    '/api/generate/translate-video',
    resolveAuthOrGuest,
    uploadVideo.single('video'),
    async (req, res) => {
      const authUser = (req as AuthenticatedRequest).authUser!;
      if (!req.file) {
        res
          .status(400)
          .json({ error: 'Please upload a 10-second video file (MP4, WebM, or MOV).' });
        return;
      }

      const uploadedPath = req.file.path;
      let probe;
      try {
        probe = await probeMedia(uploadedPath);
        if (!probe.hasVideo) {
          await cleanupFiles([uploadedPath]);
          res
            .status(400)
            .json({ error: 'Uploaded file does not contain a valid video stream.' });
          return;
        }
      } catch {
        await cleanupFiles([uploadedPath]);
        res.status(400).json({ error: 'Unable to read the uploaded video file.' });
        return;
      }

      const rawSrc = String(req.body?.sourceLanguage ?? 'auto').trim().toLowerCase();
      const sourceLanguage =
        rawSrc !== 'auto' && ALLOWED_LANGUAGE_CODES.has(rawSrc) ? rawSrc : 'auto';
      const targetLanguage = parseLanguage(req.body?.targetLanguage);
      const voiceGender = parseGender(req.body?.voiceGender);
      const aspectRatio =
        probe.width > 0 && probe.height > 0
          ? probe.height > probe.width
            ? '9:16'
            : probe.height === probe.width
              ? '1:1'
              : '16:9'
          : '16:9';
      const resolution = probe.height >= 1000 || probe.width >= 1800 ? '1080p' : '720p';

      const job = createJob({
        uid: authUser.uid,
        type: 'video-translator',
        initialStage: 'Extracting & transcribing spoken dialogue...',
      });

      await dispatchJob(res, job, async () => {
        const tmpFiles: string[] = [uploadedPath];
        let outPath: string | null = null;
        try {
          const extractedMp3 = path.join(
            TMP_UPLOAD_DIR,
            `extract_${crypto.randomUUID()}.mp3`
          );
          tmpFiles.push(extractedMp3);
          const hasAudio = await extractAudioFromVideo(uploadedPath, extractedMp3);

          const translation = await transcribeAndTranslateVideoAudio({
            audioPath: hasAudio ? extractedMp3 : null,
            videoPath: uploadedPath,
            sourceLanguage,
            targetLanguage,
          });

          updateJobStage(job.id, 'Generating translated speech & timed subtitles...');
          const dubbedWavBuffer = await generateSpeechWav({
            text: translation.translatedText,
            language: targetLanguage,
            gender: voiceGender,
            style: 'Natural video dubbing voice matching original pacing',
          });

          const rawDubWav = path.join(
            TMP_UPLOAD_DIR,
            `dub_raw_${crypto.randomUUID()}.wav`
          );
          const exact10DubWav = path.join(
            TMP_UPLOAD_DIR,
            `dub_10s_${crypto.randomUUID()}.wav`
          );
          tmpFiles.push(rawDubWav, exact10DubWav);
          await fsp.writeFile(rawDubWav, dubbedWavBuffer);
          await enforceExact10SecAudio(rawDubWav, exact10DubWav);

          updateJobStage(job.id, 'Muxing dubbed audio & preserving 10.00s MP4...');
          const outFilename = createMediaFilename('translated', 'mp4');
          outPath = resolveSafeMediaPath(outFilename);
          if (!outPath) throw new Error('Invalid output path.');

          const finalDuration = await enforceExact10SecVideo(uploadedPath, outPath, {
            aspectRatio,
            resolution,
            audioTrackPath: exact10DubWav,
          });
          await verifySavedMediaFile(outPath);

          const record: CreationRecord = {
            id: crypto.randomUUID(),
            userId: authUser.uid,
            type: 'video-translator',
            title: translation.title,
            prompt: translation.originalText,
            language: targetLanguage,
            style: `Translated to ${SERVER_LANG_LABELS[targetLanguage] ?? 'English'}`,
            aspectRatio,
            resolution,
            duration: finalDuration,
            filename: outFilename,
            mediaUrl: `/api/media/${outFilename}`,
            mediaKind: 'video',
            mimeType: 'video/mp4',
            originalText: translation.originalText,
            translatedText: translation.translatedText,
            subtitles: translation.subtitles,
            hasAudio: true,
            createdAt: new Date().toISOString(),
          };

          await addCreation(record);
          completeJob(job.id, withSignedMediaUrl(record, authUser.uid));
        } catch (err) {
          if (outPath) {
            await fsp.unlink(outPath).catch(() => undefined);
          }
          const parsed = formatGenerationError(err);
          failJob(job.id, parsed.message, parsed.status);
        } finally {
          await cleanupFiles(tmpFiles);
        }
      });
    }
  );

  // 6. Story to Video (Exact 10.00s HD MP4 + Narration · 4 Videos / Day Quota)
  app.post('/api/generate/story-to-video', resolveAuthOrGuest, async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    if (!(await enforceDailyQuotaOrRespond(authUser.uid, res))) return;
    const story = String(req.body?.story ?? '').trim();
    if (!story) {
      res
        .status(400)
        .json({ error: 'Please write a short story or scene description.' });
      return;
    }

    const style = String(req.body?.style ?? 'cinematic').trim();
    const narrationLanguage = parseLanguage(req.body?.language);
    const voiceName = req.body?.voiceName ? String(req.body.voiceName) : undefined;
    const voiceGender = resolveVoiceGender(voiceName, parseGender(req.body?.voiceGender));
    const voiceStyle = String(req.body?.voiceStyle ?? 'Warm Storyteller').trim();
    const includeNarration = req.body?.includeNarration !== false;
    const aspectRatio = parseAspectRatio(req.body?.aspectRatio);
    const resolution = parseResolution(req.body?.resolution);
    const requestedDuration = parseRequestedDuration(req.body?.durationSeconds);
    const hfUserToken = await resolveHfTokenForRequest(req);

    const job = createJob({
      uid: authUser.uid,
      type: 'story-to-video',
      initialStage: 'Building story script & scene plan...',
    });

    await dispatchJob(res, job, async () => {
      const tmpFiles: string[] = [];
      let outPath: string | null = null;
      try {
        const expanded = await expandStoryToScript({
          story,
          style,
          narrationLanguage,
        }).catch(() => ({
          title: 'Story Scene',
          detectedLanguage: 'en' as const,
          characterReferencePrompt: story,
          videoPrompt: story,
          narrationScript: story,
          subtitles: [{ start: 0, end: requestedDuration, text: story }],
        }));

        const zg = await generateTextToVideoWithZeroGpu({
          prompt: `${expanded.videoPrompt}. Visual style: ${style}. Continuous cinematic story sequence.`,
          aspectRatio,
          requestedDurationSec: Math.min(5, Math.max(3, requestedDuration)),
          hfToken: hfUserToken,
          onProgress: (stage) => updateJobStage(job.id, stage),
        });
        const modelUsed = zg.modelUsed;
        const rawVidTmp = path.join(TMP_UPLOAD_DIR, `story_vid_${crypto.randomUUID()}.mp4`);
        tmpFiles.push(rawVidTmp);
        await fsp.writeFile(rawVidTmp, zg.buffer);

        let narrationAudioPath: string | undefined;
        let spokenScript = expanded.narrationScript;
        if (includeNarration) {
          try {
            updateJobStage(job.id, 'Generating 10-second story narration...');
            const narration = await synthesizeNarrationForVideo({
              sourceText: expanded.narrationScript || story,
              language: narrationLanguage,
              voiceGender,
              voiceName,
              voiceStyle,
              targetDurationSec: 10,
              tmpFiles,
            });
            narrationAudioPath = narration.audioPath;
            spokenScript = narration.script;
          } catch (ttsErr) {
            console.warn('[VISIONAI] Optional story narration skipped:', ttsErr);
          }
        }

        updateJobStage(job.id, 'Finalizing exact 10.00s HD story MP4...');
        const outFilename = createMediaFilename('story', 'mp4');
        outPath = resolveSafeMediaPath(outFilename);
        if (!outPath) throw new Error('Invalid output path.');

        const finalDuration = await enforceExact10SecVideo(rawVidTmp, outPath, {
          aspectRatio,
          resolution,
          audioTrackPath: narrationAudioPath,
        });
        await verifySavedMediaFile(outPath);

        const record: CreationRecord = {
          id: crypto.randomUUID(),
          userId: authUser.uid,
          type: 'story-to-video',
          title: expanded.title,
          prompt: story,
          language: narrationLanguage,
          style: `${style} · ${modelUsed}`,
          aspectRatio,
          resolution,
          duration: finalDuration,
          filename: outFilename,
          mediaUrl: `/api/media/${outFilename}`,
          mediaKind: 'video',
          mimeType: 'video/mp4',
          translatedText: spokenScript,
          hasAudio: Boolean(narrationAudioPath),
          subtitles: expanded.subtitles.map((s) => ({
            ...s,
            start: Math.min(s.start, finalDuration),
            end: Math.min(s.end, finalDuration),
          })),
          createdAt: new Date().toISOString(),
        };

        await addCreation(record);
        await consumeDailyVideoQuota(authUser.uid);
        completeJob(job.id, withSignedMediaUrl(record, authUser.uid), modelUsed);
      } catch (err) {
        if (outPath) {
          await fsp.unlink(outPath).catch(() => undefined);
        }
        const parsed = formatGenerationError(err);
        failJob(job.id, parsed.message, parsed.status, {
          spaceUrl: parsed.spaceUrl,
          isQuotaError: parsed.isQuotaError,
        });
      } finally {
        await cleanupFiles(tmpFiles);
      }
    });
  });

  // 7. Text to Image (ZeroGPU FLUX.1-schnell / Z-Image-Turbo)
  app.post('/api/generate/text-to-image', resolveAuthOrGuest, async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const prompt = String(req.body?.prompt ?? '').trim();
    if (!prompt) {
      res
        .status(400)
        .json({ error: 'Please enter an image prompt in English or Urdu.' });
      return;
    }

    const style = String(req.body?.style ?? 'cinematic').trim();
    const aspectRatio = parseAspectRatio(req.body?.aspectRatio);
    const hfUserToken = await resolveHfTokenForRequest(req);

    const job = createJob({
      uid: authUser.uid,
      type: 'text-to-image',
      initialStage: 'Analyzing prompt & visual composition...',
    });

    await dispatchJob(res, job, async () => {
      const tmpFiles: string[] = [];
      let outPath: string | null = null;
      try {
        const enhanced = await analyzeAndEnhancePrompt({
          prompt,
          style,
        }).catch(() => ({
          visualPrompt: prompt,
          detectedLanguage: 'en' as const,
          title: 'VISIONAI Image',
          urduSubtitle: '',
          englishSubtitle: '',
        }));

        const imagePrompt = `${enhanced.visualPrompt}. Visual style: ${style}. Ultra-detailed composition, crisp studio lighting, high fidelity.`;

        const { buffer, modelUsed } = await generateImageWithZeroGpu({
          prompt: imagePrompt,
          aspectRatio,
          hfToken: hfUserToken,
          onProgress: (stage) => updateJobStage(job.id, stage),
        });

        updateJobStage(job.id, 'Converting to verified HD PNG artwork...');
        const rawImgTmp = path.join(TMP_UPLOAD_DIR, `raw_img_${crypto.randomUUID()}.bin`);
        tmpFiles.push(rawImgTmp);
        await fsp.writeFile(rawImgTmp, buffer);

        const outFilename = createMediaFilename('image', 'png');
        outPath = resolveSafeMediaPath(outFilename);
        if (!outPath) throw new Error('Invalid output path.');

        await convertImageToPng(rawImgTmp, outPath);
        await verifySavedMediaFile(outPath);

        const record: CreationRecord = {
          id: crypto.randomUUID(),
          userId: authUser.uid,
          type: 'text-to-image',
          title: enhanced.title || 'VISIONAI Image',
          prompt,
          language: enhanced.detectedLanguage,
          style: `${style} · ${modelUsed}`,
          aspectRatio,
          duration: 0,
          filename: outFilename,
          mediaUrl: `/api/media/${outFilename}`,
          mediaKind: 'image',
          mimeType: 'image/png',
          createdAt: new Date().toISOString(),
        };

        await addCreation(record);
        completeJob(job.id, withSignedMediaUrl(record, authUser.uid), modelUsed);
      } catch (err) {
        if (outPath) {
          await fsp.unlink(outPath).catch(() => undefined);
        }
        const parsed = formatGenerationError(err);
        failJob(job.id, parsed.message, parsed.status, {
          spaceUrl: parsed.spaceUrl,
          isQuotaError: parsed.isQuotaError,
        });
      } finally {
        await cleanupFiles(tmpFiles);
      }
    });
  });

  // 8. Quota-Free Voiced Motion Video Reel (Smooth Ken-Burns MP4 + Real Gemini Voiceover, No ZeroGPU Limit)
  app.post(
    '/api/generate/voiced-motion-reel',
    resolveAuthOrGuest,
    uploadImage.single('image'),
    async (req, res) => {
      const authUser = (req as AuthenticatedRequest).authUser!;
      if (!(await enforceDailyQuotaOrRespond(authUser.uid, res))) {
        await cleanupFiles([req.file?.path]);
        return;
      }
      const prompt = String(req.body?.prompt ?? '').trim();
      if (!prompt && !req.file) {
        res.status(400).json({ error: 'Please enter a prompt or upload an image.' });
        return;
      }

      const uploadedPath = req.file?.path;
      const style = String(req.body?.style ?? 'cinematic').trim();
      const aspectRatio = parseAspectRatio(req.body?.aspectRatio);
      const resolution = parseResolution(req.body?.resolution);
      const requestedDuration = 10;
      const voiceLanguage = parseLanguage(req.body?.voiceLanguage ?? req.body?.language ?? 'en');
      const voiceName = req.body?.voiceName ? String(req.body.voiceName) : undefined;
      const voiceGender = resolveVoiceGender(voiceName, parseGender(req.body?.voiceGender));
      const voiceStyle = String(req.body?.voiceStyle ?? 'Cinematic Narrator').trim();
      const customVoiceScript = String(req.body?.voiceScript ?? '').trim();
      const featureTypeRaw = String(req.body?.featureType ?? 'text-to-video').trim();
      const allowedReelTypes: CreationFeatureType[] = [
        'text-to-video',
        'image-to-video',
        'story-to-video',
        'urdu-studio',
      ];
      const featureType: CreationFeatureType = allowedReelTypes.includes(
        featureTypeRaw as CreationFeatureType
      )
        ? (featureTypeRaw as CreationFeatureType)
        : 'text-to-video';

      const job = createJob({
        uid: authUser.uid,
        type: featureType,
        initialStage: 'Preparing voiced motion script (No GPU Limit)...',
      });

      await dispatchJob(res, job, async () => {
        const tmpFiles: string[] = uploadedPath ? [uploadedPath] : [];
        let outPath: string | null = null;
        try {
          let sourceImagePath = uploadedPath;
          if (!sourceImagePath) {
            const lowerStyle = style.toLowerCase();
            const assetName =
              lowerStyle.includes('anime') || lowerStyle.includes('cartoon') || lowerStyle.includes('pixar')
                ? 'style_anime_scene_1796913377179.jpg'
                : lowerStyle.includes('cyber') || lowerStyle.includes('3d') || lowerStyle.includes('fantasy')
                  ? 'hero_studio_canvas_1796913376282.jpg'
                  : 'style_cinematic_scene_1796913377312.jpg';
            sourceImagePath = path.resolve(process.cwd(), 'src/assets/images', assetName);
          }

          updateJobStage(job.id, 'Synthesizing studio voiceover (Gemini Free Tier)...');
          const narrationSource = customVoiceScript || prompt || 'Bring this scene to life with calm poetic emotion.';
          const narration = await synthesizeNarrationForVideo({
            sourceText: narrationSource,
            language: voiceLanguage,
            voiceGender,
            voiceName,
            voiceStyle,
            targetDurationSec: requestedDuration,
            tmpFiles,
          });

          updateJobStage(job.id, 'Rendering smooth HD motion MP4 with voiceover...');
          const outFilename = createMediaFilename('reel', 'mp4');
          outPath = resolveSafeMediaPath(outFilename);
          if (!outPath) throw new Error('Invalid output path.');

          const realDuration = await renderMotionReelFromImage(
            sourceImagePath,
            narration.audioPath,
            outPath,
            {
              aspectRatio,
              resolution,
              durationSec: requestedDuration,
            }
          );
          await verifySavedMediaFile(outPath);

          const titleWords = (prompt || 'Slideshow Reel').split(/\s+/).slice(0, 5).join(' ');
          const record: CreationRecord = {
            id: crypto.randomUUID(),
            userId: authUser.uid,
            type: featureType,
            title: titleWords.length > 4 ? `${titleWords} (Slideshow)` : 'Voiced Slideshow Reel',
            prompt: prompt || narration.script,
            language: narration.detectedLanguage,
            style: `${style} · Slideshow Zoom + Voiceover`,
            aspectRatio,
            resolution,
            duration: realDuration,
            filename: outFilename,
            mediaUrl: `/api/media/${outFilename}`,
            mediaKind: 'video',
            mimeType: 'video/mp4',
            translatedText: narration.script,
            subtitles: [{ start: 0, end: realDuration, text: narration.script }],
            hasAudio: true,
            createdAt: new Date().toISOString(),
          };

          await addCreation(record);
          await consumeDailyVideoQuota(authUser.uid);
          completeJob(job.id, withSignedMediaUrl(record, authUser.uid), 'Slideshow Zoom + Voiceover');
        } catch (err) {
          if (outPath) {
            await fsp.unlink(outPath).catch(() => undefined);
          }
          const parsed = formatGenerationError(err);
          failJob(job.id, parsed.message, parsed.status);
        } finally {
          await cleanupFiles(tmpFiles);
        }
      });
    }
  );

  // Always return JSON for unmatched /api routes so SPA HTML never masks API errors
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Multer & Express JSON error boundary
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const message = err instanceof Error ? err.message : 'Request failed.';
      if (req.path.startsWith('/api')) {
        res.status(400).json({ error: message });
        return;
      }
      res.status(500).json({ error: message });
    }
  );

  // Serve curated showcase sample videos with proper MIME types and byte-range seeking
  app.use('/showcase', express.static(path.resolve(process.cwd(), 'public/showcase')));

  // Vite dev middleware or production static build (skipped on Vercel serverless where CDN serves dist/)
  if (!IS_VERCEL) {
    if (process.env['NODE_ENV'] !== 'production') {
      const vitePkg = 'vite';
      const { createServer: createViteServer } = await import(/* @vite-ignore */ vitePkg);
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distDir));
      app.get(/.*/, (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  return app;
}

if (!IS_VERCEL) {
  createApp()
    .then((app) => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`VISIONAI server running on http://localhost:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start VISIONAI server:', err);
      process.exit(1);
    });
}
