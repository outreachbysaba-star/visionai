export interface ZeroGpuSpaceInfo {
  id: string;
  host: string;
  spaceUrl: string;
  category: 'text-to-video' | 'image-to-video' | 'text-to-image' | 'talking-avatar';
  modelName: string;
  endpoint: string;
  maxDurationSec?: number;
  note: string;
}

export const ZEROGPU_SPACE_CATALOG: ZeroGpuSpaceInfo[] = [
  {
    id: 'Lightricks/ltx-video-distilled',
    host: 'https://lightricks-ltx-video-distilled.hf.space',
    spaceUrl: 'https://huggingface.co/spaces/Lightricks/ltx-video-distilled',
    category: 'text-to-video',
    modelName: 'LTX-Video 0.9.8 13B Distilled',
    endpoint: '/text_to_video',
    maxDurationSec: 8.5,
    note: 'Open-weight Text-to-Video & Image-to-Video on ZeroGPU (supports up to 8.5s clips).',
  },
  {
    id: 'zai-org/CogVideoX-5B-Space',
    host: 'https://zai-org-cogvideox-5b-space.hf.space',
    spaceUrl: 'https://huggingface.co/spaces/zai-org/CogVideoX-5B-Space',
    category: 'text-to-video',
    modelName: 'CogVideoX-5B',
    endpoint: '/generate',
    maxDurationSec: 6.0,
    note: 'Fallback Text-to-Video Space on ZeroGPU (6.0s clips at 8fps).',
  },
  {
    id: 'zerogpu-aoti/wan2-2-fp8da-aoti-faster',
    host: 'https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space',
    spaceUrl: 'https://huggingface.co/spaces/zerogpu-aoti/wan2-2-fp8da-aoti-faster',
    category: 'image-to-video',
    modelName: 'Wan 2.2 14B I2V Lightning',
    endpoint: '/generate_video',
    maxDurationSec: 5.0,
    note: 'Open-weight Wan 2.2 14B Image-to-Video Space on ZeroGPU (up to 5.0s clips).',
  },
  {
    id: 'black-forest-labs/FLUX.1-schnell',
    host: 'https://black-forest-labs-flux-1-schnell.hf.space',
    spaceUrl: 'https://huggingface.co/spaces/black-forest-labs/FLUX.1-schnell',
    category: 'text-to-image',
    modelName: 'FLUX.1-schnell',
    endpoint: '/infer',
    note: 'Fast 4-step open-weight image generator on ZeroGPU.',
  },
  {
    id: 'Tongyi-MAI/Z-Image-Turbo',
    host: 'https://tongyi-mai-z-image-turbo.hf.space',
    spaceUrl: 'https://huggingface.co/spaces/Tongyi-MAI/Z-Image-Turbo',
    category: 'text-to-image',
    modelName: 'Z-Image-Turbo',
    endpoint: '/generate',
    note: 'Fallback high-resolution open-weight image generator on ZeroGPU.',
  },
  {
    id: 'multimodalart/MoDA-fast-talking-head',
    host: 'https://multimodalart-moda-fast-talking-head.hf.space',
    spaceUrl: 'https://huggingface.co/spaces/multimodalart/MoDA-fast-talking-head',
    category: 'talking-avatar',
    modelName: 'MoDA Fast Talking Head',
    endpoint: '/generate_motion',
    maxDurationSec: 9.0,
    note: 'Audio-driven talking avatar lip-sync Space on ZeroGPU.',
  },
  {
    id: 'alexnasa/OmniAvatar',
    host: 'https://alexnasa-omniavatar.hf.space',
    spaceUrl: 'https://huggingface.co/spaces/alexnasa/OmniAvatar',
    category: 'talking-avatar',
    modelName: 'OmniAvatar-14B',
    endpoint: '/infer_scene',
    maxDurationSec: 8.0,
    note: 'Fallback 14B talking avatar Space on ZeroGPU.',
  },
];

interface GradioFileRef {
  path: string;
  url?: string;
  orig_name: string;
  mime_type: string;
  is_stream: boolean;
  meta: { _type: 'gradio.FileData' };
}

function buildAuthHeaders(hfToken?: string | null): Record<string, string> {
  if (hfToken && hfToken.trim()) {
    return { Authorization: `Bearer ${hfToken.trim()}` };
  }
  return {};
}

export class ZeroGpuError extends Error {
  public readonly status: number;
  public readonly isQuotaError: boolean;
  public readonly spaceUrl?: string;

  constructor(
    message: string,
    opts: { status?: number; isQuotaError?: boolean; spaceUrl?: string } = {}
  ) {
    super(message);
    this.name = 'ZeroGpuError';
    this.status = opts.status ?? 502;
    this.isQuotaError = Boolean(opts.isQuotaError);
    this.spaceUrl = opts.spaceUrl;
  }
}

export function formatZeroGpuErrorMessage(
  raw: string,
  spaceId: string,
  spaceUrl: string,
  hadUserOAuth: boolean
): ZeroGpuError {
  const lower = raw.toLowerCase();
  const isQuota =
    lower.includes('zerogpu quota') ||
    lower.includes('zerogpu runs limit') ||
    lower.includes('exceeded your gpu quota') ||
    lower.includes('more quota') ||
    lower.includes('unlogged user') ||
    lower.includes('quota exceeded') ||
    lower.includes('too many requests') ||
    lower.includes('429');

  if (isQuota) {
    const authHint = hadUserOAuth
      ? 'Your connected Hugging Face account has used its current ZeroGPU time window or hit a busy queue. Your daily 4/4 app quota was NOT used.'
      : 'Hugging Face limits free anonymous GPU usage per shared server IP. To generate real moving AI videos for free, connect your own Hugging Face account / add a free HF_TOKEN in Settings > Secrets, or open the official Space on Hugging Face and import the MP4 below. Your daily 4/4 app quota was NOT used.';
    return new ZeroGpuError(
      `Hugging Face ZeroGPU Quota Reached (${spaceId}): ${authHint} Details: ${raw}`,
      { status: 429, isQuotaError: true, spaceUrl }
    );
  }

  if (lower.includes('gated') || lower.includes('401') || lower.includes('403')) {
    return new ZeroGpuError(
      `Space ${spaceId} requires Hugging Face authentication or gated model access: ${raw}`,
      { status: 403, isQuotaError: false, spaceUrl }
    );
  }

  return new ZeroGpuError(`ZeroGPU Space (${spaceId}) error: ${raw}`, {
    status: 502,
    isQuotaError: false,
    spaceUrl,
  });
}

async function resolveGradioFnIndex(
  host: string,
  apiName: string,
  hfToken?: string | null
): Promise<number> {
  const cleanName = apiName.replace(/^\//, '');
  const res = await fetch(`${host}/config`, {
    headers: buildAuthHeaders(hfToken),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`Unable to inspect Space configuration (${res.status}).`);
  }
  const cfg = (await res.json()) as {
    dependencies?: Array<{ id?: number; api_name?: string }>;
  };
  const dep = (cfg.dependencies || []).find(
    (d) => d.api_name === cleanName || d.api_name === `/${cleanName}`
  );
  if (!dep || typeof dep.id !== 'number') {
    throw new Error(`Endpoint ${apiName} not found on ${host}.`);
  }
  return dep.id;
}

async function uploadBufferToGradio(params: {
  host: string;
  buffer: Buffer;
  filename: string;
  mimeType: string;
  hfToken?: string | null;
}): Promise<GradioFileRef> {
  const form = new FormData();
  form.append(
    'files',
    new Blob([new Uint8Array(params.buffer)], { type: params.mimeType }),
    params.filename
  );

  const res = await fetch(`${params.host}/gradio_api/upload`, {
    method: 'POST',
    headers: buildAuthHeaders(params.hfToken),
    body: form,
    signal: AbortSignal.timeout(45000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Failed uploading reference file to Space (${res.status}): ${body}`);
  }

  const paths = (await res.json()) as string[];
  if (!Array.isArray(paths) || !paths[0]) {
    throw new Error('Space upload did not return a file path.');
  }

  return {
    path: paths[0],
    orig_name: params.filename,
    mime_type: params.mimeType,
    is_stream: false,
    meta: { _type: 'gradio.FileData' },
  };
}

async function callGradioQueue(params: {
  spaceId: string;
  host: string;
  spaceUrl: string;
  apiName: string;
  data: unknown[];
  hfToken?: string | null;
  onProgress?: (stage: string) => void;
  timeoutMs?: number;
}): Promise<unknown[]> {
  const fnIndex = await resolveGradioFnIndex(params.host, params.apiName, params.hfToken);
  const sessionHash = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const authHeaders = buildAuthHeaders(params.hfToken);

  params.onProgress?.(`Joining ZeroGPU queue on ${params.spaceId}...`);

  const joinRes = await fetch(`${params.host}/gradio_api/queue/join`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({
      data: params.data,
      fn_index: fnIndex,
      session_hash: sessionHash,
    }),
    signal: AbortSignal.timeout(20000),
  });

  if (!joinRes.ok) {
    const text = await joinRes.text().catch(() => '');
    throw formatZeroGpuErrorMessage(
      text || `Queue join HTTP ${joinRes.status}`,
      params.spaceId,
      params.spaceUrl,
      Boolean(params.hfToken)
    );
  }

  const controller = new AbortController();
  const isVercel = Boolean(process.env['VERCEL']);
  const requestedTimeout = params.timeoutMs ?? 240_000;
  const effectiveTimeout = isVercel ? Math.min(requestedTimeout, 45_000) : requestedTimeout;
  const timeout = setTimeout(
    () => controller.abort(),
    effectiveTimeout
  );

  try {
    const streamRes = await fetch(
      `${params.host}/gradio_api/queue/data?session_hash=${encodeURIComponent(sessionHash)}`,
      {
        headers: {
          Accept: 'text/event-stream',
          ...authHeaders,
        },
        signal: controller.signal,
      }
    );

    if (!streamRes.ok || !streamRes.body) {
      const txt = await streamRes.text().catch(() => '');
      throw formatZeroGpuErrorMessage(
        txt || `Queue stream HTTP ${streamRes.status}`,
        params.spaceId,
        params.spaceUrl,
        Boolean(params.hfToken)
      );
    }

    const reader = streamRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;

        let evt: {
          msg?: string;
          rank?: number;
          queue_size?: number;
          rank_eta?: number;
          eta?: number;
          success?: boolean;
          output?: {
            data?: unknown[];
            error?: string | null;
          };
        };
        try {
          evt = JSON.parse(jsonStr);
        } catch {
          continue;
        }

        if (evt.msg === 'estimation') {
          const rank = typeof evt.rank === 'number' ? evt.rank + 1 : 1;
          const qSize = typeof evt.queue_size === 'number' ? evt.queue_size : rank;
          const eta =
            typeof evt.rank_eta === 'number'
              ? ` (~${Math.max(1, Math.round(evt.rank_eta))}s est.)`
              : '';
          params.onProgress?.(
            `Queued on ${params.spaceId}: position ${rank}/${qSize}${eta}...`
          );
        } else if (evt.msg === 'process_starts') {
          const eta =
            typeof evt.eta === 'number'
              ? ` (~${Math.max(1, Math.round(evt.eta))}s)`
              : '';
          params.onProgress?.(`Running on ZeroGPU (${params.spaceId})${eta}...`);
        } else if (evt.msg === 'process_completed') {
          if (evt.success === false || evt.output?.error) {
            const errText =
              typeof evt.output?.error === 'string' && evt.output.error
                ? evt.output.error
                : 'ZeroGPU generation failed during execution.';
            throw formatZeroGpuErrorMessage(
              errText,
              params.spaceId,
              params.spaceUrl,
              Boolean(params.hfToken)
            );
          }
          if (Array.isArray(evt.output?.data)) {
            return evt.output.data;
          }
          throw new Error(`Space ${params.spaceId} completed without output data.`);
        } else if (evt.msg === 'queue_full') {
          throw formatZeroGpuErrorMessage(
            'Queue is currently full on this ZeroGPU Space. Please wait a moment and try again.',
            params.spaceId,
            params.spaceUrl,
            Boolean(params.hfToken)
          );
        }
      }
    }

    throw new Error(`Stream from ${params.spaceId} closed before completion.`);
  } finally {
    clearTimeout(timeout);
  }
}

function extractFileUrl(item: unknown, host: string): string | null {
  if (!item || typeof item !== 'object') return null;
  const obj = item as Record<string, unknown>;
  if (typeof obj.url === 'string' && obj.url) {
    return obj.url;
  }
  if (obj.video && typeof obj.video === 'object') {
    const vid = obj.video as Record<string, unknown>;
    if (typeof vid.url === 'string' && vid.url) return vid.url;
    if (typeof vid.path === 'string' && vid.path) {
      return `${host}/gradio_api/file=${vid.path}`;
    }
  }
  if (obj.image && typeof obj.image === 'object') {
    const img = obj.image as Record<string, unknown>;
    if (typeof img.url === 'string' && img.url) return img.url;
    if (typeof img.path === 'string' && img.path) {
      return `${host}/gradio_api/file=${img.path}`;
    }
  }
  if (typeof obj.path === 'string' && obj.path) {
    return `${host}/gradio_api/file=${obj.path}`;
  }
  return null;
}

async function downloadGradioOutputFile(
  fileUrl: string,
  hfToken?: string | null
): Promise<{ buffer: Buffer; contentType: string }> {
  const res = await fetch(fileUrl, {
    headers: buildAuthHeaders(hfToken),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    throw new Error(`Failed downloading generated file (${res.status}).`);
  }
  const arrayBuffer = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    contentType: res.headers.get('content-type') || 'application/octet-stream',
  };
}

function getLtxDimensions(aspectRatio: '16:9' | '9:16' | '1:1'): {
  width: number;
  height: number;
} {
  if (aspectRatio === '9:16') return { width: 416, height: 704 };
  if (aspectRatio === '1:1') return { width: 512, height: 512 };
  return { width: 704, height: 416 };
}

function getImageDimensions(aspectRatio: '16:9' | '9:16' | '1:1'): {
  width: number;
  height: number;
  zImageChoice: string;
} {
  if (aspectRatio === '9:16') {
    return { width: 576, height: 1024, zImageChoice: '720x1280 ( 9:16 )' };
  }
  if (aspectRatio === '1:1') {
    return { width: 1024, height: 1024, zImageChoice: '1024x1024 ( 1:1 )' };
  }
  return { width: 1024, height: 576, zImageChoice: '1280x720 ( 16:9 )' };
}

export async function generateImageWithZeroGpu(params: {
  prompt: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  hfToken?: string | null;
  onProgress?: (stage: string) => void;
}): Promise<{ buffer: Buffer; contentType: string; modelUsed: string; spaceId: string }> {
  const dims = getImageDimensions(params.aspectRatio);
  let lastError: unknown;

  // Primary: black-forest-labs/FLUX.1-schnell
  try {
    const spaceId = 'black-forest-labs/FLUX.1-schnell';
    const host = 'https://black-forest-labs-flux-1-schnell.hf.space';
    const spaceUrl = `https://huggingface.co/spaces/${spaceId}`;

    const outputs = await callGradioQueue({
      spaceId,
      host,
      spaceUrl,
      apiName: '/infer',
      data: [params.prompt, 0, true, dims.width, dims.height, 4],
      hfToken: params.hfToken,
      onProgress: params.onProgress,
      timeoutMs: 120_000,
    });

    const url = extractFileUrl(outputs[0], host);
    if (!url) throw new Error('FLUX.1-schnell returned no image URL.');
    params.onProgress?.('Downloading generated FLUX.1-schnell image...');
    const downloaded = await downloadGradioOutputFile(url, params.hfToken);
    return {
      ...downloaded,
      modelUsed: 'FLUX.1-schnell',
      spaceId,
    };
  } catch (err) {
    lastError = err;
    if (err instanceof ZeroGpuError && err.isQuotaError) {
      throw err;
    }
    console.warn('[VISIONAI] FLUX.1-schnell failed, trying Z-Image-Turbo fallback:', err);
  }

  // Fallback: Tongyi-MAI/Z-Image-Turbo
  const fallbackId = 'Tongyi-MAI/Z-Image-Turbo';
  const fallbackHost = 'https://tongyi-mai-z-image-turbo.hf.space';
  const fallbackUrl = `https://huggingface.co/spaces/${fallbackId}`;

  const fallbackOut = await callGradioQueue({
    spaceId: fallbackId,
    host: fallbackHost,
    spaceUrl: fallbackUrl,
    apiName: '/generate',
    data: [params.prompt, dims.zImageChoice, 42, 8, 3, true, []],
    hfToken: params.hfToken,
    onProgress: params.onProgress,
    timeoutMs: 120_000,
  });

  const gallery = Array.isArray(fallbackOut[0]) ? fallbackOut[0] : [];
  const imgUrl = extractFileUrl(gallery[0] ?? fallbackOut[0], fallbackHost);
  if (!imgUrl) {
    throw lastError instanceof Error
      ? lastError
      : new Error('Z-Image-Turbo returned no image output.');
  }
  const downloaded = await downloadGradioOutputFile(imgUrl, params.hfToken);
  return {
    ...downloaded,
    modelUsed: 'Z-Image-Turbo',
    spaceId: fallbackId,
  };
}

export async function generateTextToVideoWithZeroGpu(params: {
  prompt: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  requestedDurationSec?: number;
  hfToken?: string | null;
  onProgress?: (stage: string) => void;
}): Promise<{ buffer: Buffer; modelUsed: string; spaceId: string }> {
  const { width, height } = getLtxDimensions(params.aspectRatio);
  // LTX-Video-Distilled supports 0.3s .. 8.5s; keep default leaner (3-5s) so it fits inside smaller ZeroGPU windows
  const duration = Math.min(5, Math.max(2, params.requestedDurationSec ?? 4));
  let lastError: unknown;

  // Primary: Lightricks/ltx-video-distilled (/text_to_video)
  try {
    const spaceId = 'Lightricks/ltx-video-distilled';
    const host = 'https://lightricks-ltx-video-distilled.hf.space';
    const spaceUrl = `https://huggingface.co/spaces/${spaceId}`;

    const outputs = await callGradioQueue({
      spaceId,
      host,
      spaceUrl,
      apiName: '/text_to_video',
      data: [
        params.prompt,
        'worst quality, inconsistent motion, blurry, jittery, distorted',
        null,
        null,
        height,
        width,
        'text-to-video',
        duration,
        9,
        42,
        true,
        1.0,
        true,
      ],
      hfToken: params.hfToken,
      onProgress: params.onProgress,
      timeoutMs: 240_000,
    });

    const videoUrl = extractFileUrl(outputs[0], host);
    if (!videoUrl) throw new Error('LTX-Video-Distilled returned no MP4 video.');
    params.onProgress?.('Downloading generated MP4 video...');
    const downloaded = await downloadGradioOutputFile(videoUrl, params.hfToken);
    return {
      buffer: downloaded.buffer,
      modelUsed: 'LTX-Video-Distilled (13B)',
      spaceId,
    };
  } catch (err) {
    lastError = err;
    if (err instanceof ZeroGpuError && err.isQuotaError) {
      throw err;
    }
    console.warn('[VISIONAI] LTX-Video T2V failed, trying CogVideoX-5B fallback:', err);
  }

  // Fallback: zai-org/CogVideoX-5B-Space (/generate)
  const fallbackId = 'zai-org/CogVideoX-5B-Space';
  const fallbackHost = 'https://zai-org-cogvideox-5b-space.hf.space';
  const fallbackUrl = `https://huggingface.co/spaces/${fallbackId}`;

  const outputs = await callGradioQueue({
    spaceId: fallbackId,
    host: fallbackHost,
    spaceUrl: fallbackUrl,
    apiName: '/generate',
    data: [params.prompt, null, null, 0.8, 42, true, false],
    hfToken: params.hfToken,
    onProgress: params.onProgress,
    timeoutMs: 300_000,
  });

  const videoUrl = extractFileUrl(outputs[0], fallbackHost);
  if (!videoUrl) {
    throw lastError instanceof Error
      ? lastError
      : new Error('CogVideoX-5B returned no MP4 video.');
  }
  const downloaded = await downloadGradioOutputFile(videoUrl, params.hfToken);
  return {
    buffer: downloaded.buffer,
    modelUsed: 'CogVideoX-5B',
    spaceId: fallbackId,
  };
}

export async function generateImageToVideoWithZeroGpu(params: {
  imageBuffer: Buffer;
  imageFilename: string;
  imageMimeType: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  requestedDurationSec?: number;
  hfToken?: string | null;
  timeoutMs?: number;
  onProgress?: (stage: string) => void;
}): Promise<{ buffer: Buffer; modelUsed: string; spaceId: string }> {
  let lastError: unknown;

  // Primary: zerogpu-aoti/wan2-2-fp8da-aoti-faster (Wan 2.2 14B I2V, up to 5.0s)
  try {
    const spaceId = 'zerogpu-aoti/wan2-2-fp8da-aoti-faster';
    const host = 'https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space';
    const spaceUrl = `https://huggingface.co/spaces/${spaceId}`;

    params.onProgress?.(`Uploading reference image to ${spaceId}...`);
    const fileRef = await uploadBufferToGradio({
      host,
      buffer: params.imageBuffer,
      filename: params.imageFilename,
      mimeType: params.imageMimeType,
      hfToken: params.hfToken,
    });

    const wanDuration = Math.min(5.0, Math.max(1.5, params.requestedDurationSec ?? 4.0));
    const outputs = await callGradioQueue({
      spaceId,
      host,
      spaceUrl,
      apiName: '/generate_video',
      data: [
        fileRef,
        params.prompt,
        6,
        'worst quality, blurry, static, distorted face, extra limbs',
        wanDuration,
        1,
        1,
        42,
        true,
      ],
      hfToken: params.hfToken,
      onProgress: params.onProgress,
      timeoutMs: params.timeoutMs ?? 240_000,
    });

    const videoUrl = extractFileUrl(outputs[0], host);
    if (!videoUrl) throw new Error('Wan 2.2 14B returned no MP4 video.');
    params.onProgress?.('Downloading Wan 2.2 MP4 video...');
    const downloaded = await downloadGradioOutputFile(videoUrl, params.hfToken);
    return {
      buffer: downloaded.buffer,
      modelUsed: 'Wan 2.2 14B I2V',
      spaceId,
    };
  } catch (err) {
    lastError = err;
    if (err instanceof ZeroGpuError && err.isQuotaError) {
      throw err;
    }
    console.warn('[VISIONAI] Wan 2.2 I2V failed, trying LTX-Video I2V fallback:', err);
  }

  // Fallback: Lightricks/ltx-video-distilled (/image_to_video)
  const fallbackId = 'Lightricks/ltx-video-distilled';
  const fallbackHost = 'https://lightricks-ltx-video-distilled.hf.space';
  const fallbackUrl = `https://huggingface.co/spaces/${fallbackId}`;
  const { width, height } = getLtxDimensions(params.aspectRatio);
  const ltxDuration = Math.min(8.0, Math.max(2.0, params.requestedDurationSec ?? 5.0));

  params.onProgress?.(`Uploading reference image to ${fallbackId}...`);
  const ltxFileRef = await uploadBufferToGradio({
    host: fallbackHost,
    buffer: params.imageBuffer,
    filename: params.imageFilename,
    mimeType: params.imageMimeType,
    hfToken: params.hfToken,
  });

  const outputs = await callGradioQueue({
    spaceId: fallbackId,
    host: fallbackHost,
    spaceUrl: fallbackUrl,
    apiName: '/image_to_video',
    data: [
      params.prompt,
      'worst quality, inconsistent motion, blurry, jittery, distorted',
      ltxFileRef,
      null,
      height,
      width,
      'image-to-video',
      ltxDuration,
      9,
      42,
      true,
      1.0,
      true,
    ],
    hfToken: params.hfToken,
    onProgress: params.onProgress,
    timeoutMs: params.timeoutMs ?? 240_000,
  });

  const videoUrl = extractFileUrl(outputs[0], fallbackHost);
  if (!videoUrl) {
    throw lastError instanceof Error
      ? lastError
      : new Error('LTX-Video I2V returned no MP4 video.');
  }
  const downloaded = await downloadGradioOutputFile(videoUrl, params.hfToken);
  return {
    buffer: downloaded.buffer,
    modelUsed: 'LTX-Video-Distilled I2V',
    spaceId: fallbackId,
  };
}

export type ModaEmotion =
  | 'Anger'
  | 'Contempt'
  | 'Disgust'
  | 'Fear'
  | 'Happiness'
  | 'Neutral'
  | 'Sadness'
  | 'Surprise'
  | 'None';

const VALID_MODA_EMOTIONS = new Set<ModaEmotion>([
  'Anger',
  'Contempt',
  'Disgust',
  'Fear',
  'Happiness',
  'Neutral',
  'Sadness',
  'Surprise',
  'None',
]);

export async function generateTalkingAvatarWithZeroGpu(params: {
  imageBuffer: Buffer;
  imageFilename: string;
  imageMimeType: string;
  audioBuffer: Buffer;
  audioFilename: string;
  expressionPrompt: string;
  emotion?: ModaEmotion;
  cfgScale?: number;
  hfToken?: string | null;
  onProgress?: (stage: string) => void;
}): Promise<{ buffer: Buffer; modelUsed: string; spaceId: string }> {
  let lastError: unknown;
  const safeEmotion: ModaEmotion =
    params.emotion && VALID_MODA_EMOTIONS.has(params.emotion) ? params.emotion : 'Neutral';
  const safeCfgScale =
    typeof params.cfgScale === 'number' && Number.isFinite(params.cfgScale)
      ? Math.min(3.0, Math.max(1.0, params.cfgScale))
      : 1.3;

  // Primary: multimodalart/MoDA-fast-talking-head (/generate_motion)
  // NOTE: MoDA accepts a single Source Image + Driving Audio + Emotion + CFG Scale (not an MP4 video).
  try {
    const spaceId = 'multimodalart/MoDA-fast-talking-head';
    const host = 'https://multimodalart-moda-fast-talking-head.hf.space';
    const spaceUrl = `https://huggingface.co/spaces/${spaceId}`;

    params.onProgress?.(`Uploading avatar photo & speech to ${spaceId}...`);
    const [imgRef, audioRef] = await Promise.all([
      uploadBufferToGradio({
        host,
        buffer: params.imageBuffer,
        filename: params.imageFilename,
        mimeType: params.imageMimeType,
        hfToken: params.hfToken,
      }),
      uploadBufferToGradio({
        host,
        buffer: params.audioBuffer,
        filename: params.audioFilename,
        mimeType: 'audio/wav',
        hfToken: params.hfToken,
      }),
    ]);

    const outputs = await callGradioQueue({
      spaceId,
      host,
      spaceUrl,
      apiName: '/generate_motion',
      data: [imgRef, audioRef, safeEmotion, safeCfgScale],
      hfToken: params.hfToken,
      onProgress: params.onProgress,
      timeoutMs: 240_000,
    });

    const videoUrl = extractFileUrl(outputs[0], host);
    if (!videoUrl) throw new Error('MoDA-fast-talking-head returned no video.');
    params.onProgress?.('Downloading lip-synced talking avatar MP4...');
    const downloaded = await downloadGradioOutputFile(videoUrl, params.hfToken);
    return {
      buffer: downloaded.buffer,
      modelUsed: 'MoDA Fast Talking Head',
      spaceId,
    };
  } catch (err) {
    lastError = err;
    if (err instanceof ZeroGpuError && err.isQuotaError) {
      throw err;
    }
    console.warn('[VISIONAI] MoDA failed, trying OmniAvatar fallback:', err);
  }

  // Fallback: alexnasa/OmniAvatar (/infer_scene)
  const fallbackId = 'alexnasa/OmniAvatar';
  const fallbackHost = 'https://alexnasa-omniavatar.hf.space';
  const fallbackUrl = `https://huggingface.co/spaces/${fallbackId}`;

  params.onProgress?.(`Uploading avatar photo & speech to ${fallbackId}...`);
  const [omniImgRef, omniAudioRef] = await Promise.all([
    uploadBufferToGradio({
      host: fallbackHost,
      buffer: params.imageBuffer,
      filename: params.imageFilename,
      mimeType: params.imageMimeType,
      hfToken: params.hfToken,
    }),
    uploadBufferToGradio({
      host: fallbackHost,
      buffer: params.audioBuffer,
      filename: params.audioFilename,
      mimeType: 'audio/wav',
      hfToken: params.hfToken,
    }),
  ]);

  const outputs = await callGradioQueue({
    spaceId: fallbackId,
    host: fallbackHost,
    spaceUrl: fallbackUrl,
    apiName: '/infer_scene',
    data: [omniImgRef, omniAudioRef, params.expressionPrompt, 4],
    hfToken: params.hfToken,
    onProgress: params.onProgress,
    timeoutMs: 240_000,
  });

  const videoUrl = extractFileUrl(outputs[0], fallbackHost);
  if (!videoUrl) {
    throw lastError instanceof Error
      ? lastError
      : new Error('OmniAvatar returned no video.');
  }
  const downloaded = await downloadGradioOutputFile(videoUrl, params.hfToken);
  return {
    buffer: downloaded.buffer,
    modelUsed: 'OmniAvatar-14B',
    spaceId: fallbackId,
  };
}
