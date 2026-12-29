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

function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid media data URL.');
  }
  const header = dataUrl.slice(5, commaIdx);
  const dataPart = dataUrl.slice(commaIdx + 1);
  const isBase64 = header.endsWith(';base64');
  const mime = (isBase64 ? header.slice(0, -7) : header) || 'application/octet-stream';

  if (isBase64) {
    const binary = atob(dataPart);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }
  return new Blob([decodeURIComponent(dataPart)], { type: mime });
}

export async function triggerVerifiedDownload(
  mediaUrl: string,
  filename: string,
  getToken?: () => Promise<string | null>
): Promise<void> {
  if (mediaUrl.startsWith('data:')) {
    const blob = dataUrlToBlob(mediaUrl);
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    setTimeout(() => {
      document.body.removeChild(anchor);
      URL.revokeObjectURL(objectUrl);
    }, 1000);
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
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
}
