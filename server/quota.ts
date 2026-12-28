import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const DAILY_VIDEO_LIMIT = 4;

const DATA_DIR = process.env['VERCEL']
  ? path.join(os.tmpdir(), 'visionai-data')
  : path.resolve(process.cwd(), 'data');
const QUOTA_FILE = path.resolve(DATA_DIR, 'daily_quota.json');

interface DailyQuotaStore {
  [uid: string]: {
    date: string;
    used: number;
  };
}

export interface DailyQuotaStatus {
  limit: number;
  used: number;
  remaining: number;
  resetDate: string;
}

let quotaQueue: Promise<void> = Promise.resolve();

function getTodayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function getNextResetUtc(): string {
  const now = new Date();
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0)
  );
  return next.toISOString();
}

async function readStoreUnsafe(): Promise<DailyQuotaStore> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(QUOTA_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as DailyQuotaStore) : {};
  } catch {
    return {};
  }
}

export async function getDailyVideoQuota(uid: string): Promise<DailyQuotaStatus> {
  const today = getTodayUtc();
  const store = await readStoreUnsafe();
  const entry = store[uid];
  const used = entry && entry.date === today ? Math.max(0, entry.used) : 0;
  return {
    limit: DAILY_VIDEO_LIMIT,
    used,
    remaining: Math.max(0, DAILY_VIDEO_LIMIT - used),
    resetDate: getNextResetUtc(),
  };
}

export async function canGenerateDailyVideo(uid: string): Promise<boolean> {
  const status = await getDailyVideoQuota(uid);
  return status.remaining > 0;
}

export async function consumeDailyVideoQuota(uid: string): Promise<DailyQuotaStatus> {
  const today = getTodayUtc();
  let result: DailyQuotaStatus = {
    limit: DAILY_VIDEO_LIMIT,
    used: 1,
    remaining: DAILY_VIDEO_LIMIT - 1,
    resetDate: getNextResetUtc(),
  };

  quotaQueue = quotaQueue.then(async () => {
    const store = await readStoreUnsafe();
    const prev = store[uid];
    const used = prev && prev.date === today ? prev.used + 1 : 1;
    store[uid] = { date: today, used };

    // Prune stale dates from older days to keep file compact
    for (const key of Object.keys(store)) {
      if (store[key]?.date !== today) {
        delete store[key];
      }
    }

    await fs.writeFile(QUOTA_FILE, JSON.stringify(store, null, 2), 'utf-8');
    result = {
      limit: DAILY_VIDEO_LIMIT,
      used,
      remaining: Math.max(0, DAILY_VIDEO_LIMIT - used),
      resetDate: getNextResetUtc(),
    };
  });

  await quotaQueue;
  return result;
}
