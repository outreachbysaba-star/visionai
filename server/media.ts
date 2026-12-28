import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface MediaProbeInfo {
  duration: number;
  hasAudio: boolean;
  hasVideo: boolean;
  width: number;
  height: number;
}

export async function probeMedia(filePath: string): Promise<MediaProbeInfo> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration:stream=codec_type,width,height',
    '-of',
    'json',
    filePath,
  ]);

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
  };

  const duration = Number(parsed.format?.duration ?? 0);
  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  return {
    duration: Number.isFinite(duration) ? duration : 0,
    hasAudio: Boolean(audioStream),
    hasVideo: Boolean(videoStream),
    width: videoStream?.width ?? 0,
    height: videoStream?.height ?? 0,
  };
}

export async function extractAudioFromVideo(
  videoPath: string,
  outMp3Path: string
): Promise<boolean> {
  const info = await probeMedia(videoPath);
  if (!info.hasAudio) {
    return false;
  }

  await execFileAsync('ffmpeg', [
    '-y',
    '-i',
    videoPath,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-b:a',
    '96k',
    outMp3Path,
  ]);
  return true;
}

function buildAtempoChain(speedFactor: number): string {
  const filters: string[] = [];
  let remaining = speedFactor;
  while (remaining > 2.0) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  while (remaining < 0.5) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  filters.push(`atempo=${remaining.toFixed(4)}`);
  return filters.join(',');
}

export async function enforceExact10SecAudio(
  inputWavPath: string,
  outputWavPath: string
): Promise<number> {
  const info = await probeMedia(inputWavPath);
  const filters: string[] = [];

  if (info.duration > 10.05) {
    const speed = Math.min(1.65, info.duration / 9.8);
    filters.push(buildAtempoChain(speed));
  }

  filters.push('apad=whole_dur=10');

  await execFileAsync('ffmpeg', [
    '-y',
    '-i',
    inputWavPath,
    '-af',
    filters.join(','),
    '-t',
    '10',
    '-ar',
    '24000',
    '-ac',
    '1',
    '-c:a',
    'pcm_s16le',
    outputWavPath,
  ]);

  const finalInfo = await probeMedia(outputWavPath);
  return Number(finalInfo.duration.toFixed(2));
}

export async function fitAudioToMaxDuration(
  inputWavPath: string,
  outputWavPath: string,
  maxSeconds: number,
  opts: { padToExact?: boolean; sampleRate?: number; channels?: number } = {}
): Promise<number> {
  const info = await probeMedia(inputWavPath);
  const filters: string[] = [];
  const safeMax = Math.max(1, maxSeconds);

  if (info.duration > safeMax - 0.1) {
    const speed = Math.min(1.65, info.duration / Math.max(0.8, safeMax - 0.2));
    filters.push(buildAtempoChain(speed));
  } else if (opts.padToExact && info.duration < safeMax - 0.6) {
    filters.push('adelay=150|150');
  }

  if (opts.padToExact) {
    filters.push(`apad=whole_dur=${safeMax.toFixed(3)}`);
  }

  const args = ['-y', '-i', inputWavPath];
  if (filters.length > 0) {
    args.push('-af', filters.join(','));
  }
  args.push(
    '-t',
    safeMax.toFixed(3),
    '-ar',
    String(opts.sampleRate ?? 16000),
    '-ac',
    String(opts.channels ?? 1),
    '-c:a',
    'pcm_s16le',
    outputWavPath
  );

  await execFileAsync('ffmpeg', args);
  const finalInfo = await probeMedia(outputWavPath);
  return Number(finalInfo.duration.toFixed(2));
}

export interface VideoNormalizeOptions {
  aspectRatio: '16:9' | '9:16' | '1:1';
  resolution: '720p' | '1080p';
  audioTrackPath?: string;
}

function getTargetDimensions(
  aspectRatio: '16:9' | '9:16' | '1:1',
  resolution: '720p' | '1080p'
): { width: number; height: number } {
  const is1080 = resolution === '1080p';
  if (aspectRatio === '9:16') {
    return is1080 ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
  }
  if (aspectRatio === '1:1') {
    return is1080 ? { width: 1080, height: 1080 } : { width: 720, height: 720 };
  }
  return is1080 ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
}

export async function enforceExact10SecVideo(
  inputVideoPath: string,
  outputMp4Path: string,
  opts: VideoNormalizeOptions
): Promise<number> {
  const info = await probeMedia(inputVideoPath);
  if (!info.hasVideo) {
    throw new Error('The video file does not contain a valid video stream.');
  }

  const { width, height } = getTargetDimensions(opts.aspectRatio, opts.resolution);
  const videoFilters: string[] = [
    `scale=${width}:${height}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}`,
    'setsar=1',
    'fps=24',
  ];

  if (info.duration > 0 && info.duration < 9.95) {
    const padSec = Math.max(0.1, 10.1 - info.duration);
    videoFilters.push(`tpad=stop_mode=clone:stop_duration=${padSec.toFixed(2)}`);
  }

  const args: string[] = ['-y', '-i', inputVideoPath];

  if (opts.audioTrackPath) {
    args.push('-i', opts.audioTrackPath);
  } else if (!info.hasAudio) {
    args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
  }

  args.push('-vf', videoFilters.join(','));

  if (opts.audioTrackPath) {
    args.push('-map', '0:v:0', '-map', '1:a:0');
    args.push('-af', 'apad=whole_dur=10');
  } else if (info.hasAudio) {
    args.push('-map', '0:v:0', '-map', '0:a:0');
    args.push('-af', 'apad=whole_dur=10');
  } else {
    args.push('-map', '0:v:0', '-map', '1:a:0');
  }

  args.push(
    '-t',
    '10',
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    outputMp4Path
  );

  await execFileAsync('ffmpeg', args, { maxBuffer: 20 * 1024 * 1024 });

  const finalInfo = await probeMedia(outputMp4Path);
  return Number(finalInfo.duration.toFixed(2));
}

/**
 * Normalizes a ZeroGPU MP4 (or imported video) to fast-start H.264/AAC MP4
 * while strictly preserving its genuine duration (never padding or faking 10s).
 */
export async function normalizeRealDurationVideo(
  inputVideoPath: string,
  outputMp4Path: string,
  opts: {
    aspectRatio?: '16:9' | '9:16' | '1:1';
    resolution?: '720p' | '1080p';
    audioTrackPath?: string;
    preserveOriginalDimensions?: boolean;
  } = {}
): Promise<number> {
  const info = await probeMedia(inputVideoPath);
  if (!info.hasVideo) {
    throw new Error('The video file does not contain a valid video stream.');
  }

  const args: string[] = ['-y', '-i', inputVideoPath];

  if (opts.audioTrackPath) {
    args.push('-i', opts.audioTrackPath);
  }

  if (!opts.preserveOriginalDimensions && opts.aspectRatio && opts.resolution) {
    const { width, height } = getTargetDimensions(opts.aspectRatio, opts.resolution);
    args.push(
      '-vf',
      `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`
    );
  } else {
    args.push('-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1');
  }

  if (opts.audioTrackPath) {
    args.push('-map', '0:v:0', '-map', '1:a:0');
    if (info.duration > 0) {
      args.push('-af', `apad=whole_dur=${info.duration.toFixed(3)}`);
      args.push('-t', info.duration.toFixed(3));
    } else {
      args.push('-shortest');
    }
  } else if (info.hasAudio) {
    args.push('-map', '0:v:0', '-map', '0:a:0');
  } else {
    args.push('-map', '0:v:0');
  }

  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p'
  );

  if (opts.audioTrackPath || info.hasAudio) {
    args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-ac', '2');
  }

  args.push('-movflags', '+faststart', outputMp4Path);

  await execFileAsync('ffmpeg', args, { maxBuffer: 25 * 1024 * 1024 });

  const finalInfo = await probeMedia(outputMp4Path);
  return Number(finalInfo.duration.toFixed(2));
}

export async function muxAudioIntoVideo(
  inputVideoPath: string,
  audioTrackPath: string,
  outputMp4Path: string
): Promise<number> {
  const info = await probeMedia(inputVideoPath);
  if (!info.hasVideo) {
    throw new Error('The video file does not contain a valid video stream.');
  }

  const dur = info.duration > 0 ? info.duration : 4;
  const args = [
    '-y',
    '-i',
    inputVideoPath,
    '-i',
    audioTrackPath,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-af',
    `apad=whole_dur=${dur.toFixed(3)}`,
    '-t',
    dur.toFixed(3),
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    outputMp4Path,
  ];

  try {
    await execFileAsync('ffmpeg', args, { maxBuffer: 25 * 1024 * 1024 });
  } catch {
    await normalizeRealDurationVideo(inputVideoPath, outputMp4Path, {
      audioTrackPath,
      preserveOriginalDimensions: true,
    });
  }

  const finalInfo = await probeMedia(outputMp4Path);
  return Number(finalInfo.duration.toFixed(2));
}

export async function renderMotionReelFromImage(
  imagePath: string,
  audioPath: string,
  outputMp4Path: string,
  opts: {
    aspectRatio: '16:9' | '9:16' | '1:1';
    resolution: '720p' | '1080p';
    durationSec: number;
  }
): Promise<number> {
  const { width, height } = getTargetDimensions(opts.aspectRatio, opts.resolution);
  const fps = 24;
  const dur = Math.max(3, Math.min(10, opts.durationSec));
  const totalFrames = Math.round(dur * fps);
  // Pre-scale generously so smooth Ken Burns zoom + diagonal pan moves visibly with zero jitter
  const preW = Math.round(width * 1.45);
  const preH = Math.round(height * 1.45);
  const zoomStep = (0.28 / Math.max(1, totalFrames)).toFixed(5);
  const vf = [
    `scale=${preW}:${preH}:force_original_aspect_ratio=increase`,
    `crop=${preW}:${preH}`,
    `zoompan=z='min(1.0+${zoomStep}*on,1.28)':x='(iw-iw/zoom)*((on/${totalFrames})*0.65+0.15)':y='(ih-ih/zoom)*(0.5-0.25*(on/${totalFrames}))':d=${totalFrames}:s=${width}x${height}:fps=${fps}`,
    'setsar=1',
    'format=yuv420p',
  ].join(',');

  const args = [
    '-y',
    '-loop',
    '1',
    '-i',
    imagePath,
    '-i',
    audioPath,
    '-vf',
    vf,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-af',
    `apad=whole_dur=${dur.toFixed(3)}`,
    '-t',
    dur.toFixed(3),
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    outputMp4Path,
  ];

  await execFileAsync('ffmpeg', args, { maxBuffer: 25 * 1024 * 1024 });
  const finalInfo = await probeMedia(outputMp4Path);
  return Number(finalInfo.duration.toFixed(2));
}

export async function convertImageToPng(
  inputImagePath: string,
  outputPngPath: string
): Promise<void> {
  await execFileAsync('ffmpeg', ['-y', '-i', inputImagePath, outputPngPath], {
    maxBuffer: 15 * 1024 * 1024,
  });
}
