import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../server.ts';

// Ensure Vercel mode is active even if a local/preview runner invokes this handler
if (!process.env['VERCEL']) {
  process.env['VERCEL'] = '1';
}

type ExpressApp = (req: IncomingMessage, res: ServerResponse) => unknown;

let appPromise: Promise<ExpressApp> | null = null;

function sendJsonError(res: ServerResponse, statusCode: number, message: string): void {
  if (res.headersSent || res.writableEnded) return;
  try {
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: message }));
  } catch {
    // Ignore secondary socket write errors
  }
}

async function getApp(): Promise<ExpressApp> {
  if (!appPromise) {
    appPromise = (createApp() as unknown as Promise<ExpressApp>).catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const app = await getApp();
    await new Promise<void>((resolve, reject) => {
      const onFinish = () => {
        cleanup();
        resolve();
      };
      const onClose = () => {
        cleanup();
        resolve();
      };
      const onError = (err: Error) => {
        cleanup();
        reject(err);
      };
      const cleanup = () => {
        res.off('finish', onFinish);
        res.off('close', onClose);
        res.off('error', onError);
      };
      res.once('finish', onFinish);
      res.once('close', onClose);
      res.once('error', onError);
      try {
        app(req, res);
      } catch (syncErr) {
        cleanup();
        reject(syncErr);
      }
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected serverless function error.';
    console.error('[VISIONAI Vercel API Error]', err);
    sendJsonError(res, 500, message);
  }
}
