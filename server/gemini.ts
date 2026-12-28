import { GoogleGenAI, Type } from '@google/genai';
import fs from 'node:fs/promises';
import type { SubtitleCue } from './storage.ts';

function getApiKey(): string {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'Gemini API key is not configured yet. Please add GEMINI_API_KEY in your environment variables (Vercel Project Settings > Environment Variables or AI Studio Secrets).'
    );
  }
  return key;
}

function getAiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: getApiKey(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getAudioBetaAiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: getApiKey(),
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getVideoBetaAiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: getApiKey(),
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getErrorStatusCode(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null && 'status' in err) {
    const status = (err as { status?: unknown }).status;
    if (typeof status === 'number') return status;
  }
  const msg = err instanceof Error ? err.message : String(err);
  const match = msg.match(/\b(400|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

function isPermanentAuthOrConfigError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const status = getErrorStatusCode(err);
  if (status === 400 || status === 403) return true;
  if (
    msg.includes('API_KEY_INVALID') ||
    msg.includes('API key not valid') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('not configured')
  ) {
    return true;
  }
  return false;
}

function isRetryableTemporaryError(err: unknown): boolean {
  if (isPermanentAuthOrConfigError(err)) return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const status = getErrorStatusCode(err);

  if (status === 429 && msg.includes('limit: 0')) {
    return false;
  }
  if (
    status === 503 ||
    status === 500 ||
    status === 502 ||
    status === 504 ||
    status === 429
  ) {
    return true;
  }
  return (
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('temporarily') ||
    msg.includes('timeout') ||
    msg.includes('deadline_exceeded') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('fetch failed')
  );
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function withExponentialBackoff<T>(
  operation: () => Promise<T>,
  options: { maxAttempts?: number; baseDelayMs?: number } = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 1500;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isRetryableTemporaryError(err)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 400);
      const delay = baseDelayMs * Math.pow(2, attempt - 1) + jitter;
      await sleepMs(delay);
    }
  }

  throw lastError;
}

function isFreeTierLimitZeroError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const status = getErrorStatusCode(err);
  const isRateLimit =
    status === 429 ||
    msg.includes('too_many_requests') ||
    msg.includes('rate limit exceeded') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota');
  return isRateLimit && /\blimit\s*:\s*0\b/.test(msg);
}

function extractReadableUpstreamError(rawMessage: string): string {
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { message?: string; status?: string; code?: number };
      };
      if (parsed?.error?.message) {
        return parsed.error.message;
      }
    } catch {
      // fall back to rawMessage
    }
  }
  return rawMessage.replace(/\s+/g, ' ').trim();
}

export function parseGeminiError(err: unknown): { status: number; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const cleanDetail = extractReadableUpstreamError(rawMessage);
  const status = getErrorStatusCode(err);

  if (
    rawMessage.includes('API_KEY_INVALID') ||
    rawMessage.includes('API key not valid') ||
    rawMessage.includes('not configured')
  ) {
    return {
      status: 400,
      message: `API Key Error (400): ${cleanDetail}`,
    };
  }
  if (rawMessage.includes('PERMISSION_DENIED') || status === 403) {
    return {
      status: 403,
      message: `Permission Denied (403): ${cleanDetail}`,
    };
  }
  if (
    rawMessage.includes('RESOURCE_EXHAUSTED') ||
    status === 429 ||
    rawMessage.toLowerCase().includes('quota') ||
    rawMessage.toLowerCase().includes('rate limit exceeded') ||
    rawMessage.includes('too_many_requests')
  ) {
    if (isFreeTierLimitZeroError(err)) {
      return {
        status: 429,
        message:
          'Video and image generation is currently unavailable on the free API tier because Google’s Gemini video and image models have a Free Tier quota of 0 requests per day. All features remain visible, and you can use AI Voice Generator, Video Translator, and Urdu Voiceover right now.',
      };
    }
    return {
      status: 429,
      message: `Temporary rate limit reached (HTTP 429). Please wait 15–30 seconds and try again. (${cleanDetail})`,
    };
  }
  if (
    status === 503 ||
    rawMessage.includes('UNAVAILABLE') ||
    rawMessage.toLowerCase().includes('high demand')
  ) {
    return {
      status: 503,
      message: `AI Service Unavailable (503): ${cleanDetail}`,
    };
  }
  if (rawMessage.includes('NOT_FOUND') || status === 404) {
    return {
      status: 404,
      message: `Model Endpoint Not Found (404): ${cleanDetail}`,
    };
  }
  if (rawMessage.toLowerCase().includes('timeout') || status === 504) {
    return {
      status: 504,
      message: `Request Timeout (504): ${cleanDetail}`,
    };
  }

  return {
    status: status ?? 500,
    message: cleanDetail || 'An unexpected error occurred during AI generation.',
  };
}

async function generateTextWithFallback(
  buildRequest: (model: string) => Parameters<GoogleGenAI['models']['generateContent']>[0]
): Promise<Awaited<ReturnType<GoogleGenAI['models']['generateContent']>>> {
  const ai = getAiClient();
  const models = [
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash',
    'gemini-3.6-flash',
    'gemini-2.5-flash',
    'gemini-4-hydrogen',
  ];
  let lastErr: unknown;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const req = buildRequest(model);
    try {
      return await withExponentialBackoff(
        () =>
          ai.models.generateContent({
            ...req,
            config: {
              ...req.config,
              httpOptions: { timeout: i === 0 ? 10000 : 20000 },
            },
          }),
        { maxAttempts: i === 0 ? 1 : 2, baseDelayMs: 800 }
      );
    } catch (err) {
      lastErr = err;
      if (isPermanentAuthOrConfigError(err) || isFreeTierLimitZeroError(err)) {
        throw err;
      }
      console.warn(`[VISIONAI] Text model ${model} failed, trying fallback.`);
    }
  }

  throw lastErr;
}

export interface EnhancedPromptResult {
  visualPrompt: string;
  detectedLanguage: 'en' | 'ur' | 'roman-ur';
  title: string;
  urduSubtitle: string;
  englishSubtitle: string;
}

export async function analyzeAndEnhancePrompt(params: {
  prompt: string;
  style?: string;
  cameraMotion?: string;
  characters?: string;
  scene?: string;
  action?: string;
}): Promise<EnhancedPromptResult> {
  const ai = getAiClient();

  const combinedInput = [
    `User Prompt: ${params.prompt}`,
    params.style ? `Visual Style: ${params.style}` : '',
    params.cameraMotion ? `Camera Movement: ${params.cameraMotion}` : '',
    params.characters ? `Characters: ${params.characters}` : '',
    params.scene ? `Scene/Setting: ${params.scene}` : '',
    params.action ? `Action: ${params.action}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const response = await generateTextWithFallback((model) => ({
    model,
    contents: combinedInput,
    config: {
      systemInstruction:
        'You are a film director and bilingual English/Urdu script specialist for VISIONAI. ' +
        'Your job is to prepare a crisp, vivid 10-second video generation prompt. ' +
        'Understand English, Urdu script (اردو), and Roman Urdu (like "ek larka barish mein bhaag raha hai"). ' +
        'Output JSON only: visualPrompt must be rich English tailored for a 10-second continuous shot matching the requested visual style (realistic, cinematic, cartoon, anime, or 3D) and camera movement; ' +
        'detectedLanguage must be "en", "ur", or "roman-ur"; title must be a short 3-6 word title; ' +
        'urduSubtitle must be a natural Urdu summary line; englishSubtitle must be a matching English line.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          visualPrompt: { type: Type.STRING },
          detectedLanguage: { type: Type.STRING },
          title: { type: Type.STRING },
          urduSubtitle: { type: Type.STRING },
          englishSubtitle: { type: Type.STRING },
        },
        required: [
          'visualPrompt',
          'detectedLanguage',
          'title',
          'urduSubtitle',
          'englishSubtitle',
        ],
      },
    },
  }));

  const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<EnhancedPromptResult>;
  const lang =
    parsed.detectedLanguage === 'ur' || parsed.detectedLanguage === 'roman-ur'
      ? parsed.detectedLanguage
      : 'en';

  return {
    visualPrompt: parsed.visualPrompt || params.prompt,
    detectedLanguage: lang,
    title: parsed.title || 'VISIONAI Creation',
    urduSubtitle: parsed.urduSubtitle || '',
    englishSubtitle: parsed.englishSubtitle || '',
  };
}

interface VideoModelTarget {
  model: string;
  apiVersion: 'v1' | 'v1beta';
}

const VIDEO_MODEL_CHAIN: VideoModelTarget[] = [
  { model: 'gemini-omni-1.2-flash', apiVersion: 'v1beta' },
  { model: 'gemini-omni-1.1-flash', apiVersion: 'v1beta' },
  { model: 'gemini-omni-flash-preview', apiVersion: 'v1beta' },
];

export async function generateVideoBufferWithOmni(params: {
  prompt: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  resolution: '720p' | '1080p';
  images?: Array<{ mimeType: string; dataBase64: string }>;
  previousInteractionId?: string;
  onProgress?: (stage: string) => void;
}): Promise<{ buffer: Buffer; interactionId?: string; modelUsed: string }> {
  const v1Ai = getAiClient();
  const v1BetaAi = getVideoBetaAiClient();

  const omniAspectRatio: '16:9' | '9:16' =
    params.aspectRatio === '9:16' ? '9:16' : '16:9';

  const inputBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
  > = [];

  if (params.images && params.images.length > 0) {
    for (const img of params.images) {
      inputBlocks.push({
        type: 'image',
        mime_type: img.mimeType,
        data: img.dataBase64,
      });
    }
  }
  inputBlocks.push({
    type: 'text',
    text: params.prompt,
  });

  let lastError: unknown;

  for (let i = 0; i < VIDEO_MODEL_CHAIN.length; i++) {
    const target = VIDEO_MODEL_CHAIN[i];
    const client = target.apiVersion === 'v1beta' ? v1BetaAi : v1Ai;

    params.onProgress?.(
      i === 0
        ? `Generating 10s video with ${target.model}...`
        : `Primary busy — trying fallback model ${target.model}...`
    );

    try {
      const interaction = await withExponentialBackoff(
        () =>
          client.interactions.create(
            {
              model: target.model,
              ...(params.previousInteractionId
                ? { previous_interaction_id: params.previousInteractionId }
                : {}),
              input: inputBlocks.length === 1 ? params.prompt : inputBlocks,
              background: false,
              store: false,
              stream: false,
              response_format: {
                type: 'video',
                aspect_ratio: omniAspectRatio,
                duration: '10s',
                resolution: params.resolution,
              },
            },
            { timeout: 300000 }
          ),
        {
          maxAttempts: 3,
          baseDelayMs: 1200,
        }
      );

      const videoPart = interaction.output_video;
      if (!videoPart) {
        throw new Error(
          `Model ${target.model} completed without returning video data.`
        );
      }

      if (videoPart.data) {
        return {
          buffer: Buffer.from(videoPart.data, 'base64'),
          interactionId: interaction.id,
          modelUsed: target.model,
        };
      }

      if (videoPart.uri) {
        const buffer = await withExponentialBackoff(async () => {
          const res = await fetch(videoPart.uri!, {
            headers: {
              'x-goog-api-key': getApiKey(),
            },
          });
          if (!res.ok) {
            throw new Error(`Failed to download generated video (${res.status}).`);
          }
          const arrayBuffer = await res.arrayBuffer();
          return Buffer.from(arrayBuffer);
        });
        return {
          buffer,
          interactionId: interaction.id,
          modelUsed: target.model,
        };
      }

      throw new Error(`Model ${target.model} returned an empty video payload.`);
    } catch (err) {
      lastError = err;

      // Immediately propagate invalid API key, permission, or Free-Tier limit: 0 errors
      if (isPermanentAuthOrConfigError(err) || isFreeTierLimitZeroError(err)) {
        throw err;
      }

      const status = getErrorStatusCode(err);
      console.warn(
        `[VISIONAI] Video model ${target.model} (${target.apiVersion}) failed (${status ?? 'err'}), trying next fallback if available.`
      );
    }
  }

  throw lastError ?? new Error('Video generation failed across all configured models.');
}

export async function generateImageBufferWithGemini(params: {
  prompt: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  onProgress?: (stage: string) => void;
}): Promise<{ buffer: Buffer; mimeType: string; modelUsed: string }> {
  const ai = getAiClient();
  const models: Array<{ model: string; includeImageSize: boolean }> = [
    { model: 'gemini-3.1-flash-lite-image', includeImageSize: false },
    { model: 'gemini-nano-banana-3', includeImageSize: true },
  ];

  let lastErr: unknown;

  for (let i = 0; i < models.length; i++) {
    const target = models[i];
    params.onProgress?.(
      i === 0
        ? `Generating HD image with ${target.model}...`
        : `Trying fallback image model ${target.model}...`
    );

    try {
      const response = await withExponentialBackoff(
        () =>
          ai.models.generateContent({
            model: target.model,
            contents: {
              parts: [{ text: params.prompt }],
            },
            config: {
              imageConfig: target.includeImageSize
                ? { aspectRatio: params.aspectRatio, imageSize: '1K' }
                : { aspectRatio: params.aspectRatio },
            },
          }),
        { maxAttempts: 2, baseDelayMs: 1000 }
      );

      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.thought) continue;
        if (part.inlineData?.data) {
          return {
            buffer: Buffer.from(part.inlineData.data, 'base64'),
            mimeType: part.inlineData.mimeType || 'image/png',
            modelUsed: target.model,
          };
        }
      }

      lastErr = new Error(`Model ${target.model} completed without returning image data.`);
    } catch (err) {
      lastErr = err;
      if (isPermanentAuthOrConfigError(err) || isFreeTierLimitZeroError(err)) {
        throw err;
      }
      console.warn(`[VISIONAI] Image model ${target.model} failed, trying fallback.`);
    }
  }

  throw lastErr ?? new Error('Image generation failed across configured models.');
}

export async function generateConsistencyImage(params: {
  prompt: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
}): Promise<{ mimeType: string; dataBase64: string } | null> {
  const ai = getAiClient();
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite-image',
      contents: {
        parts: [{ text: params.prompt }],
      },
      config: {
        imageConfig: {
          aspectRatio: params.aspectRatio,
        },
        httpOptions: { timeout: 25000 },
      },
    });
    for (const part of response.candidates?.[0]?.content?.parts ?? []) {
      if (part.thought) continue;
      if (part.inlineData?.data) {
        return {
          mimeType: part.inlineData.mimeType || 'image/png',
          dataBase64: part.inlineData.data,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export type VoiceGender = 'female' | 'male';

const VOICE_MAP: Record<VoiceGender, string[]> = {
  female: ['Kore', 'Zephyr', 'Aoede', 'Leda'],
  male: ['Puck', 'Charon', 'Fenrir', 'Orus'],
};

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  ur: 'Urdu (Perso-Arabic Urdu script)',
  ar: 'Arabic',
  hi: 'Hindi (Devanagari script)',
  pa: 'Punjabi',
  fa: 'Persian (Farsi)',
  tr: 'Turkish',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  pt: 'Portuguese',
  ru: 'Russian',
  zh: 'Chinese (Mandarin)',
  ja: 'Japanese',
  ko: 'Korean',
};

export function getLanguageName(code: string): string {
  return LANGUAGE_NAMES[code] ?? 'English';
}

function ensureWavBuffer(rawBuffer: Buffer, mimeType?: string): Buffer {
  if (
    rawBuffer.length >= 12 &&
    rawBuffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    rawBuffer.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return rawBuffer;
  }

  const rateMatch = mimeType?.match(/rate\s*=\s*(\d+)/i);
  const chanMatch = mimeType?.match(/channels\s*=\s*(\d+)/i);
  const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
  const numChannels = chanMatch ? Number(chanMatch[1]) : 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);

  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + rawBuffer.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM subchunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(rawBuffer.length, 40);

  return Buffer.concat([header, rawBuffer]);
}

export async function generateSpeechWav(params: {
  text: string;
  language: string;
  gender: VoiceGender;
  style?: string;
  voiceName?: string;
}): Promise<Buffer> {
  const ttsAi = getAudioBetaAiClient();

  const allowedVoices = VOICE_MAP[params.gender] || VOICE_MAP.female;
  const chosenVoice =
    params.voiceName && allowedVoices.includes(params.voiceName)
      ? params.voiceName
      : allowedVoices[0];

  const langLabel = getLanguageName(params.language);
  const langHint = `Speak clearly in natural, expressive ${langLabel} pronunciation`;

  const styleInstruction = params.style
    ? `${langHint}, tone: ${params.style}, paced smoothly to fit cleanly within 9 seconds`
    : `${langHint}, studio-quality voiceover paced smoothly within 9 seconds`;

  const ttsModels = [
    'gemini-3.8-flash-lite-tts',
    'gemini-3.8-flash-tts',
    'gemini-3.1-flash-tts-preview',
    'gemini-2.5-flash-preview-tts',
  ];
  let lastErr: unknown;

  for (const ttsModel of ttsModels) {
    const supportsSpeechMetadata = ttsModel.startsWith('gemini-3.8-');
    try {
      const response = await withExponentialBackoff(
        () =>
          ttsAi.models.generateContent({
            model: ttsModel,
            contents: [
              {
                role: 'user',
                parts: [
                  supportsSpeechMetadata
                    ? {
                        text: params.text,
                        speechMetadata: {
                          style: styleInstruction,
                        },
                      }
                    : {
                        text: params.text,
                      },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: chosenVoice },
                },
              },
            },
          }),
        { maxAttempts: 2, baseDelayMs: 900 }
      );

      const inline = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (inline?.data) {
        const rawBuf = Buffer.from(inline.data, 'base64');
        return ensureWavBuffer(rawBuf, inline.mimeType);
      }
      lastErr = new Error(
        'Speech synthesis returned empty audio. Please adjust your script and try again.'
      );
    } catch (err) {
      lastErr = err;
      if (isPermanentAuthOrConfigError(err) || isFreeTierLimitZeroError(err)) {
        throw err;
      }
      console.warn(`[VISIONAI] TTS model ${ttsModel} failed, trying fallback.`);
    }
  }

  throw lastErr ?? new Error('Speech synthesis failed across available TTS models.');
}

export async function prepareVoiceScriptFor10Seconds(params: {
  text: string;
  language: string;
}): Promise<{ script: string; title: string; detectedLanguage: string }> {
  const targetLabel = getLanguageName(params.language);
  const response = await generateTextWithFallback((model) => ({
    model,
    contents: `Target spoken language: ${targetLabel} (code: ${params.language})\nInput text: ${params.text}`,
    config: {
      systemInstruction:
        'You prepare crisp voiceover scripts for 10-second clips in VISIONAI. ' +
        `Translate or adapt the input text into natural, fluent ${targetLabel} for speech synthesis. ` +
        'If the target language is Urdu ("ur") and the input is Roman Urdu or English, write fluent Perso-Arabic Urdu script with proper punctuation (never Devanagari). ' +
        'If the input is already in the target language, keep the user meaning faithful and concise enough to be spoken comfortably within 9.5 seconds (roughly 16-26 words max). ' +
        'Return JSON: { script, title, detectedLanguage } where title is in English (3-6 words) and detectedLanguage is the ISO language code (e.g. "en", "ur", "ar", "es", "fr").',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          script: { type: Type.STRING },
          title: { type: Type.STRING },
          detectedLanguage: { type: Type.STRING },
        },
        required: ['script', 'title', 'detectedLanguage'],
      },
    },
  }));

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    script?: string;
    title?: string;
    detectedLanguage?: string;
  };

  return {
    script: parsed.script || params.text,
    title: parsed.title || '10s AI Voiceover',
    detectedLanguage: parsed.detectedLanguage || params.language || 'en',
  };
}

export async function prepareVoiceScriptForDuration(params: {
  text: string;
  language: string;
  targetSeconds: number;
}): Promise<{ script: string; detectedLanguage: string }> {
  const targetLabel = getLanguageName(params.language);
  const safeSeconds = Math.max(2, Math.min(10, params.targetSeconds));
  const maxWords = Math.max(5, Math.floor((safeSeconds - 0.5) * 1.9));
  const minWords = Math.max(3, Math.floor(maxWords * 0.55));

  const response = await generateTextWithFallback((model) => ({
    model,
    contents: `Target spoken language: ${targetLabel} (code: ${params.language})\nVideo duration: ${safeSeconds.toFixed(1)} seconds\nSource text / scene prompt: ${params.text}`,
    config: {
      systemInstruction:
        'You write crisp, evocative voiceover narration sized precisely for short AI videos in VISIONAI. ' +
        `Produce ONE natural spoken sentence in ${targetLabel} that fits comfortably within ${(safeSeconds - 0.4).toFixed(1)} seconds (strictly between ${minWords} and ${maxWords} words). ` +
        'If the source text is a visual prompt, turn it into a poetic, natural narrator line — do NOT mention camera angles, aspect ratios, resolution, or words like "cinematic dolly" or "4K". ' +
        'If the source text is spoken dialogue, keep the exact meaning faithful while making it concise enough to finish cleanly before the video ends. ' +
        'If target language is Urdu ("ur"), write fluent Perso-Arabic Urdu script (never Devanagari). ' +
        'Return JSON only: { script, detectedLanguage }.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          script: { type: Type.STRING },
          detectedLanguage: { type: Type.STRING },
        },
        required: ['script', 'detectedLanguage'],
      },
    },
  }));

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    script?: string;
    detectedLanguage?: string;
  };

  return {
    script: (parsed.script || params.text).trim(),
    detectedLanguage: parsed.detectedLanguage || params.language || 'en',
  };
}

export async function transcribeAndTranslateVideoAudio(params: {
  audioPath: string | null;
  videoPath: string;
  sourceLanguage: string;
  targetLanguage: string;
}): Promise<{
  originalText: string;
  translatedText: string;
  subtitles: SubtitleCue[];
  title: string;
}> {
  const audioAi = getAudioBetaAiClient();

  let transcript = '';

  if (params.audioPath) {
    const audioBytes = await fs.readFile(params.audioPath);
    const transcribePrompt =
      params.sourceLanguage === 'ur'
        ? 'Transcribe the spoken Urdu words accurately using Perso-Arabic Urdu script ONLY (never Devanagari/Hindi script). Keep any English words natural. Return only the spoken transcript.'
        : params.sourceLanguage === 'auto'
          ? 'Transcribe all spoken words in this 10-second audio clip accurately in their original spoken language (use Perso-Arabic Urdu script for Urdu speech, never Devanagari/Hindi). Return only the spoken transcript.'
          : `Transcribe all spoken ${getLanguageName(params.sourceLanguage)} words in this 10-second audio clip accurately in their native script. Return only the spoken transcript.`;

    const transcribeModels = ['gemini-3.5-transcribe', 'gemini-3.5-flash-lite'];
    let lastTranscribeErr: unknown;

    for (const modelName of transcribeModels) {
      try {
        const transcribeRes = await withExponentialBackoff(
          () =>
            audioAi.models.generateContent({
              model: modelName,
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'audio/mp3',
                      data: audioBytes.toString('base64'),
                    },
                  },
                  {
                    text: transcribePrompt,
                  },
                ],
              },
            }),
          { maxAttempts: 2, baseDelayMs: 900 }
        );
        transcript = (transcribeRes.text ?? '').trim();
        if (transcript) break;
      } catch (err) {
        lastTranscribeErr = err;
        if (isPermanentAuthOrConfigError(err) || isFreeTierLimitZeroError(err)) {
          throw err;
        }
        console.warn(`[VISIONAI] Transcription model ${modelName} failed, trying fallback.`);
      }
    }

    if (!transcript && lastTranscribeErr) {
      throw lastTranscribeErr;
    }
  }

  if (!transcript) {
    throw new Error(
      'No spoken dialogue was detected in the uploaded video. Please upload a 10-second video that contains clear speech.'
    );
  }

  const targetName = getLanguageName(params.targetLanguage);
  const translateRes = await generateTextWithFallback((model) => ({
    model,
    contents: `Original transcript from a 10-second video:\n"${transcript}"\n\nTranslate into ${targetName}.`,
    config: {
      systemInstruction:
        'You are a precision video translator for 10-second videos. ' +
        `Translate the spoken transcript faithfully into ${targetName}. ` +
        'Keep translatedText concise enough to be spoken naturally within 9.5 seconds. ' +
        'Break the translation into 2 to 4 timed subtitle cues spanning 0 to 10 seconds (e.g., 0-3.3, 3.3-6.6, 6.6-10.0). ' +
        'If target language is Urdu, use authentic Perso-Arabic Urdu script (never Devanagari). Return strict JSON.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          translatedText: { type: Type.STRING },
          subtitles: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                start: { type: Type.NUMBER },
                end: { type: Type.NUMBER },
                text: { type: Type.STRING },
                originalText: { type: Type.STRING },
              },
              required: ['start', 'end', 'text'],
            },
          },
        },
        required: ['title', 'translatedText', 'subtitles'],
      },
    },
  }));

  const parsed = JSON.parse((translateRes.text ?? '{}').trim()) as {
    title?: string;
    translatedText?: string;
    subtitles?: SubtitleCue[];
  };

  return {
    originalText: transcript,
    translatedText: parsed.translatedText || transcript,
    subtitles:
      parsed.subtitles && parsed.subtitles.length > 0
        ? parsed.subtitles
        : [{ start: 0, end: 10, text: parsed.translatedText || transcript, originalText: transcript }],
    title: parsed.title || 'Translated 10s Video',
  };
}

export interface StoryExpansionResult {
  title: string;
  detectedLanguage: 'en' | 'ur' | 'roman-ur';
  characterReferencePrompt: string;
  videoPrompt: string;
  narrationScript: string;
  subtitles: SubtitleCue[];
}

export async function expandStoryToScript(params: {
  story: string;
  style: string;
  narrationLanguage: string;
}): Promise<StoryExpansionResult> {
  const targetNarration = getLanguageName(params.narrationLanguage);

  const response = await generateTextWithFallback((model) => ({
    model,
    contents: `Story / Scene Idea:\n${params.story}\n\nVisual Style: ${params.style}\nNarration Language: ${targetNarration}`,
    config: {
      systemInstruction:
        'You are a storyboard and animation director for VISIONAI. ' +
        'Convert the user story (which may be in English, Urdu, or Roman Urdu) into a cohesive 10-second animated film plan. ' +
        'Ensure strict character consistency: describe the main character appearance, outfit, and setting clearly in characterReferencePrompt (for generating a keyframe reference image) and repeat the exact same character details in videoPrompt for a 10-second continuous animated shot. ' +
        'Write a crisp 10-second voiceover narrationScript (16-24 words) in the requested narration language, and 3 timed subtitle cues spanning 0 to 10 seconds. Return strict JSON.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          detectedLanguage: { type: Type.STRING },
          characterReferencePrompt: { type: Type.STRING },
          videoPrompt: { type: Type.STRING },
          narrationScript: { type: Type.STRING },
          subtitles: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                start: { type: Type.NUMBER },
                end: { type: Type.NUMBER },
                text: { type: Type.STRING },
              },
              required: ['start', 'end', 'text'],
            },
          },
        },
        required: [
          'title',
          'detectedLanguage',
          'characterReferencePrompt',
          'videoPrompt',
          'narrationScript',
          'subtitles',
        ],
      },
    },
  }));

  const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<StoryExpansionResult>;
  const lang =
    parsed.detectedLanguage === 'ur' || parsed.detectedLanguage === 'roman-ur'
      ? parsed.detectedLanguage
      : 'en';

  return {
    title: parsed.title || '10s Story Video',
    detectedLanguage: lang,
    characterReferencePrompt: parsed.characterReferencePrompt || params.story,
    videoPrompt: parsed.videoPrompt || params.story,
    narrationScript: parsed.narrationScript || '',
    subtitles: parsed.subtitles || [],
  };
}
