export async function fetchJsonSafe<T>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(input, {
    credentials: 'include',
    ...init,
  });
  const rawText = await response.text();
  const contentType = response.headers.get('content-type') || '';

  let parsed: unknown = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (!response.ok) {
      const msg =
        typeof obj.error === 'string' && obj.error.trim()
          ? obj.error
          : `Request failed with HTTP ${response.status} ${response.statusText}`.trim();
      throw new Error(msg);
    }
    return parsed as T;
  }

  const trimmed = rawText.trim();
  const isHtml =
    contentType.includes('text/html') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html');

  if (isHtml) {
    throw new Error(
      `Server returned an HTML page (HTTP ${response.status} ${response.statusText || 'Error'}) instead of JSON. Please verify the studio server is running and try again.`
    );
  }

  throw new Error(
    trimmed
      ? `Unexpected server response (HTTP ${response.status}): ${trimmed.slice(0, 220)}`
      : `Empty response from server (HTTP ${response.status} ${response.statusText}).`
  );
}

let memoryGuestId: string | null = null;
const GUEST_STORAGE_KEY = 'visionai_guest_id';

export function getOrCreateGuestId(): string {
  try {
    const stored = window.localStorage.getItem(GUEST_STORAGE_KEY);
    if (stored && /^guest_[a-f0-9-]{16,64}$/.test(stored)) {
      memoryGuestId = stored;
      return stored;
    }
  } catch {
    // Ignore localStorage access errors in restricted frames
  }

  if (memoryGuestId) return memoryGuestId;

  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}-4000-8000-${Math.random().toString(16).slice(2, 14)}`;
  const generated = `guest_${uuid}`;
  memoryGuestId = generated;
  try {
    window.localStorage.setItem(GUEST_STORAGE_KEY, generated);
  } catch {
    // Keep in-memory fallback for this tab session
  }
  return generated;
}

export async function fetchAuthJson<T>(
  input: RequestInfo | URL,
  getToken: () => Promise<string | null>,
  init?: RequestInit
): Promise<T> {
  const token = await getToken().catch(() => null);
  const headers = new Headers(init?.headers ?? {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  headers.set('X-Guest-Id', getOrCreateGuestId());

  return fetchJsonSafe<T>(input, {
    ...init,
    headers,
  });
}

export function buildMediaDownloadUrl(mediaUrl: string): string {
  if (!mediaUrl) return '';
  if (mediaUrl.startsWith('data:') || mediaUrl.startsWith('blob:')) return mediaUrl;
  if (mediaUrl.includes('download=1')) return mediaUrl;
  return `${mediaUrl}${mediaUrl.includes('?') ? '&' : '?'}download=1`;
}

export function resolveAbsoluteUrl(relativeOrAbs: string): string {
  if (!relativeOrAbs) return '';
  if (
    /^https?:\/\//i.test(relativeOrAbs) ||
    relativeOrAbs.startsWith('data:') ||
    relativeOrAbs.startsWith('blob:')
  ) {
    return relativeOrAbs;
  }
  if (typeof window === 'undefined') return relativeOrAbs;
  return new URL(relativeOrAbs, window.location.origin).toString();
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid media data URL.');
  }
  const header = dataUrl.slice(5, commaIdx);
  const dataPart = dataUrl.slice(commaIdx + 1);
  const isBase64 = /;base64$/i.test(header);
  const rawMime = isBase64 ? header.slice(0, -7) : header;
  const mime = rawMime.split(';')[0].trim() || 'application/octet-stream';

  if (isBase64) {
    const cleaned = dataPart.replace(/\s+/g, '');
    const binary = atob(cleaned);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }
  return new Blob([decodeURIComponent(dataPart)], { type: mime });
}

export function ensureDownloadFilename(filename: string, mimeType?: string): string {
  const safe = (filename || '').trim().replace(/[\\/:*?"<>|]+/g, '_');
  const mime = (mimeType || '').toLowerCase();
  if (safe && /\.[a-z0-9]{2,5}$/i.test(safe)) {
    return safe;
  }
  if (mime.includes('video')) return safe ? `${safe}.mp4` : 'visionai-video.mp4';
  if (mime.includes('audio')) return safe ? `${safe}.wav` : 'visionai-audio.wav';
  if (mime.includes('image')) return safe ? `${safe}.png` : 'visionai-image.png';
  return safe || 'visionai-video.mp4';
}

function clickBlobDownload(url: string, filename: string, shouldRevoke: boolean): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    if (anchor.parentNode) {
      anchor.parentNode.removeChild(anchor);
    }
    if (shouldRevoke) {
      URL.revokeObjectURL(url);
    }
  }, 10_000);
}

function decodeBase64UrlJson<T>(value: string): T {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const binary = atob(normalized + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const text = new TextDecoder('utf-8').decode(bytes);
  return JSON.parse(text) as T;
}

/**
 * Fetches an authenticated generation/creation endpoint that may return either:
 * 1. Standard JSON (including `{ creation: { mediaUrl: "data:video/mp4;base64,..." } }`), or
 * 2. A direct binary media stream (`video/mp4`, `audio/wav`, `image/png`) paired with
 *    an `X-VisionAI-Creation` base64url metadata header when a Vercel serverless file
 *    exceeds the safe JSON Base64 size cap.
 */
export async function fetchCreationResponse<T>(
  input: RequestInfo | URL,
  getToken: () => Promise<string | null>,
  init?: RequestInit
): Promise<T> {
  const token = await getToken().catch(() => null);
  const headers = new Headers(init?.headers ?? {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  headers.set('X-Guest-Id', getOrCreateGuestId());
  headers.set('X-VisionAI-Inline-Stream', '1');

  const response = await fetch(input, {
    credentials: 'include',
    ...init,
    headers,
  });

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const creationHeader = response.headers.get('x-visionai-creation');

  if (
    response.ok &&
    creationHeader &&
    (contentType.startsWith('video/') ||
      contentType.startsWith('audio/') ||
      contentType.startsWith('image/'))
  ) {
    const meta = decodeBase64UrlJson<Record<string, unknown>>(creationHeader);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    return {
      creation: {
        ...meta,
        mediaUrl: objectUrl,
      },
    } as T;
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (!response.ok) {
      const msg =
        typeof obj.error === 'string' && obj.error.trim()
          ? obj.error
          : `Request failed with HTTP ${response.status} ${response.statusText}`.trim();
      throw new Error(msg);
    }
    return parsed as T;
  }

  const trimmed = rawText.trim();
  const isHtml =
    contentType.includes('text/html') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html');

  if (isHtml) {
    throw new Error(
      `Server returned an HTML page (HTTP ${response.status} ${response.statusText || 'Error'}) instead of JSON. Please verify the studio server is running and try again.`
    );
  }

  throw new Error(
    trimmed
      ? `Unexpected server response (HTTP ${response.status}): ${trimmed.slice(0, 220)}`
      : `Empty response from server (HTTP ${response.status} ${response.statusText}).`
  );
}

export async function triggerVerifiedDownload(
  mediaUrl: string,
  filename: string,
  getToken?: () => Promise<string | null>
): Promise<void> {
  if (!mediaUrl) {
    throw new Error('No media file is available to download yet.');
  }

  if (mediaUrl.startsWith('data:')) {
    const blob = dataUrlToBlob(mediaUrl);
    const objectUrl = URL.createObjectURL(blob);
    clickBlobDownload(objectUrl, ensureDownloadFilename(filename, blob.type), true);
    return;
  }

  if (mediaUrl.startsWith('blob:')) {
    clickBlobDownload(mediaUrl, ensureDownloadFilename(filename), false);
    return;
  }

  const url = buildMediaDownloadUrl(mediaUrl);
  const headers = new Headers();
  headers.set('X-Guest-Id', getOrCreateGuestId());
  if (getToken) {
    const token = await getToken().catch(() => null);
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  const response = await fetch(url, {
    credentials: 'include',
    headers,
  });
  const contentType = (response.headers.get('content-type') || '').toLowerCase();

  if (!response.ok || contentType.includes('application/json') || contentType.includes('text/html')) {
    const text = await response.text().catch(() => '');
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed?.error) {
        throw new Error(parsed.error);
      }
    } catch (err) {
      if (err instanceof Error && !err.message.includes('JSON')) {
        throw err;
      }
    }
    if (contentType.includes('text/html')) {
      throw new Error('Download failed because the server returned an HTML page instead of the media file.');
    }
    throw new Error(`Unable to download media file (HTTP ${response.status}).`);
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  clickBlobDownload(objectUrl, ensureDownloadFilename(filename, blob.type || contentType), true);
}
