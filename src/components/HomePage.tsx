import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Globe2,
  Image as ImageIcon,
  Languages,
  Maximize2,
  Mic,
  Play,
  Sparkles,
  UserCheck,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ANIME_SAMPLE_PATH,
  AVATAR_PRESET_PATH,
  CINEMATIC_SAMPLE_PATH,
  HERO_IMAGE_PATH,
  STUDIO_FEATURES,
  SUPPORTED_LANGUAGES,
  VIDEO_STYLE_VERSIONS,
  containsUrduScript,
  type AppView,
  type AspectRatio,
  type CreationRecord,
  type FeatureId,
} from '../types.ts';
import {
  resolveAbsoluteUrl,
  triggerVerifiedDownload,
} from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { MediaPreviewPlayer } from './MediaPreviewPlayer.tsx';
import { PlayableImage, PlayableOpenLink, PlayableVideo } from './PlayableMedia.tsx';

interface HomePageProps {
  onLaunchFeature: (
    feature: FeatureId,
    starterPrompt?: string,
    starterStyle?: string,
    opts?: { aspectRatio?: AspectRatio; duration?: number }
  ) => void;
  onNavigate: (view: AppView) => void;
  creations: CreationRecord[];
  loadingCreations: boolean;
  onCreationSaved?: (creation: CreationRecord) => void;
}

const FEATURE_ICONS: Record<FeatureId, typeof Video> = {
  'text-to-video': Video,
  'image-to-video': ImageIcon,
  'talking-avatar': UserCheck,
  'voice-generator': Mic,
  'video-translator': Languages,
  'story-to-video': BookOpen,
  'urdu-studio': Globe2,
  'text-to-image': Sparkles,
};

type ComposerMode = {
  id: FeatureId;
  label: string;
  placeholder: string;
  supportsRatio: boolean;
  supportsStyle: boolean;
  supportsDuration: boolean;
  fixedDurationNote?: string;
};

const COMPOSER_MODES: ComposerMode[] = [
  {
    id: 'text-to-video',
    label: 'Text to Video',
    placeholder: 'Describe your scene, lighting, and camera movement…',
    supportsRatio: true,
    supportsStyle: true,
    supportsDuration: false,
    fixedDurationNote: '10.00s MP4 + Voice',
  },
  {
    id: 'text-to-image',
    label: 'Image',
    placeholder: 'Describe the artwork, portrait, or product shot you want…',
    supportsRatio: true,
    supportsStyle: true,
    supportsDuration: false,
  },
  {
    id: 'voice-generator',
    label: 'Voice 10s',
    placeholder: 'Write a script for a crisp 10-second English or Urdu voiceover…',
    supportsRatio: false,
    supportsStyle: false,
    supportsDuration: false,
    fixedDurationNote: '10.00s WAV',
  },
  {
    id: 'story-to-video',
    label: 'Story',
    placeholder: 'Write a short story moment to turn into a 10s narrated video…',
    supportsRatio: true,
    supportsStyle: true,
    supportsDuration: false,
    fixedDurationNote: '10.00s Story MP4',
  },
  {
    id: 'urdu-studio',
    label: 'Urdu Studio',
    placeholder: 'Write your idea in Urdu script, Roman Urdu, or English…',
    supportsRatio: true,
    supportsStyle: true,
    supportsDuration: false,
    fixedDurationNote: '10.00s RTL MP4',
  },
  {
    id: 'talking-avatar',
    label: 'Avatar',
    placeholder: 'Write the line your presenter avatar should speak…',
    supportsRatio: false,
    supportsStyle: false,
    supportsDuration: false,
    fixedDurationNote: '10.00s Avatar MP4',
  },
];

interface ShowcaseVideoItem {
  id: string;
  index: string;
  title: string;
  shortLabel: string;
  subtitle: string;
  meta: string;
  badgeText: string;
  description: string;
  videoUrl: string;
  posterUrl: string;
  downloadName: string;
  feature: FeatureId;
  style?: string;
  ratio: AspectRatio;
  duration?: number;
  prompt: string;
  hasAudio?: boolean;
}

const SHOWCASE_VIDEOS: ShowcaseVideoItem[] = [
  {
    id: 'courtyard-rain',
    index: '01',
    title: 'Rainfall in the Ancient Courtyard',
    shortLabel: 'Courtyard Rain',
    subtitle: 'Real AI Video · LTX-Video 13B',
    meta: 'LTX-Video 13B + Voice · 4.0s · 720p HD',
    badgeText: 'Real ZeroGPU + Voice',
    description:
      'Generated directly with VISIONAI Text-to-Video on Hugging Face ZeroGPU and paired with studio narration — warm twilight lanterns, wet sandstone reflections, and clear voice audio.',
    videoUrl: '/showcase/courtyard-rain.mp4',
    posterUrl: '/showcase/courtyard-poster.jpg',
    downloadName: 'visionai-courtyard-rain.mp4',
    feature: 'text-to-video',
    style: 'cinematic',
    ratio: '16:9',
    duration: 4,
    prompt:
      'A lone traveler holding an umbrella walks through a rain-slicked sandstone archway lit by warm golden lanterns at twilight, slow cinematic dolly forward, rich moody lighting.',
    hasAudio: true,
  },
  {
    id: 'urdu-voice-showcase',
    index: '02',
    title: 'Urdu Studio Voiceover Stage',
    shortLabel: 'Urdu Voice 10s',
    subtitle: '10-Second Natural Urdu Narration',
    meta: 'Gemini Urdu Voice · 10.0s · MP4',
    badgeText: 'Real 10s Urdu Audio',
    description:
      'Actual 10.00-second warm Urdu studio narration synthesized on Gemini Free Tier, paired with a cinema stage reel so you can preview audio clarity live.',
    videoUrl: '/showcase/urdu-voice-showcase.mp4',
    posterUrl: '/showcase/urdu-voice-poster.jpg',
    downloadName: 'visionai-urdu-voice-10s.mp4',
    feature: 'voice-generator',
    ratio: '16:9',
    prompt:
      'Welcome to VISIONAI Studio. Create stunning AI videos and crisp ten-second English or Urdu voiceovers completely free.',
    hasAudio: true,
  },
  {
    id: 'anime-story-showcase',
    index: '03',
    title: 'Twilight Sky Observatory',
    shortLabel: 'Sky Observatory',
    subtitle: 'Cinematic Storytelling Voiceover',
    meta: 'Gemini Story Voice · 10.0s · MP4',
    badgeText: 'Real 10s Narration',
    description:
      'Actual 10.00-second English cinematic narration paired with a drifting anime observatory scene preview to showcase mood and pacing.',
    videoUrl: '/showcase/anime-story-showcase.mp4',
    posterUrl: '/showcase/anime-story-poster.jpg',
    downloadName: 'visionai-story-narration-10s.mp4',
    feature: 'story-to-video',
    style: 'anime',
    ratio: '16:9',
    duration: 5,
    prompt:
      'High above the glowing sunset clouds, a drifting sky observatory opens its glass dome as warm golden starlight fills the twilight horizon.',
    hasAudio: true,
  },
];

const ASPECT_OPTIONS: AspectRatio[] = ['16:9', '9:16', '1:1'];
const STYLE_OPTIONS = VIDEO_STYLE_VERSIONS;
const DURATION_OPTIONS = [3, 5, 8];

function formatDurationBadge(record: CreationRecord): string {
  if (record.mediaKind === 'image') return 'HD PNG';
  if (!record.duration || !Number.isFinite(record.duration)) {
    return record.mediaKind === 'audio' ? 'WAV' : 'MP4';
  }
  return `${record.duration.toFixed(record.mediaKind === 'audio' ? 2 : 1)}s`;
}

function getFeatureTitle(id: FeatureId): string {
  return STUDIO_FEATURES.find((f) => f.id === id)?.title ?? id;
}

export function HomePage({
  onLaunchFeature,
  onNavigate,
  creations,
  loadingCreations,
  onCreationSaved,
}: HomePageProps) {
  const { getFreshToken } = useAuth();
  const heroVideoRef = useRef<HTMLVideoElement | null>(null);
  const t2vCardVideoRef = useRef<HTMLVideoElement | null>(null);

  const [heroClipIndex, setHeroClipIndex] = useState(0);
  const [heroMuted, setHeroMuted] = useState(true);
  const [composerMode, setComposerMode] = useState<FeatureId>('text-to-video');
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [style, setStyle] = useState('cinematic');
  const [duration, setDuration] = useState(5);

  const [previewCreation, setPreviewCreation] = useState<CreationRecord | null>(null);
  const [playingShowcaseId, setPlayingShowcaseId] = useState<string | null>(null);
  const [expandedShowcase, setExpandedShowcase] = useState<ShowcaseVideoItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const activeHeroClip = SHOWCASE_VIDEOS[heroClipIndex];
  const activeMode =
    COMPOSER_MODES.find((m) => m.id === composerMode) ?? COMPOSER_MODES[0];
  const isPromptRtl = composerMode === 'urdu-studio' || containsUrduScript(prompt);
  const recentCreations = creations.slice(0, 4);

  useEffect(() => {
    if (!previewCreation && !expandedShowcase) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewCreation(null);
        setExpandedShowcase(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewCreation, expandedShowcase]);

  useEffect(() => {
    const el = heroVideoRef.current;
    if (!el) return;
    el.muted = heroMuted;
    const p = el.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        // Browsers may block unmuted autoplay; keep muted fallback gracefully
        if (!heroMuted) {
          el.muted = true;
          setHeroMuted(true);
          void el.play().catch(() => {});
        }
      });
    }
  }, [heroClipIndex, heroMuted]);

  const submitComposer = () => {
    const trimmed = prompt.trim();
    onLaunchFeature(
      composerMode,
      trimmed || undefined,
      activeMode.supportsStyle ? style : undefined,
      {
        aspectRatio: activeMode.supportsRatio ? aspectRatio : undefined,
        duration: activeMode.supportsDuration ? duration : undefined,
      }
    );
  };

  const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      submitComposer();
    }
  };

  const handleCopyUrl = async (id: string, relativeUrl: string) => {
    try {
      await navigator.clipboard.writeText(resolveAbsoluteUrl(relativeUrl));
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2000);
    } catch {
      // Ignore clipboard failures in restricted frames
    }
  };

  const handleCreationDownload = async (item: CreationRecord) => {
    setDownloadingId(item.id);
    try {
      await triggerVerifiedDownload(item.mediaUrl, item.filename, getFreshToken);
    } catch {
      // Fall back to direct opening modal where Open File link is available
      setPreviewCreation(item);
    } finally {
      setDownloadingId(null);
    }
  };

  const toggleHeroSound = () => {
    const nextMuted = !heroMuted;
    setHeroMuted(nextMuted);
    if (heroVideoRef.current) {
      heroVideoRef.current.muted = nextMuted;
      if (!nextMuted) {
        void heroVideoRef.current.play().catch(() => {});
      }
    }
  };

  return (
    <div className="bg-[#05070E] text-slate-100 overflow-x-clip">
      {/* 1. FULL-BLEED LIVE CINEMA HERO STAGE */}
      <section className="relative min-h-[82vh] flex flex-col justify-between overflow-hidden border-b border-white/[0.08] bg-black">
        {/* Live Full-Bleed Background Video */}
        <video
          key={activeHeroClip.id}
          ref={heroVideoRef}
          src={activeHeroClip.videoUrl}
          poster={activeHeroClip.posterUrl}
          autoPlay
          muted={heroMuted}
          loop
          playsInline
          className="absolute inset-0 h-full w-full object-cover opacity-80 transition-opacity duration-700"
        />

        {/* Cinema Grade Scrims so text & controls read sharply while live footage glows */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_80%_75%_at_50%_38%,rgba(5,7,14,0.22)_0%,rgba(5,7,14,0.68)_65%,rgba(5,7,14,0.96)_100%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#05070E]/70 via-transparent to-[#05070E]"
        />

        {/* Top Bar Inside Hero: Playing Label + Direct Video Controls */}
        <div className="relative z-10 mx-auto w-full max-w-[1440px] px-4 pt-6 sm:px-6 lg:px-10 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 text-xs text-white/85 min-w-0">
            <span className="font-mono-tabular uppercase tracking-[0.12em] text-blue-300 shrink-0">
              Now Playing {activeHeroClip.index}
            </span>
            <span aria-hidden="true" className="text-white/35">
              ·
            </span>
            <span className="truncate font-medium text-white">
              {activeHeroClip.title}
            </span>
            <span aria-hidden="true" className="hidden sm:inline text-white/35">
              ·
            </span>
            <span className="hidden sm:inline font-mono-tabular text-white/70 shrink-0">
              {activeHeroClip.meta}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleHeroSound}
              title={heroMuted ? 'Unmute video audio' : 'Mute video audio'}
              aria-label={heroMuted ? 'Unmute hero video' : 'Mute hero video'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-black/45 backdrop-blur-md px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/15 transition-colors"
            >
              {heroMuted ? (
                <>
                  <VolumeX className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Enable Voice</span>
                </>
              ) : (
                <>
                  <Volume2 className="h-3.5 w-3.5 text-blue-300" />
                  <span className="hidden sm:inline">Voice On</span>
                </>
              )}
            </button>

            <a
              href={activeHeroClip.videoUrl}
              download={activeHeroClip.downloadName}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-black/45 backdrop-blur-md px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/15 transition-colors whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Save MP4</span>
            </a>

            <button
              type="button"
              onClick={() => setExpandedShowcase(activeHeroClip)}
              aria-label="Expand playing video"
              title="Fullscreen preview"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/20 bg-black/45 backdrop-blur-md text-white hover:bg-white/15 transition-colors"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Center Hero Headline + Floating Director Command Console */}
        <div className="relative z-10 mx-auto w-full max-w-[1140px] px-4 py-12 sm:px-6 lg:px-10 flex flex-col items-center text-center gap-7">
          <div className="space-y-4 max-w-3xl">
            <p className="font-mono-tabular text-[11px] uppercase tracking-[0.22em] text-blue-300/95">
              VISIONAI · Creative Film, Image &amp; Voice Studio
            </p>
            <h1
              className="font-display font-semibold tracking-[-0.03em] text-white leading-[1.03] drop-shadow-[0_4px_24px_rgba(0,0,0,0.6)]"
              style={{
                fontSize: 'clamp(2.4rem, 5.2vw, 4.5rem)',
                textWrap: 'balance',
              }}
            >
              Imagine it. Direct it. Download it.
            </h1>
            <p className="mx-auto max-w-xl text-sm sm:text-base text-slate-200/90 leading-relaxed drop-shadow">
              Create real HD MP4 videos, crisp AI images, and exact 10-second English or Urdu voiceovers — preview instantly and save directly to your device.
            </p>
          </div>

          {/* Floating Glass Director Command Console */}
          <div className="w-full max-w-[920px] rounded-2xl border border-white/18 bg-[#080D1B]/80 backdrop-blur-2xl shadow-[0_32px_90px_-20px_rgba(0,0,0,0.9)] overflow-hidden text-left">
            <div className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.08] px-3 py-2">
              {COMPOSER_MODES.map((mode) => {
                const Icon = FEATURE_ICONS[mode.id];
                const active = composerMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setComposerMode(mode.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs sm:text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-white/14 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16)]'
                        : 'text-slate-300/80 hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    <Icon className={`h-3.5 w-3.5 ${active ? 'text-blue-300' : 'text-slate-400'}`} />
                    <span>{mode.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="px-4 pt-3.5 pb-2 sm:px-5">
              <label htmlFor="hero-director-prompt" className="sr-only">
                Prompt for {activeMode.label}
              </label>
              <textarea
                id="hero-director-prompt"
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={handleTextareaKeyDown}
                dir={isPromptRtl ? 'rtl' : 'ltr'}
                placeholder={activeMode.placeholder}
                className={`w-full resize-none bg-transparent text-sm sm:text-base text-white placeholder:text-slate-400 focus:outline-none leading-relaxed ${
                  isPromptRtl ? 'font-urdu text-base sm:text-lg' : ''
                }`}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] bg-black/30 px-3.5 py-2.5 sm:px-5">
              <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
                {activeMode.supportsRatio && (
                  <div
                    role="group"
                    aria-label="Aspect ratio"
                    className="flex items-center rounded-lg border border-white/12 bg-white/[0.04] p-0.5"
                  >
                    {ASPECT_OPTIONS.map((ratio) => (
                      <button
                        key={ratio}
                        type="button"
                        onClick={() => setAspectRatio(ratio)}
                        className={`rounded-md px-2 py-1 font-mono-tabular text-[11px] font-medium transition-colors ${
                          aspectRatio === ratio
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {ratio}
                      </button>
                    ))}
                  </div>
                )}

                {activeMode.supportsStyle && (
                  <select
                    aria-label="Visual style"
                    value={style}
                    onChange={(e) => setStyle(e.target.value)}
                    className="rounded-lg border border-white/12 bg-[#0E1528] px-2.5 py-1.5 text-xs font-medium text-slate-200 focus:outline-none focus:border-blue-400 cursor-pointer"
                  >
                    {STYLE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id} className="bg-[#0E1528]">
                        {opt.label}
                      </option>
                    ))}
                  </select>
                )}

                {activeMode.supportsDuration && (
                  <div
                    role="group"
                    aria-label="Video duration"
                    className="flex items-center rounded-lg border border-white/12 bg-white/[0.04] p-0.5"
                  >
                    {DURATION_OPTIONS.map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setDuration(sec)}
                        className={`rounded-md px-2 py-1 font-mono-tabular text-[11px] font-medium transition-colors ${
                          duration === sec
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                )}

                {activeMode.fixedDurationNote && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-blue-200 font-mono-tabular">
                    <Clock className="h-3.5 w-3.5 text-blue-300" />
                    {activeMode.fixedDurationNote}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <span className="hidden sm:inline-flex items-center gap-1 font-mono-tabular text-[11px] text-slate-400">
                  <kbd className="rounded border border-white/15 bg-white/[0.06] px-1.5 py-0.5 text-[10px]">
                    Ctrl
                  </kbd>
                  +
                  <kbd className="rounded border border-white/15 bg-white/[0.06] px-1.5 py-0.5 text-[10px]">
                    ↵
                  </kbd>
                </span>
                <button
                  type="button"
                  onClick={submitComposer}
                  className="vision-glow-btn inline-flex items-center gap-2 rounded-lg px-4 py-2 text-[13px] font-semibold text-white whitespace-nowrap shrink-0"
                >
                  Open in Studio
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Docked 3-Video Interactive Filmstrip Switcher */}
        <div className="relative z-10 border-t border-white/10 bg-[#05070E]/75 backdrop-blur-xl">
          <div className="mx-auto max-w-[1440px] px-4 py-3 sm:px-6 lg:px-10 grid grid-cols-1 sm:grid-cols-3 gap-3">
            {SHOWCASE_VIDEOS.map((clip, idx) => {
              const isSelected = idx === heroClipIndex;
              return (
                <button
                  key={clip.id}
                  type="button"
                  onClick={() => setHeroClipIndex(idx)}
                  className={`group flex items-center gap-3 rounded-xl border p-2 text-left transition-all ${
                    isSelected
                      ? 'border-blue-400/60 bg-white/[0.1]'
                      : 'border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.07] hover:border-white/20'
                  }`}
                >
                  <div className="relative h-12 w-20 shrink-0 rounded-lg overflow-hidden bg-black">
                    <img
                      src={clip.posterUrl}
                      alt={clip.shortLabel}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                    {isSelected && (
                      <div className="absolute inset-0 bg-blue-600/20 flex items-center justify-center">
                        <Play className="h-4 w-4 text-white fill-current drop-shadow" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-mono-tabular text-[10px] uppercase tracking-[0.08em] text-blue-300">
                      {clip.index} · {clip.hasAudio ? 'Audio + Video' : 'AI Video'}
                    </p>
                    <p className="truncate text-sm font-medium text-white">
                      {clip.shortLabel}
                    </p>
                    <p className="truncate font-mono-tabular text-[11px] text-slate-400">
                      {clip.meta}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Main Content Container */}
      <div className="mx-auto max-w-[1440px] space-y-20 px-4 py-16 sm:px-6 lg:px-10">
        {/* 2. UNIQUE EDITORIAL BENTO CREATIVE SUITE */}
        <section id="tools-grid" aria-labelledby="suite-heading">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
            <div>
              <p className="font-mono-tabular text-[11px] uppercase tracking-[0.18em] text-blue-400 mb-2">
                Creative Suite
              </p>
              <h2
                id="suite-heading"
                className="font-display text-2xl sm:text-4xl font-semibold tracking-[-0.025em] text-white"
              >
                Eight studios. One workspace.
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('creations')}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <FolderOpen className="h-4 w-4 text-blue-400" />
              Open Library ({creations.length})
            </button>
          </div>

          {/* Row 1: Asymmetric Cinema Bento (7 + 5) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 mb-5">
            {/* Flagship Text to Video Card with live hover video */}
            <button
              type="button"
              onClick={() => onLaunchFeature('text-to-video')}
              onMouseEnter={() => void t2vCardVideoRef.current?.play().catch(() => {})}
              onMouseLeave={() => {
                if (t2vCardVideoRef.current) {
                  t2vCardVideoRef.current.pause();
                }
              }}
              className="group lg:col-span-7 relative min-h-[320px] sm:min-h-[360px] rounded-2xl border border-white/[0.09] bg-[#0B101D] overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <video
                ref={t2vCardVideoRef}
                src="/showcase/courtyard-rain.mp4"
                poster="/showcase/courtyard-poster.jpg"
                muted
                loop
                playsInline
                preload="metadata"
                className="absolute inset-0 h-full w-full object-cover opacity-75 transition-transform duration-700 group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#05070E] via-[#05070E]/35 to-transparent" />
              <div className="relative h-full p-6 sm:p-8 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular text-[11px] uppercase tracking-[0.12em] text-blue-300">
                    01 · Video Engine
                  </span>
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 backdrop-blur-md border border-white/20 text-white group-hover:bg-blue-600 transition-colors">
                    <ArrowUpRight className="h-4 w-4" />
                  </span>
                </div>
                <div className="max-w-lg">
                  <h3 className="font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                    Text to Video
                  </h3>
                  <p className="mt-2 text-sm text-slate-200/85 leading-relaxed">
                    Generate 10-second HD MP4 videos with synchronized AI voiceover narration in 16 languages — up to 4 free videos daily per user.
                  </p>
                  <p className="mt-3 font-mono-tabular text-xs text-blue-300">
                    10.00s HD MP4 + Voice · 4 Videos / Day
                  </p>
                </div>
              </div>
            </button>

            {/* Tall Text to Image Card */}
            <button
              type="button"
              onClick={() => onLaunchFeature('text-to-image')}
              className="group lg:col-span-5 relative min-h-[320px] sm:min-h-[360px] rounded-2xl border border-white/[0.09] bg-[#0B101D] overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <img
                src={HERO_IMAGE_PATH}
                alt="VISIONAI Image Generation Stage"
                referrerPolicy="no-referrer"
                className="absolute inset-0 h-full w-full object-cover opacity-70 transition-transform duration-700 group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#05070E] via-[#05070E]/40 to-transparent" />
              <div className="relative h-full p-6 sm:p-8 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular text-[11px] uppercase tracking-[0.12em] text-blue-300">
                    08 · Image Studio
                  </span>
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 backdrop-blur-md border border-white/20 text-white group-hover:bg-blue-600 transition-colors">
                    <ArrowUpRight className="h-4 w-4" />
                  </span>
                </div>
                <div>
                  <h3 className="font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                    Text to Image
                  </h3>
                  <p className="mt-2 text-sm text-slate-200/85 leading-relaxed">
                    Render high-resolution artwork, portraits, and studio visuals with FLUX.1-schnell and Z-Image-Turbo.
                  </p>
                  <p className="mt-3 font-mono-tabular text-xs text-blue-300">
                    HD PNG · Instant Save &amp; Open File
                  </p>
                </div>
              </div>
            </button>
          </div>

          {/* Row 2: Sculptural Visual Trio */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mb-5">
            {[
              {
                id: 'image-to-video' as FeatureId,
                tag: '02 · Motion',
                title: 'Image to Video',
                desc: 'Animate any uploaded still photo into a 10-second HD video with voiceover.',
                meta: '10.00s MP4 + Voice',
                img: CINEMATIC_SAMPLE_PATH,
                pos: '',
              },
              {
                id: 'talking-avatar' as FeatureId,
                tag: '03 · Lip-Sync',
                title: 'AI Talking Avatar',
                desc: 'Pair English or Urdu speech with a portrait presenter for a 10-second talking clip.',
                meta: '10.00s Avatar MP4',
                img: AVATAR_PRESET_PATH,
                pos: 'object-top',
              },
              {
                id: 'story-to-video' as FeatureId,
                tag: '06 · Narrative',
                title: 'Story to Video',
                desc: 'Turn a short story into a scripted 10-second scene with synced voice narration.',
                meta: '10.00s Story MP4',
                img: ANIME_SAMPLE_PATH,
                pos: '',
              },
            ].map((card) => (
              <button
                key={card.id}
                type="button"
                onClick={() => onLaunchFeature(card.id)}
                className="group relative h-[280px] rounded-2xl border border-white/[0.08] bg-[#0B101D] overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <img
                  src={card.img}
                  alt={card.title}
                  referrerPolicy="no-referrer"
                  className={`absolute inset-0 h-full w-full object-cover opacity-70 transition-transform duration-700 group-hover:scale-105 ${card.pos}`}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#05070E] via-[#05070E]/45 to-transparent" />
                <div className="relative h-full p-5 sm:p-6 flex flex-col justify-between">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-tabular text-[11px] uppercase tracking-[0.1em] text-blue-300">
                      {card.tag}
                    </span>
                    <ArrowUpRight className="h-4 w-4 text-white/75 group-hover:text-white transition-colors" />
                  </div>
                  <div>
                    <h3 className="font-display text-xl font-semibold text-white tracking-tight">
                      {card.title}
                    </h3>
                    <p className="mt-1.5 text-xs text-slate-200/85 leading-relaxed">
                      {card.desc}
                    </p>
                    <p className="mt-2 font-mono-tabular text-[11px] text-blue-300">
                      {card.meta}
                    </p>
                  </div>
                </div>
              </button>
            ))}
          </div>

          {/* Row 3: Precision Audio & Translation Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[
              {
                id: 'voice-generator' as FeatureId,
                icon: Mic,
                title: 'AI Voice Generator',
                desc: 'Natural male and female English or Urdu studio speech locked to exact 10.00s WAV.',
                meta: '10.00s WAV · Gemini Free Tier',
              },
              {
                id: 'urdu-studio' as FeatureId,
                icon: Globe2,
                title: 'Urdu & Roman Urdu Studio',
                desc: 'Dedicated right-to-left workspace for Urdu script and Roman Urdu videos, stories, and voices.',
                meta: 'RTL Video & Voice Studio',
              },
              {
                id: 'video-translator' as FeatureId,
                icon: Languages,
                title: 'Video Translator & Dub',
                desc: 'Upload a clip to transcribe, translate, dub speech, and export timed SRT subtitles.',
                meta: '10.00s Dubbed MP4 + SRT',
              },
            ].map((tool) => {
              const Icon = tool.icon;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => onLaunchFeature(tool.id)}
                  className="group flex flex-col justify-between gap-5 rounded-2xl border border-white/[0.08] bg-[#0B101D] p-6 text-left hover:border-blue-500/40 hover:bg-[#0F1629] transition-all"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/12 border border-blue-400/20 text-blue-300">
                        <Icon className="h-5 w-5" />
                      </span>
                      <ArrowRight className="h-4 w-4 text-slate-500 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
                    </div>
                    <div>
                      <h3 className="font-display text-lg font-semibold text-white">
                        {tool.title}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-400">
                        {tool.desc}
                      </p>
                    </div>
                  </div>
                  <p className="font-mono-tabular text-[11px] text-blue-300 border-t border-white/[0.06] pt-3">
                    {tool.meta}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Interactive Languages & Visual Style Versions Strip */}
          <div className="mt-8 grid grid-cols-1 lg:grid-cols-2 gap-6 border-t border-white/[0.07] pt-7">
            <div className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <p className="font-mono-tabular text-[11px] uppercase tracking-[0.16em] text-blue-400">
                  16 Global Languages
                </p>
                <span className="text-[11px] text-slate-500">Voice · Translator · Avatar · Story</span>
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-2 text-xs text-slate-300">
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => onLaunchFeature('voice-generator')}
                    className="hover:text-blue-300 underline decoration-white/15 hover:decoration-blue-400 underline-offset-4 transition-colors"
                  >
                    {lang.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <p className="font-mono-tabular text-[11px] uppercase tracking-[0.16em] text-blue-400">
                  12 Visual Versions
                </p>
                <span className="text-[11px] text-slate-500">Click to launch in Video Studio</span>
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-2 text-xs text-slate-300">
                {VIDEO_STYLE_VERSIONS.map((ver) => (
                  <button
                    key={ver.id}
                    type="button"
                    onClick={() => onLaunchFeature('text-to-video', undefined, ver.id)}
                    className="hover:text-blue-300 underline decoration-white/15 hover:decoration-blue-400 underline-offset-4 transition-colors"
                  >
                    {ver.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 3. LIVE RECENT CREATIONS WITH DIRECT DOWNLOAD / OPEN / PREVIEW */}
        <section aria-labelledby="recent-creations-heading">
          <div className="flex items-end justify-between gap-4 mb-6">
            <div>
              <p className="font-mono-tabular text-[11px] uppercase tracking-[0.18em] text-blue-400 mb-1.5">
                Your Library
              </p>
              <h2
                id="recent-creations-heading"
                className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.02em] text-white"
              >
                Recent Creations{' '}
                <span className="font-mono-tabular text-lg font-normal text-slate-500">
                  ({creations.length})
                </span>
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('creations')}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              View all &amp; import
              <ArrowUpRight className="h-4 w-4" />
            </button>
          </div>

          {loadingCreations && creations.length === 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="rounded-2xl border border-white/[0.07] bg-[#0B101D] overflow-hidden"
                >
                  <div className="aspect-[16/10] bg-white/[0.04]" />
                  <div className="p-4 space-y-2">
                    <div className="h-3.5 w-3/4 rounded bg-white/[0.06]" />
                    <div className="h-3 w-1/2 rounded bg-white/[0.04]" />
                  </div>
                </div>
              ))}
            </div>
          ) : recentCreations.length === 0 ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-dashed border-white/15 bg-[#0A0F1D] px-6 py-6">
              <div>
                <p className="font-display text-base font-semibold text-white">
                  No saved files yet
                </p>
                <p className="text-sm text-slate-400 mt-0.5">
                  Every video, image, and 10-second voiceover you create or import appears here with instant Save, Open File, and Share controls.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onLaunchFeature('voice-generator')}
                  className="vision-glow-btn rounded-lg px-4 py-2 text-xs font-semibold text-white whitespace-nowrap"
                >
                  Try 10s Voice
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('creations')}
                  className="rounded-lg border border-white/15 bg-white/[0.04] px-4 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08] hover:text-white transition-colors whitespace-nowrap"
                >
                  Import Media
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {recentCreations.map((item) => (
                <article
                  key={item.id}
                  className="group rounded-2xl border border-white/[0.08] bg-[#0B101D] overflow-hidden hover:border-blue-500/40 transition-colors flex flex-col justify-between"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewCreation(item)}
                    className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    <div className="relative aspect-[16/10] w-full overflow-hidden bg-black">
                      {item.mediaKind === 'image' ? (
                        <PlayableImage
                          src={item.mediaUrl}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      ) : item.mediaKind === 'video' ? (
                        <>
                          <PlayableVideo
                            src={item.mediaUrl}
                            muted
                            playsInline
                            preload="metadata"
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                          <div className="absolute inset-0 flex items-center justify-center bg-black/25 group-hover:bg-black/10 transition-colors">
                            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 backdrop-blur-md border border-white/25 text-white">
                              <Play className="h-4 w-4 ml-0.5 fill-current" />
                            </span>
                          </div>
                        </>
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-gradient-to-br from-[#0F1B3D] to-[#171238]">
                          <Volume2 className="h-6 w-6 text-blue-300" />
                          <div className="flex items-end gap-1 h-5" aria-hidden="true">
                            {[36, 70, 48, 92, 62, 82, 40, 74, 54, 86, 44].map((h, i) => (
                              <span
                                key={i}
                                className="w-1 rounded-full bg-blue-400/80"
                                style={{ height: `${h}%` }}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="px-4 pt-3.5 pb-2">
                      <p className="truncate text-sm font-medium text-white">
                        {item.title}
                      </p>
                      <p className="mt-0.5 font-mono-tabular text-[11px] text-slate-400 truncate">
                        {getFeatureTitle(item.type)} · {formatDurationBadge(item)}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] px-4 py-2.5 text-[11px]">
                    <button
                      type="button"
                      disabled={downloadingId === item.id}
                      onClick={() => void handleCreationDownload(item)}
                      className="inline-flex items-center gap-1 font-medium text-blue-300 hover:text-white transition-colors disabled:opacity-60"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {downloadingId === item.id ? 'Saving…' : 'Download'}
                    </button>
                    <PlayableOpenLink
                      mediaUrl={item.mediaUrl}
                      download={item.filename}
                      className="inline-flex items-center gap-1 text-slate-400 hover:text-white transition-colors"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Open
                    </PlayableOpenLink>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* 4. CURATED SCREENING ROOM — MADE WITH VISIONAI */}
        <section
          id="sample-results"
          aria-labelledby="sample-results-heading"
          className="border-t border-white/[0.08] pt-14 pb-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-8">
            <div>
              <p className="font-mono-tabular text-[11px] uppercase tracking-[0.18em] text-blue-400 mb-2">
                Screening Room
              </p>
              <h2
                id="sample-results-heading"
                className="font-display text-2xl sm:text-4xl font-semibold tracking-[-0.025em] text-white"
              >
                Made with VISIONAI
              </h2>
              <p className="text-sm text-slate-400 mt-1.5">
                Watch real HD video and 10-second narration outputs — download MP4 directly, copy link, or remix any prompt.
              </p>
            </div>
            <span className="font-mono-tabular text-xs text-slate-500 whitespace-nowrap shrink-0">
              1280×720 · H.264 MP4
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {SHOWCASE_VIDEOS.map((clip) => {
              const isInlinePlaying = playingShowcaseId === clip.id;
              return (
                <article
                  key={clip.id}
                  className="group flex flex-col justify-between rounded-2xl border border-white/[0.09] bg-[#0B101D] overflow-hidden hover:border-blue-500/40 transition-colors"
                >
                  <div>
                    <div className="relative aspect-video w-full bg-black overflow-hidden">
                      {isInlinePlaying ? (
                        <video
                          src={clip.videoUrl}
                          poster={clip.posterUrl}
                          controls
                          autoPlay
                          playsInline
                          loop={!clip.hasAudio}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPlayingShowcaseId(clip.id)}
                          aria-label={`Play ${clip.title}`}
                          className="relative h-full w-full block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                        >
                          <img
                            src={clip.posterUrl}
                            alt={`${clip.title} preview frame`}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-[#05070E]/85 via-black/15 to-transparent" />
                          <div className="absolute inset-0 flex items-center justify-center">
                            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white/15 backdrop-blur-md border border-white/30 text-white shadow-2xl group-hover:scale-110 group-hover:bg-blue-600/90 transition-all">
                              <Play className="h-6 w-6 ml-0.5 fill-current" />
                            </span>
                          </div>
                          <span className="absolute bottom-3 left-3 font-mono-tabular text-[11px] text-white/95">
                            {clip.badgeText}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setPlayingShowcaseId(null);
                          setExpandedShowcase(clip);
                        }}
                        title="Fullscreen preview"
                        aria-label={`Expand ${clip.title}`}
                        className="absolute top-2.5 right-2.5 flex h-8 w-8 items-center justify-center rounded-lg bg-black/60 backdrop-blur-sm border border-white/15 text-slate-200 hover:text-white hover:bg-blue-600/85 transition-colors"
                      >
                        <Maximize2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="p-5 space-y-2">
                      <h3 className="font-display text-lg font-semibold text-white">
                        {clip.title}
                      </h3>
                      <p className="font-mono-tabular text-[11px] text-blue-300">
                        {clip.meta}
                      </p>
                      <p className="text-xs leading-relaxed text-slate-400">
                        {clip.description}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] bg-[#080C17] px-5 py-3">
                    <button
                      type="button"
                      onClick={() =>
                        onLaunchFeature(clip.feature, clip.prompt, clip.style, {
                          aspectRatio: clip.ratio,
                          duration: clip.duration,
                        })
                      }
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-300 hover:text-white transition-colors whitespace-nowrap"
                    >
                      Use Prompt
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyUrl(clip.id, clip.videoUrl)}
                        className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2.5 py-1 text-[11px] text-slate-300 hover:text-white transition-colors"
                      >
                        {copiedId === clip.id ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-400" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Link
                          </>
                        )}
                      </button>
                      <a
                        href={clip.videoUrl}
                        download={clip.downloadName}
                        className="inline-flex items-center gap-1 rounded-md border border-white/[0.12] bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-600 transition-colors"
                      >
                        <Download className="h-3 w-3" />
                        MP4
                      </a>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </div>

      {/* Fullscreen Cinema Modal for Showcase Videos */}
      {expandedShowcase && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={expandedShowcase.title}
          onClick={() => setExpandedShowcase(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl border border-white/15 bg-[#090D18] p-4 sm:p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-4 mb-3">
              <div className="min-w-0">
                <h3 className="font-display text-base sm:text-lg font-semibold text-white truncate">
                  {expandedShowcase.title}
                </h3>
                <p className="font-mono-tabular text-xs text-blue-300">
                  {expandedShowcase.meta}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close video preview"
                onClick={() => setExpandedShowcase(null)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/[0.05] text-slate-300 hover:text-white transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-hidden rounded-xl bg-black aspect-video">
              <video
                src={expandedShowcase.videoUrl}
                poster={expandedShowcase.posterUrl}
                controls
                autoPlay
                playsInline
                loop={!expandedShowcase.hasAudio}
                className="h-full w-full object-contain"
              />
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-300 max-w-xl leading-relaxed">
                {expandedShowcase.description}
              </p>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyUrl(expandedShowcase.id, expandedShowcase.videoUrl)
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 hover:text-white"
                >
                  {copiedId === expandedShowcase.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Link
                    </>
                  )}
                </button>
                <a
                  href={expandedShowcase.videoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 hover:text-white"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open File
                </a>
                <a
                  href={expandedShowcase.videoUrl}
                  download={expandedShowcase.downloadName}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/[0.08] px-3.5 py-2 text-xs font-medium text-white hover:bg-white/15"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download MP4
                </a>
                <button
                  type="button"
                  onClick={() => {
                    const clip = expandedShowcase;
                    setExpandedShowcase(null);
                    onLaunchFeature(clip.feature, clip.prompt, clip.style, {
                      aspectRatio: clip.ratio,
                      duration: clip.duration,
                    });
                  }}
                  className="vision-glow-btn inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white"
                >
                  Use Prompt
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Media Preview Modal for Saved Creations */}
      {previewCreation && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={previewCreation.title}
          onClick={() => setPreviewCreation(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl border border-white/15 bg-[#090D18] p-4 sm:p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-4 mb-3">
              <div className="min-w-0">
                <h3 className="font-display text-base sm:text-lg font-semibold text-white truncate">
                  {previewCreation.title}
                </h3>
                <p className="font-mono-tabular text-xs text-slate-400">
                  {getFeatureTitle(previewCreation.type)} · {formatDurationBadge(previewCreation)}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close preview"
                onClick={() => setPreviewCreation(null)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/[0.05] text-slate-300 hover:text-white transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <MediaPreviewPlayer
              creation={previewCreation}
              onVoicedCreation={(voiced) => {
                setPreviewCreation(voiced);
                onCreationSaved?.(voiced);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
