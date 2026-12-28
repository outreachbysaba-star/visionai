import crypto from 'node:crypto';
import type express from 'express';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 5000;

export const HF_AUTHORIZE_URL = 'https://huggingface.co/oauth/authorize';
export const HF_TOKEN_URL = 'https://huggingface.co/oauth/token';
export const HF_USERINFO_URL = 'https://huggingface.co/oauth/userinfo';
export const HF_ZEROGPU_QUOTA_URL = 'https://huggingface.co/api/spaces/zero-gpu/quota';
export const HF_OAUTH_SCOPE = 'openid profile inference-api';

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

export interface HfUserInfo {
  sub?: string;
  username?: string;
  name?: string;
  picture?: string;
  isPro?: boolean;
}

export interface HfZeroGpuQuota {
  secondsLeft?: number;
  dailyLimitSeconds?: number;
  tier?: string;
  raw?: Record<string, unknown>;
}

interface PendingStateEntry {
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

interface SessionEntry {
  accessToken: string;
  refreshToken?: string;
  tokenExpiresAt: number;
  sessionExpiresAt: number;
  user?: HfUserInfo;
}

const globalStore = globalThis as typeof globalThis & {
  __hfOauthPendingStates?: Map<string, PendingStateEntry>;
  __hfOauthSessions?: Map<string, SessionEntry>;
};

const pendingStates = (globalStore.__hfOauthPendingStates ??= new Map());
const sessions = (globalStore.__hfOauthSessions ??= new Map());

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  return Boolean(originHeader && originHeader === getExpectedOrigin());
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

export function isHfOAuthConfigured(): boolean {
  const clientId = (process.env['HF_CLIENT_ID'] || '').trim();
  const clientSecret = (process.env['HF_CLIENT_SECRET'] || '').trim();
  return Boolean(clientId && clientSecret);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function sha256Base64Url(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('base64url');
}

export function createOAuthState(): {
  state: string;
  nonce: string;
  codeChallenge: string;
} {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = sha256Base64Url(codeVerifier);

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });

  return { state, nonce, codeChallenge };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { ok: true; codeVerifier: string } | { ok: false } {
  if (!incomingState || !cookieNonce) return { ok: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { ok: false };
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { ok: false };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return { ok: false };
  }

  return { ok: true, codeVerifier: entry.codeVerifier };
}

export function saveHfSession(params: {
  sessionId: string;
  accessToken: string;
  refreshToken?: string;
  expiresInSec?: number;
  user?: HfUserInfo;
}): void {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.sessionExpiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }

  const expiresInMs =
    typeof params.expiresInSec === 'number' && params.expiresInSec > 0
      ? params.expiresInSec * 1000
      : 8 * 60 * 60 * 1000;

  sessions.set(params.sessionId, {
    accessToken: params.accessToken,
    refreshToken: params.refreshToken,
    tokenExpiresAt: now + expiresInMs,
    sessionExpiresAt: now + SESSION_TTL_MS,
    user: params.user,
  });
}

export function getHfSession(sessionId: string | undefined): SessionEntry | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.sessionExpiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export async function getValidHfUserTokenFromRequest(
  req: express.Request
): Promise<string | null> {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const entry = getHfSession(sid);
  if (!entry) return null;

  // Refresh if token is within 2 minutes of expiry and a refreshToken exists
  if (entry.tokenExpiresAt - Date.now() < 120_000 && entry.refreshToken && isHfOAuthConfigured()) {
    try {
      const tokenResp = await fetch(HF_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: entry.refreshToken,
          client_id: process.env['HF_CLIENT_ID'] || '',
          client_secret: process.env['HF_CLIENT_SECRET'] || '',
        }),
      });
      if (tokenResp.ok) {
        const refreshed = (await tokenResp.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
        };
        if (refreshed.access_token) {
          entry.accessToken = refreshed.access_token;
          if (refreshed.refresh_token) entry.refreshToken = refreshed.refresh_token;
          entry.tokenExpiresAt =
            Date.now() + ((refreshed.expires_in || 3600) * 1000);
        }
      }
    } catch {
      // Keep current token if refresh request fails transiently
    }
  }

  return entry.accessToken;
}

export function deleteHfSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export async function fetchHfUserProfile(accessToken: string): Promise<HfUserInfo | undefined> {
  try {
    const res = await fetch(HF_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as Record<string, unknown>;
    return {
      sub: typeof data.sub === 'string' ? data.sub : undefined,
      username:
        typeof data.preferred_username === 'string'
          ? data.preferred_username
          : typeof data.username === 'string'
            ? data.username
            : undefined,
      name: typeof data.name === 'string' ? data.name : undefined,
      picture: typeof data.picture === 'string' ? data.picture : undefined,
      isPro: Boolean(data.isPro),
    };
  } catch {
    return undefined;
  }
}

export async function fetchHfZeroGpuQuota(
  accessToken: string
): Promise<HfZeroGpuQuota | undefined> {
  try {
    const res = await fetch(HF_ZEROGPU_QUOTA_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as Record<string, unknown>;
    const secondsLeft =
      typeof data.secondsLeft === 'number'
        ? data.secondsLeft
        : typeof data.left === 'number'
          ? data.left
          : typeof data.remaining === 'number'
            ? data.remaining
            : undefined;
    const dailyLimitSeconds =
      typeof data.total === 'number'
        ? data.total
        : typeof data.limit === 'number'
          ? data.limit
          : undefined;
    const tier = typeof data.tier === 'string' ? data.tier : undefined;

    return {
      secondsLeft,
      dailyLimitSeconds,
      tier,
      raw: data,
    };
  } catch {
    return undefined;
  }
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Hugging Face account connected. This window will close automatically.'
    : 'Hugging Face sign-in could not be completed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Hugging Face OAuth</title></head>
  <body style="font-family:system-ui,sans-serif;background:#06091A;color:#e2e8f0;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
