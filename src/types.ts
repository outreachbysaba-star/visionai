export type FeatureId =
  | 'text-to-video'
  | 'image-to-video'
  | 'talking-avatar'
  | 'voice-generator'
  | 'video-translator'
  | 'story-to-video'
  | 'urdu-studio'
  | 'text-to-image';

export type AppView = 'home' | 'studio' | 'creations';

export type AspectRatio = '16:9' | '9:16' | '1:1';
export type VideoResolution = '720p' | '1080p';
export type VoiceGender = 'female' | 'male';

export interface HfUserProfile {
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

export interface HfAuthStatus {
  oauthConfigured: boolean;
  connected: boolean;
  user?: HfUserProfile;
  quota?: HfZeroGpuQuota;
}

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

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
  originalText?: string;
}

export type LanguageCode =
  | 'en'
  | 'ur'
  | 'ar'
  | 'hi'
  | 'pa'
  | 'fa'
  | 'tr'
  | 'es'
  | 'fr'
  | 'de'
  | 'it'
  | 'pt'
  | 'ru'
  | 'zh'
  | 'ja'
  | 'ko';

export interface SupportedLanguage {
  code: LanguageCode;
  label: string;
  rtl?: boolean;
}

export const SUPPORTED_LANGUAGES: SupportedLanguage[] = [
  { code: 'en', label: 'English' },
  { code: 'ur', label: 'Urdu', rtl: true },
  { code: 'ar', label: 'Arabic', rtl: true },
  { code: 'hi', label: 'Hindi' },
  { code: 'pa', label: 'Punjabi' },
  { code: 'fa', label: 'Persian (Farsi)', rtl: true },
  { code: 'tr', label: 'Turkish' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ru', label: 'Russian' },
  { code: 'zh', label: 'Chinese (Mandarin)' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
];

export function isRtlLanguage(code?: string): boolean {
  return code === 'ur' || code === 'ar' || code === 'fa';
}

export const VIDEO_STYLE_VERSIONS: Array<{ id: string; label: string }> = [
  { id: 'cinematic', label: 'Cinematic Film' },
  { id: 'realistic', label: 'Photorealistic' },
  { id: 'anime', label: 'Anime' },
  { id: '3d render', label: '3D Render' },
  { id: 'pixar 3d', label: '3D Animation' },
  { id: 'cartoon', label: 'Illustrated Cartoon' },
  { id: 'watercolor', label: 'Watercolor Art' },
  { id: 'oil painting', label: 'Oil Painting' },
  { id: 'cyberpunk', label: 'Cyberpunk Neon' },
  { id: 'vintage film', label: 'Vintage 35mm Film' },
  { id: 'documentary', label: 'Documentary' },
  { id: 'fantasy', label: 'Epic Fantasy' },
];

export const CAMERA_MOTION_PRESETS: string[] = [
  'Slow Dolly In',
  'Smooth Orbital Pan',
  'Aerial Drone Sweep',
  'Tracking Follow Shot',
  'Handheld Cinema',
  'Crane Rise Reveal',
  'Whip Pan Transition',
  'Slow Pull Back',
  'Dutch Angle Drift',
  'Static Locked Frame',
];

export const VOICE_STYLE_VERSIONS: string[] = [
  'Cinematic Narrator',
  'News Anchor',
  'Warm Storyteller',
  'Energetic Presenter',
  'Calm Documentary',
  'Luxury Commercial',
  'Poetic & Soft',
  'Dramatic Trailer',
  'Friendly Podcast',
  'Motivational Speaker',
];

export interface CreationRecord {
  id: string;
  userId?: string;
  type: FeatureId;
  title: string;
  prompt: string;
  language: string;
  style?: string;
  aspectRatio?: AspectRatio;
  resolution?: VideoResolution;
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

export interface DailyQuotaStatus {
  limit: number;
  used: number;
  remaining: number;
  resetDate: string;
}

export interface FeatureDefinition {
  id: FeatureId;
  index: string;
  title: string;
  urduTitle: string;
  summary: string;
  outputLabel: string;
  engineBadge: string;
  spaceCategory?: 'text-to-video' | 'image-to-video' | 'text-to-image' | 'talking-avatar';
}

export const STUDIO_FEATURES: FeatureDefinition[] = [
  {
    id: 'text-to-video',
    index: '01',
    title: 'Text to Video',
    urduTitle: 'تحریر سے ویڈیو',
    summary:
      'Generate 10-second HD MP4 videos with AI voiceover narration in 16 languages. Up to 4 free videos per day.',
    outputLabel: '10s HD MP4',
    engineBadge: '10s Video + AI Voice',
    spaceCategory: 'text-to-video',
  },
  {
    id: 'image-to-video',
    index: '02',
    title: 'Image to Video',
    urduTitle: 'تصویر سے ویڈیو',
    summary:
      'Upload a still portrait or scene and animate it into a 10-second HD MP4 video with optional voiceover narration.',
    outputLabel: '10s HD MP4',
    engineBadge: '10s Motion + AI Voice',
    spaceCategory: 'image-to-video',
  },
  {
    id: 'talking-avatar',
    index: '03',
    title: 'AI Talking Avatar',
    urduTitle: 'بولتا ہوا اوتار',
    summary:
      'Combine natural English or Urdu speech synthesis with a presenter portrait for a 10-second speaking MP4 video.',
    outputLabel: '10s Avatar MP4',
    engineBadge: '10s Speech + Avatar',
    spaceCategory: 'talking-avatar',
  },
  {
    id: 'voice-generator',
    index: '04',
    title: 'AI Voice Generator',
    urduTitle: 'AI آواز جنریٹر',
    summary:
      'Create natural male or female speech in 16 languages with tone control, locked cleanly to 10.00 seconds on Gemini Free Tier.',
    outputLabel: '10s Studio WAV',
    engineBadge: 'Gemini Free Tier TTS',
  },
  {
    id: 'video-translator',
    index: '05',
    title: 'Video Translator',
    urduTitle: 'ویڈیو مترجم',
    summary:
      'Upload a video to transcribe speech, translate across 16 languages, dub voice, and export timed SRT subtitles locked to 10.00 seconds.',
    outputLabel: '10s Dubbed MP4 + SRT',
    engineBadge: 'Gemini Free Tier Dubbing',
  },
  {
    id: 'story-to-video',
    index: '06',
    title: 'Story to Video',
    urduTitle: 'کہانی سے ویڈیو',
    summary:
      'Expand a short story into a scripted 10-second HD MP4 video with synchronized narration & timed subtitles.',
    outputLabel: '10s Story MP4',
    engineBadge: '10s Story + Narration',
    spaceCategory: 'text-to-video',
  },
  {
    id: 'urdu-studio',
    index: '07',
    title: 'Urdu & Roman Urdu',
    urduTitle: 'اردو اسٹوڈیو (RTL)',
    summary:
      'Write prompts directly in right-to-left Urdu script or Roman Urdu for exact 10-second HD videos, stories, and voiceovers.',
    outputLabel: '10s RTL Studio',
    engineBadge: '10s Urdu Video + TTS',
    spaceCategory: 'text-to-video',
  },
  {
    id: 'text-to-image',
    index: '08',
    title: 'Text to Image',
    urduTitle: 'تحریر سے تصویر',
    summary:
      'Generate crisp high-resolution AI artwork using FLUX.1-schnell and Z-Image-Turbo on Hugging Face ZeroGPU from English or Urdu prompts.',
    outputLabel: 'HD PNG Image',
    engineBadge: 'ZeroGPU · FLUX.1-schnell',
    spaceCategory: 'text-to-image',
  },
];

export const HERO_IMAGE_PATH = '/src/assets/images/hero_studio_canvas_1796913376282.jpg';
export const AVATAR_PRESET_PATH = '/src/assets/images/avatar_studio_preset_1796913376411.jpg';
export const CINEMATIC_SAMPLE_PATH = '/src/assets/images/style_cinematic_scene_1796913377312.jpg';
export const ANIME_SAMPLE_PATH = '/src/assets/images/style_anime_scene_1796913377179.jpg';

export function containsUrduScript(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}
