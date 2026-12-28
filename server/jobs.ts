import crypto from 'node:crypto';
import type { CreationFeatureType, CreationRecord } from './storage.ts';

export type JobStatus = 'processing' | 'completed' | 'failed';

export interface GenerationJob {
  id: string;
  uid: string;
  type: CreationFeatureType;
  status: JobStatus;
  stage: string;
  modelUsed?: string;
  spaceUrl?: string;
  isQuotaError?: boolean;
  creation?: CreationRecord;
  error?: string;
  errorStatus?: number;
  createdAt: number;
  updatedAt: number;
}

const jobs = new Map<string, GenerationJob>();
const JOB_TTL_MS = 60 * 60 * 1000;

function pruneExpiredJobs(): void {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs.entries()) {
    if (job.updatedAt < cutoff) {
      jobs.delete(id);
    }
  }
}

export function createJob(params: {
  id?: string;
  uid: string;
  type: CreationFeatureType;
  initialStage: string;
}): GenerationJob {
  pruneExpiredJobs();
  const now = Date.now();
  const job: GenerationJob = {
    id: params.id || crypto.randomUUID(),
    uid: params.uid,
    type: params.type,
    status: 'processing',
    stage: params.initialStage,
    createdAt: now,
    updatedAt: now,
  };
  jobs.set(job.id, job);
  return job;
}

export function updateJobStage(id: string, stage: string): void {
  const job = jobs.get(id);
  if (!job || job.status !== 'processing') return;
  job.stage = stage;
  job.updatedAt = Date.now();
}

export function completeJob(
  id: string,
  creation: CreationRecord,
  modelUsed?: string
): void {
  const job = jobs.get(id);
  if (!job) return;
  job.status = 'completed';
  job.modelUsed = modelUsed;
  job.stage =
    creation.mediaKind === 'image'
      ? 'Completed (HD PNG ready)'
      : `Completed (${creation.duration.toFixed(2)}s ready)`;
  job.creation = creation;
  job.updatedAt = Date.now();
}

export function failJob(
  id: string,
  error: string,
  errorStatus = 500,
  opts: { spaceUrl?: string; isQuotaError?: boolean } = {}
): void {
  const job = jobs.get(id);
  if (!job) return;
  job.status = 'failed';
  job.error = error;
  job.errorStatus = errorStatus;
  job.spaceUrl = opts.spaceUrl;
  job.isQuotaError = opts.isQuotaError;
  job.updatedAt = Date.now();
}

export function getJob(id: string): GenerationJob | undefined {
  return jobs.get(id);
}
