import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type express from 'express';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  name: string;
}

export interface AuthenticatedRequest extends express.Request {
  authUser?: AuthenticatedUser;
}

function loadFirebaseProjectId(): string {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    if (parsed.projectId) return parsed.projectId;
  } catch {
    // Fallback to environment variable if config file is unavailable
  }
  return process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || '';
}

type AdminAuthInstance = {
  verifyIdToken: (token: string) => Promise<{
    uid?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
  }>;
};

let cachedAdminAuth: AdminAuthInstance | null | undefined;

async function getAdminAuthLazy(): Promise<AdminAuthInstance | null> {
  if (cachedAdminAuth !== undefined) return cachedAdminAuth;
  try {
    const [{ getApp, getApps, initializeApp }, { getAuth }] = await Promise.all([
      import('firebase-admin/app'),
      import('firebase-admin/auth'),
    ]);
    const firebaseProjectId = loadFirebaseProjectId();
    const adminApp = getApps().length
      ? getApp()
      : initializeApp(firebaseProjectId ? { projectId: firebaseProjectId } : undefined);
    cachedAdminAuth = getAuth(adminApp) as unknown as AdminAuthInstance;
  } catch (err) {
    console.warn('[VISIONAI] firebase-admin unavailable, using guest sessions:', err);
    cachedAdminAuth = null;
  }
  return cachedAdminAuth;
}

const MEDIA_SIGNING_SECRET =
  process.env.MEDIA_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');

const MEDIA_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

export async function verifyBearerIdToken(
  authHeader: string | undefined
): Promise<AuthenticatedUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;

  const adminAuth = await getAdminAuthLazy();
  if (!adminAuth) return null;

  const decoded = await adminAuth.verifyIdToken(token);
  if (!decoded.uid) return null;
  if (decoded.email_verified === false) {
    throw new Error('Please verify your Google account email before continuing.');
  }

  return {
    uid: decoded.uid,
    email: typeof decoded.email === 'string' ? decoded.email : '',
    name:
      typeof decoded.name === 'string' && decoded.name.trim()
        ? decoded.name.trim()
        : typeof decoded.email === 'string'
          ? decoded.email
          : 'VISIONAI Creator',
  };
}

export const GUEST_COOKIE_NAME = 'visionai_guest_id';

function isValidGuestId(value: unknown): value is string {
  return typeof value === 'string' && /^guest_[a-f0-9-]{16,64}$/.test(value);
}

export async function resolveAuthOrGuest(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  try {
    if (req.headers.authorization) {
      const user = await verifyBearerIdToken(req.headers.authorization);
      if (user) {
        (req as AuthenticatedRequest).authUser = user;
        next();
        return;
      }
    }
  } catch {
    // Fall back to guest session seamlessly if no valid Google token is active
  }

  const existingGuestCookie = req.cookies?.[GUEST_COOKIE_NAME];
  const headerGuestRaw = req.headers['x-guest-id'];
  const existingGuestHeader =
    typeof headerGuestRaw === 'string' ? headerGuestRaw.trim() : undefined;

  const existingGuest = isValidGuestId(existingGuestCookie)
    ? existingGuestCookie
    : isValidGuestId(existingGuestHeader)
      ? existingGuestHeader
      : undefined;

  const guestId = existingGuest ?? `guest_${crypto.randomUUID()}`;

  if (!isValidGuestId(existingGuestCookie)) {
    const isHttps =
      req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie(GUEST_COOKIE_NAME, guestId, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? 'none' : 'lax',
      path: '/',
      maxAge: 365 * 24 * 60 * 60 * 1000,
    });
  }

  (req as AuthenticatedRequest).authUser = {
    uid: guestId,
    email: '',
    name: 'VISIONAI Creator',
  };
  next();
}

export async function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  try {
    const user = await verifyBearerIdToken(req.headers.authorization);
    if (!user) {
      res.status(401).json({
        error: 'Authentication required.',
      });
      return;
    }
    (req as AuthenticatedRequest).authUser = user;
    next();
  } catch (err) {
    const message =
      err instanceof Error && err.message.includes('verify')
        ? err.message
        : 'Your sign-in session has expired or is invalid.';
    res.status(401).json({ error: message });
  }
}

export function signMediaToken(filename: string, uid: string): string {
  const exp = Date.now() + MEDIA_TOKEN_TTL_MS;
  const payload = JSON.stringify({ f: filename, u: uid, e: exp });
  const payloadB64 = Buffer.from(payload, 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', MEDIA_SIGNING_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifyMediaToken(
  token: string,
  expectedFilename: string
): { uid: string; filename: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', MEDIA_SIGNING_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const decoded = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf-8')
    ) as { f?: string; u?: string; e?: number };
    if (
      typeof decoded.f !== 'string' ||
      typeof decoded.u !== 'string' ||
      typeof decoded.e !== 'number'
    ) {
      return null;
    }
    if (decoded.f !== expectedFilename) return null;
    if (decoded.e < Date.now()) return null;
    return { uid: decoded.u, filename: decoded.f };
  } catch {
    return null;
  }
}

export function appendMediaTokenUrl(filename: string, uid: string): string {
  const token = signMediaToken(filename, uid);
  return `/api/media/${encodeURIComponent(filename)}?mt=${encodeURIComponent(token)}`;
}
