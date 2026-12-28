import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export type CreationFeatureType =
  | 'text-to-video'
  | 'image-to-video'
  | 'talking-avatar'
  | 'voice-generator'
  | 'video-translator'
  | 'story-to-video'
  | 'urdu-studio'
  | 'text-to-image';

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
  originalText?: string;
}

export interface CreationRecord {
  id: string;
  userId?: string;
  type: CreationFeatureType;
  title: string;
  prompt: string;
  language: string;
  style?: string;
  aspectRatio?: '16:9' | '9:16' | '1:1';
  resolution?: '720p' | '1080p';
  duration: number;
  mediaUrl: string;
  filename: string;
  mediaKind: 'video' | 'audio' | 'image';
  mimeType: 'video/mp4' | 'audio/wav' | 'image/png';
  originalText?: string;
  translatedText?: string;
  subtitles?: SubtitleCue[];
  hasAudio?: boolean;
  createdAt: string;
}

const DATA_DIR = process.env['VERCEL']
  ? path.join(os.tmpdir(), 'visionai-data')
  : path.resolve(process.cwd(), 'data');
export const MEDIA_DIR = path.resolve(DATA_DIR, 'media');
const DB_FILE = path.resolve(DATA_DIR, 'creations.json');

let writeQueue: Promise<void> = Promise.resolve();

export async function ensureStorageReady(): Promise<void> {
  await fs.mkdir(MEDIA_DIR, { recursive: true });
  try {
    await fs.access(DB_FILE);
  } catch {
    await fs.writeFile(DB_FILE, '[]', 'utf-8');
  }
}

export function resolveSafeMediaPath(filename: string): string | null {
  if (!filename || !/^[a-zA-Z0-9_.-]+$/.test(filename)) {
    return null;
  }
  const resolved = path.resolve(MEDIA_DIR, filename);
  if (!resolved.startsWith(MEDIA_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function createMediaFilename(
  prefix: string,
  ext: 'mp4' | 'wav' | 'png'
): string {
  const safePrefix =
    prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'visionai';
  const id = crypto.randomUUID().slice(0, 12);
  return `${safePrefix}_${Date.now()}_${id}.${ext}`;
}

async function readCreationsUnsafe(): Promise<CreationRecord[]> {
  await ensureStorageReady();
  try {
    const raw = await fs.readFile(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function listCreations(userId?: string): Promise<CreationRecord[]> {
  const items = await readCreationsUnsafe();
  const filtered = userId
    ? items.filter((item) => item.userId === userId)
    : items;
  return filtered.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function findCreationByFilename(
  filename: string
): Promise<CreationRecord | undefined> {
  const items = await readCreationsUnsafe();
  return items.find((item) => item.filename === filename);
}

export async function findCreationById(
  id: string
): Promise<CreationRecord | undefined> {
  const items = await readCreationsUnsafe();
  return items.find((item) => item.id === id);
}

export async function addCreation(record: CreationRecord): Promise<CreationRecord> {
  writeQueue = writeQueue.then(async () => {
    const existing = await readCreationsUnsafe();
    existing.unshift(record);
    await fs.writeFile(DB_FILE, JSON.stringify(existing, null, 2), 'utf-8');
  });
  await writeQueue;
  return record;
}

export async function deleteCreation(
  id: string,
  userId?: string
): Promise<'deleted' | 'not_found' | 'forbidden'> {
  let result: 'deleted' | 'not_found' | 'forbidden' = 'not_found';
  writeQueue = writeQueue.then(async () => {
    const existing = await readCreationsUnsafe();
    const target = existing.find((item) => item.id === id);
    if (!target) {
      result = 'not_found';
      return;
    }
    if (userId && target.userId !== userId) {
      result = 'forbidden';
      return;
    }
    result = 'deleted';
    const remaining = existing.filter((item) => item.id !== id);
    await fs.writeFile(DB_FILE, JSON.stringify(remaining, null, 2), 'utf-8');

    const safePath = resolveSafeMediaPath(target.filename);
    if (safePath) {
      await fs.unlink(safePath).catch(() => undefined);
    }
  });
  await writeQueue;
  return result;
}
