import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  ExternalLink,
  Film,
  Globe2,
  Image as ImageIcon,
  Languages,
  Loader2,
  Mic,
  Sparkles,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  AVATAR_PRESET_PATH,
  CAMERA_MOTION_PRESETS,
  STUDIO_FEATURES,
  SUPPORTED_LANGUAGES,
  VIDEO_STYLE_VERSIONS,
  VOICE_STYLE_VERSIONS,
  containsUrduScript,
  isRtlLanguage,
  type AspectRatio,
  type CreationRecord,
  type DailyQuotaStatus,
  type FeatureId,
  type LanguageCode,
  type VideoResolution,
  type VoiceGender,
} from '../types.ts';
import { MediaPreviewPlayer } from './MediaPreviewPlayer.tsx';
import { fetchAuthJson, fetchCreationResponse } from '../lib/api.ts';

interface StudioWorkspaceProps {
  activeFeature: FeatureId;
  onSelectFeature: (id: FeatureId) => void;
  starterPrompt?: string;
  starterStyle?: string;
  starterAspectRatio?: AspectRatio;
  starterDuration?: number;
  onCreationSaved: (creation: CreationRecord) => void;
}

const FEATURE_ICONS: Record<FeatureId, typeof Film> = {
  'text-to-video': Film,
  'image-to-video': ImageIcon,
  'talking-avatar': UserCheck,
  'voice-generator': Mic,
  'video-translator': Languages,
  'story-to-video': BookOpen,
  'urdu-studio': Globe2,
  'text-to-image': Sparkles,
};

const VIDEO_STYLES = VIDEO_STYLE_VERSIONS;

const CAMERA_MOTIONS = CAMERA_MOTION_PRESETS;

const VOICE_OPTIONS: Array<{ id: string; label: string; gender: VoiceGender }> = [
  { id: 'Kore', label: 'Kore (Female · Clear)', gender: 'female' },
  { id: 'Zephyr', label: 'Zephyr (Female · Warm)', gender: 'female' },
  { id: 'Aoede', label: 'Aoede (Female · Expressive)', gender: 'female' },
  { id: 'Leda', label: 'Leda (Female · Gentle)', gender: 'female' },
  { id: 'Puck', label: 'Puck (Male · Expressive)', gender: 'male' },
  { id: 'Charon', label: 'Charon (Male · Deep)', gender: 'male' },
  { id: 'Fenrir', label: 'Fenrir (Male · Energetic)', gender: 'male' },
  { id: 'Orus', label: 'Orus (Male · Crisp)', gender: 'male' },
];

const VOICE_STYLES = VOICE_STYLE_VERSIONS;

const URDU_SAMPLES = [
  {
    label: 'Lahore Rain Scene (Urdu)',
    text: 'لاہور کی تاریخی گلیوں میں شام کی ہلکی بارش، سنہری لالٹینوں کی روشنی اور ایک مسافر چھتری لیے چل رہا ہے۔',
  },
  {
    label: 'Spaceship Scene (Roman Urdu)',
    text: 'Ek futuristic spaceship neelay aasman aur badalon ke darmiyan tez raftaar se urr raha hai, cinematic camera follow.',
  },
  {
    label: 'Welcome Voiceover (Urdu)',
    text: 'ویژن اے آئی اسٹوڈیو میں خوش آمدید۔ اب آپ اردو اور انگریزی میں خوبصورت دس سیکنڈ کی آوازیں آسانی سے بنا سکتے ہیں۔',
  },
];

const URDU_QUICK_CHARS = [
  'ا', 'ب', 'پ', 'ت', 'ج', 'چ', 'د', 'ر', 'س', 'ش', 'ع', 'ف', 'ک', 'گ', 'ل', 'م', 'ن', 'و', 'ہ', 'ی', 'ے', '۔',
];

class JobFailureError extends Error {
  spaceUrl?: string;
  isQuotaError?: boolean;

  constructor(message: string, opts?: { spaceUrl?: string; isQuotaError?: boolean }) {
    super(message);
    this.spaceUrl = opts?.spaceUrl;
    this.isQuotaError = opts?.isQuotaError;
  }
}

export function StudioWorkspace({
  activeFeature,
  onSelectFeature,
  starterPrompt,
  starterStyle,
  starterAspectRatio,
  starterDuration,
  onCreationSaved,
}: StudioWorkspaceProps) {
  const {
    getFreshToken,
    hfAuth,
    zeroGpuSpaces,
    refreshHfStatus,
  } = useAuth();

  // Common video formatting state
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [resolution, setResolution] = useState<VideoResolution>('720p');
  const [t2vDurationSec, setT2vDurationSec] = useState<number>(5);
  const [i2vDurationSec, setI2vDurationSec] = useState<number>(4);

  // 1. Text to Video state
  const [t2vPrompt, setT2vPrompt] = useState(
    starterPrompt ||
      'A sleek electric train gliding across a misty mountain viaduct at dawn while golden sunlight breaks through deep indigo clouds.'
  );
  const [t2vStyle, setT2vStyle] = useState(starterStyle || 'cinematic');
  const [t2vCamera, setT2vCamera] = useState('Slow Dolly In');
  const [t2vCharacters, setT2vCharacters] = useState('');
  const [t2vScene, setT2vScene] = useState('');
  const [t2vAction, setT2vAction] = useState('');

  // Shared video voiceover state (enabled by default so every generated video has voice!)
  const [videoIncludeVoice, setVideoIncludeVoice] = useState(true);
  const [videoVoiceLang, setVideoVoiceLang] = useState<LanguageCode>('en');
  const [videoVoiceName, setVideoVoiceName] = useState('Charon');
  const [videoVoiceStyle, setVideoVoiceStyle] = useState('Cinematic Narrator');
  const [videoVoiceScript, setVideoVoiceScript] = useState('');

  // 2. Image to Video state
  const [i2vFile, setI2vFile] = useState<File | null>(null);
  const [i2vPreviewUrl, setI2vPreviewUrl] = useState<string>('');
  const [i2vPrompt, setI2vPrompt] = useState(
    'Subtle natural movement: gentle wind ripples through fabric and hair, soft eye blink, and slow cinematic push-in.'
  );
  const [i2vCamera, setI2vCamera] = useState('Slow Dolly In');

  // 3. Talking Avatar state
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string>(AVATAR_PRESET_PATH);
  const [usePresetAvatar, setUsePresetAvatar] = useState<boolean>(true);
  const [avatarDialogue, setAvatarDialogue] = useState(
    starterPrompt ||
      'Welcome to VISIONAI. Your ideas become expressive stories in English and Urdu.'
  );
  const [avatarLanguage, setAvatarLanguage] = useState<LanguageCode>('en');
  const [avatarGender, setAvatarGender] = useState<VoiceGender>('female');
  const [avatarExpression, setAvatarExpression] = useState(
    'mature, composed, and authoritative executive host'
  );

  // 4. Voice Generator state
  const [voiceText, setVoiceText] = useState(
    'Welcome to VISIONAI Studio. Every voice clip is crafted to fit cleanly into a ten-second video.'
  );
  const [voiceLang, setVoiceLang] = useState<LanguageCode>('en');
  const [voiceName, setVoiceName] = useState('Kore');
  const [voiceStyle, setVoiceStyle] = useState('Cinematic Narrator');

  // 5. Video Translator state
  const [transFile, setTransFile] = useState<File | null>(null);
  const [transFileDuration, setTransFileDuration] = useState<number | null>(null);
  const [transPreviewUrl, setTransPreviewUrl] = useState<string>('');
  const [transSourceLang, setTransSourceLang] = useState<'auto' | LanguageCode>('auto');
  const [transTargetLang, setTransTargetLang] = useState<LanguageCode>('ur');
  const [transGender, setTransGender] = useState<VoiceGender>('female');

  // 6. Story to Video state
  const [storyText, setStoryText] = useState(
    starterPrompt ||
      'A young astronomer wearing a blue coat steps onto a glass rooftop observatory at twilight and points a brass telescope toward a glowing comet.'
  );
  const [storyStyle, setStoryStyle] = useState(starterStyle || 'cinematic');
  const [storyLang, setStoryLang] = useState<LanguageCode>('en');
  const [storyGender, setStoryGender] = useState<VoiceGender>('female');
  const [storyIncludeNarration, setStoryIncludeNarration] = useState(true);

  // 7. Urdu Studio state
  const [urduSubMode, setUrduSubMode] = useState<'video' | 'story' | 'voice'>('video');
  const [urduPrompt, setUrduPrompt] = useState(
    'لاہور کی تاریخی گلیوں میں شام کی ہلکی بارش، سنہری لالٹینوں کی روشنی اور ایک مسافر چھتری لیے چل رہا ہے۔'
  );
  const [urduStyle, setUrduStyle] = useState('cinematic');
  const [urduGender, setUrduGender] = useState<VoiceGender>('male');

  // 8. Text to Image state
  const [t2iPrompt, setT2iPrompt] = useState(
    'A futuristic rooftop cinema overlooking glowing neon rain-washed streets in Lahore at twilight, cinematic studio lighting.'
  );
  const [t2iStyle, setT2iStyle] = useState('cinematic');

  // Inline Import HF Media drawer state
  const [showInlineImport, setShowInlineImport] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importTitle, setImportTitle] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  // Generation status & result
  const [isGenerating, setIsGenerating] = useState(false);
  const [stageIndex, setStageIndex] = useState(0);
  const [liveStageMsg, setLiveStageMsg] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorSpaceUrl, setErrorSpaceUrl] = useState<string | null>(null);
  const [errorIsQuota, setErrorIsQuota] = useState(false);
  const [latestCreation, setLatestCreation] = useState<CreationRecord | null>(null);
  const [dailyQuota, setDailyQuota] = useState<DailyQuotaStatus | null>(null);

  const refreshDailyQuota = async () => {
    try {
      const data = await fetchAuthJson<{ quota?: DailyQuotaStatus }>(
        '/api/quota/daily',
        getFreshToken
      );
      if (data.quota) setDailyQuota(data.quota);
    } catch {
      // Ignore silent quota fetch issues
    }
  };

  useEffect(() => {
    void refreshDailyQuota();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const previewRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (latestCreation && !isGenerating) {
      previewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [latestCreation, isGenerating]);

  useEffect(() => {
    if (starterPrompt) {
      if (activeFeature === 'text-to-video') setT2vPrompt(starterPrompt);
      if (activeFeature === 'story-to-video') setStoryText(starterPrompt);
      if (activeFeature === 'talking-avatar') setAvatarDialogue(starterPrompt);
      if (activeFeature === 'text-to-image') setT2iPrompt(starterPrompt);
      if (activeFeature === 'voice-generator') setVoiceText(starterPrompt);
      if (activeFeature === 'urdu-studio') setUrduPrompt(starterPrompt);
    }
    if (starterStyle) {
      if (activeFeature === 'text-to-video') setT2vStyle(starterStyle);
      if (activeFeature === 'story-to-video') setStoryStyle(starterStyle);
      if (activeFeature === 'text-to-image') setT2iStyle(starterStyle);
      if (activeFeature === 'urdu-studio') setUrduStyle(starterStyle);
    }
    if (starterAspectRatio) {
      setAspectRatio(starterAspectRatio);
    }
    if (typeof starterDuration === 'number' && starterDuration > 0) {
      if (activeFeature === 'image-to-video') {
        setI2vDurationSec(Math.min(5, Math.max(2, starterDuration)));
      } else {
        setT2vDurationSec(Math.min(8, Math.max(2, starterDuration)));
      }
    }
  }, [starterPrompt, starterStyle, starterAspectRatio, starterDuration, activeFeature]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, []);

  const currentFeature =
    STUDIO_FEATURES.find((f) => f.id === activeFeature) ?? STUDIO_FEATURES[0];

  const activeZeroGpuSpace = useMemo(() => {
    if (activeFeature === 'urdu-studio' && urduSubMode === 'voice') {
      return undefined;
    }
    const cat = currentFeature.spaceCategory;
    if (!cat) return undefined;
    return zeroGpuSpaces.find((s) => s.category === cat);
  }, [activeFeature, urduSubMode, currentFeature.spaceCategory, zeroGpuSpaces]);

  const startProgressTimer = () => {
    setIsGenerating(true);
    setErrorMsg(null);
    setErrorSpaceUrl(null);
    setErrorIsQuota(false);
    setLiveStageMsg('Submitting request to studio server...');
    setStageIndex(0);
    setElapsedSec(0);
    if (timerRef.current) window.clearInterval(timerRef.current);
    const startMs = Date.now();
    timerRef.current = window.setInterval(() => {
      const sec = Math.floor((Date.now() - startMs) / 1000);
      setElapsedSec(sec);
      setStageIndex((prev) => {
        if (sec >= 18 && prev < 2) return 2;
        if (sec >= 4 && prev < 1) return 1;
        return prev;
      });
    }, 500);
  };

  const stopProgressTimer = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setIsGenerating(false);
    setLiveStageMsg(null);
  };

  const handleImageSelection = (file: File | undefined, target: 'i2v' | 'avatar') => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setErrorMsg('Please choose a JPG, PNG, or WebP image file.');
      return;
    }
    setErrorMsg(null);
    const url = URL.createObjectURL(file);
    if (target === 'i2v') {
      setI2vFile(file);
      setI2vPreviewUrl(url);
    } else {
      setAvatarFile(file);
      setAvatarPreviewUrl(url);
      setUsePresetAvatar(false);
    }
  };

  const handleTranslatorVideoSelection = (file: File | undefined) => {
    if (!file) return;
    if (!['video/mp4', 'video/webm', 'video/quicktime'].includes(file.type)) {
      setErrorMsg('Please upload an MP4, WebM, or MOV video file.');
      return;
    }
    setErrorMsg(null);
    const url = URL.createObjectURL(file);
    setTransFile(file);
    setTransPreviewUrl(url);
    setTransFileDuration(null);

    const probeVideo = document.createElement('video');
    probeVideo.preload = 'metadata';
    probeVideo.src = url;
    probeVideo.onloadedmetadata = () => {
      if (Number.isFinite(probeVideo.duration)) {
        setTransFileDuration(Number(probeVideo.duration.toFixed(2)));
      }
    };
  };

  const submitAndPollJob = async (url: string, init: RequestInit): Promise<CreationRecord> => {
    const startRes = await fetchCreationResponse<{
      jobId?: string;
      status?: string;
      stage?: string;
      creation?: CreationRecord;
    }>(url, getFreshToken, init);

    if (startRes.creation) {
      return startRes.creation;
    }
    if (!startRes.jobId) {
      throw new Error('Server did not return a generation job ID.');
    }

    if (startRes.stage) {
      setLiveStageMsg(startRes.stage);
    }

    const maxWaitMs = 5 * 60 * 1000;
    const pollStart = Date.now();

    while (mountedRef.current) {
      if (Date.now() - pollStart > maxWaitMs) {
        throw new Error('Generation timed out after 5 minutes. Please try again.');
      }

      await new Promise((resolve) => setTimeout(resolve, 1800));
      if (!mountedRef.current) {
        throw new Error('Studio closed before generation finished.');
      }

      const { job } = await fetchAuthJson<{
        job: {
          id: string;
          status: 'queued' | 'processing' | 'completed' | 'failed';
          stage: string;
          modelUsed?: string;
          spaceUrl?: string;
          isQuotaError?: boolean;
          creation?: CreationRecord;
          error?: string;
        };
      }>(`/api/jobs/${encodeURIComponent(startRes.jobId)}`, getFreshToken);

      if (job.stage) {
        setLiveStageMsg(job.stage);
        const lower = job.stage.toLowerCase();
        if (
          lower.includes('finalizing') ||
          lower.includes('converting') ||
          lower.includes('locking') ||
          lower.includes('muxing') ||
          lower.includes('downloading')
        ) {
          setStageIndex((prev) => Math.max(prev, 2));
        } else if (
          lower.includes('queued') ||
          lower.includes('running') ||
          lower.includes('synthesizing') ||
          lower.includes('uploading') ||
          lower.includes('translating') ||
          lower.includes('generating')
        ) {
          setStageIndex((prev) => Math.max(prev, 1));
        }
      }

      if (job.status === 'completed') {
        if (!job.creation) {
          throw new Error('Generation finished without returning media metadata.');
        }
        return job.creation;
      }

      if (job.status === 'failed') {
        throw new JobFailureError(
          job.error ||
            'Generation failed. Please check your prompt or Hugging Face ZeroGPU status and try again.',
          {
            spaceUrl: job.spaceUrl,
            isQuotaError: job.isQuotaError,
          }
        );
      }
    }

    throw new Error('Generation cancelled.');
  };

  const handleGenerate = async () => {
    startProgressTimer();

    try {
      let endpoint = '';
      let init: RequestInit;

      if (activeFeature === 'text-to-video') {
        const chosenVoice =
          VOICE_OPTIONS.find((v) => v.id === videoVoiceName) ?? VOICE_OPTIONS[0];
        endpoint = '/api/generate/text-to-video';
        init = {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: t2vPrompt,
            style: t2vStyle,
            cameraMotion: t2vCamera,
            characters: t2vCharacters,
            scene: t2vScene,
            action: t2vAction,
            aspectRatio,
            resolution,
            durationSeconds: t2vDurationSec,
            featureType: 'text-to-video',
            includeVoice: videoIncludeVoice,
            voiceLanguage: videoVoiceLang,
            voiceName: chosenVoice.id,
            voiceGender: chosenVoice.gender,
            voiceStyle: videoVoiceStyle,
            voiceScript: videoVoiceScript.trim() || undefined,
          }),
        };
      } else if (activeFeature === 'image-to-video') {
        if (!i2vFile) {
          throw new Error('Please upload an image first to animate it.');
        }
        const chosenVoice =
          VOICE_OPTIONS.find((v) => v.id === videoVoiceName) ?? VOICE_OPTIONS[0];
        const form = new FormData();
        form.append('image', i2vFile);
        form.append('prompt', i2vPrompt);
        form.append('cameraMotion', i2vCamera);
        form.append('aspectRatio', aspectRatio);
        form.append('resolution', resolution);
        form.append('durationSeconds', String(i2vDurationSec));
        form.append('includeVoice', String(videoIncludeVoice));
        form.append('voiceLanguage', videoVoiceLang);
        form.append('voiceName', chosenVoice.id);
        form.append('voiceGender', chosenVoice.gender);
        form.append('voiceStyle', videoVoiceStyle);
        if (videoVoiceScript.trim()) form.append('voiceScript', videoVoiceScript.trim());
        endpoint = '/api/generate/image-to-video';
        init = { method: 'POST', body: form };
      } else if (activeFeature === 'talking-avatar') {
        const form = new FormData();
        if (avatarFile && !usePresetAvatar) {
          form.append('image', avatarFile);
        } else {
          form.append('usePresetAvatar', 'true');
          form.append('presetPath', AVATAR_PRESET_PATH);
        }
        form.append('dialogue', avatarDialogue);
        form.append('language', avatarLanguage);
        form.append('voiceGender', avatarGender);
        form.append('expression', avatarExpression);
        form.append('aspectRatio', aspectRatio);
        form.append('resolution', resolution);
        endpoint = '/api/generate/talking-avatar';
        init = { method: 'POST', body: form };
      } else if (activeFeature === 'voice-generator') {
        const chosenVoiceObj =
          VOICE_OPTIONS.find((v) => v.id === voiceName) ?? VOICE_OPTIONS[0];
        endpoint = '/api/generate/voice';
        init = {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: voiceText,
            language: voiceLang,
            voiceGender: chosenVoiceObj.gender,
            voiceName: chosenVoiceObj.id,
            voiceStyle,
            featureType: 'voice-generator',
          }),
        };
      } else if (activeFeature === 'video-translator') {
        if (!transFile) {
          throw new Error('Please upload a 10-second video file to translate.');
        }
        const form = new FormData();
        form.append('video', transFile);
        form.append('sourceLanguage', transSourceLang);
        form.append('targetLanguage', transTargetLang);
        form.append('voiceGender', transGender);
        endpoint = '/api/generate/translate-video';
        init = { method: 'POST', body: form };
      } else if (activeFeature === 'story-to-video') {
        const chosenVoice =
          VOICE_OPTIONS.find((v) => v.id === videoVoiceName) ?? VOICE_OPTIONS[0];
        endpoint = '/api/generate/story-to-video';
        init = {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            story: storyText,
            style: storyStyle,
            language: storyLang,
            voiceGender: storyGender,
            voiceName: chosenVoice.gender === storyGender ? chosenVoice.id : undefined,
            voiceStyle: videoVoiceStyle,
            includeNarration: storyIncludeNarration,
            aspectRatio,
            resolution,
            durationSeconds: t2vDurationSec,
          }),
        };
      } else if (activeFeature === 'text-to-image') {
        endpoint = '/api/generate/text-to-image';
        init = {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: t2iPrompt,
            style: t2iStyle,
            aspectRatio,
          }),
        };
      } else {
        // Urdu Studio
        if (urduSubMode === 'voice') {
          endpoint = '/api/generate/voice';
          init = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: urduPrompt,
              language: 'ur',
              voiceGender: urduGender,
              voiceStyle: 'Expressive Urdu Narrator',
              featureType: 'urdu-studio',
            }),
          };
        } else if (urduSubMode === 'story') {
          endpoint = '/api/generate/story-to-video';
          init = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              story: urduPrompt,
              style: urduStyle,
              language: 'ur',
              voiceGender: urduGender,
              includeNarration: true,
              aspectRatio,
              resolution,
              durationSeconds: t2vDurationSec,
            }),
          };
        } else {
          endpoint = '/api/generate/text-to-video';
          init = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              prompt: urduPrompt,
              style: urduStyle,
              cameraMotion: 'Smooth Cinematic Tracking',
              aspectRatio,
              resolution,
              durationSeconds: t2vDurationSec,
              featureType: 'urdu-studio',
              includeVoice: videoIncludeVoice,
              voiceLanguage: 'ur',
              voiceGender: urduGender,
              voiceStyle: videoVoiceStyle,
              voiceScript: videoVoiceScript.trim() || undefined,
            }),
          };
        }
      }

      const creation = await submitAndPollJob(endpoint, init);

      setStageIndex(3);
      setLatestCreation(creation);
      onCreationSaved(creation);
      if (creation.mediaKind === 'video') {
        void refreshDailyQuota();
      }
    } catch (err) {
      if (err instanceof JobFailureError) {
        setErrorMsg(err.message);
        setErrorSpaceUrl(err.spaceUrl ?? activeZeroGpuSpace?.spaceUrl ?? null);
        setErrorIsQuota(Boolean(err.isQuotaError));
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : 'Something went wrong while generating media.'
        );
      }
    } finally {
      stopProgressTimer();
      if (hfAuth.connected) {
        void refreshHfStatus();
      }
    }
  };

  const handleGenerateVoicedReel = async () => {
    startProgressTimer();
    try {
      const chosenVoice =
        VOICE_OPTIONS.find((v) => v.id === videoVoiceName) ?? VOICE_OPTIONS[0];
      const promptText =
        activeFeature === 'image-to-video'
          ? i2vPrompt
          : activeFeature === 'story-to-video'
            ? storyText
            : activeFeature === 'urdu-studio'
              ? urduPrompt
              : t2vPrompt;
      const chosenStyle =
        activeFeature === 'story-to-video'
          ? storyStyle
          : activeFeature === 'urdu-studio'
            ? urduStyle
            : t2vStyle;
      const chosenLang =
        activeFeature === 'story-to-video'
          ? storyLang
          : activeFeature === 'urdu-studio'
            ? 'ur'
            : videoVoiceLang;
      const chosenDur =
        activeFeature === 'image-to-video'
          ? Math.max(4, i2vDurationSec)
          : Math.max(5, Math.min(10, t2vDurationSec));

      const form = new FormData();
      if (activeFeature === 'image-to-video' && i2vFile) {
        form.append('image', i2vFile);
      }
      form.append('prompt', promptText);
      form.append('style', chosenStyle);
      form.append('featureType', activeFeature === 'text-to-image' ? 'text-to-video' : activeFeature);
      form.append('aspectRatio', aspectRatio);
      form.append('resolution', resolution);
      form.append('durationSeconds', String(chosenDur));
      form.append('voiceLanguage', chosenLang);
      form.append('voiceName', chosenVoice.id);
      form.append('voiceGender', activeFeature === 'urdu-studio' ? urduGender : chosenVoice.gender);
      form.append('voiceStyle', videoVoiceStyle);
      if (videoVoiceScript.trim()) form.append('voiceScript', videoVoiceScript.trim());

      const creation = await submitAndPollJob('/api/generate/voiced-motion-reel', {
        method: 'POST',
        body: form,
      });

      setStageIndex(3);
      setLatestCreation(creation);
      onCreationSaved(creation);
      void refreshDailyQuota();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not create voiced motion video.'
      );
    } finally {
      stopProgressTimer();
    }
  };

  const handleInlineImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile) {
      setImportError('Please select a downloaded MP4, WebM, MOV, PNG, JPG, or WebP file.');
      return;
    }
    setImporting(true);
    setImportError(null);
    try {
      const form = new FormData();
      form.append('file', importFile);
      form.append('featureType', activeFeature);
      if (importTitle.trim()) form.append('title', importTitle.trim());

      const res = await fetchAuthJson<{ creation: CreationRecord }>(
        '/api/creations/import',
        getFreshToken,
        { method: 'POST', body: form }
      );
      setLatestCreation(res.creation);
      onCreationSaved(res.creation);
      setShowInlineImport(false);
      setImportFile(null);
      setImportTitle('');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to import media.');
    } finally {
      setImporting(false);
    }
  };

  const isVideoMode =
    activeFeature !== 'voice-generator' &&
    activeFeature !== 'video-translator' &&
    activeFeature !== 'text-to-image' &&
    !(activeFeature === 'urdu-studio' && urduSubMode === 'voice');

  const isExact10SecAudioOrDub =
    activeFeature === 'voice-generator' ||
    activeFeature === 'video-translator' ||
    (activeFeature === 'urdu-studio' && urduSubMode === 'voice');

  const isDailyLimitHit =
    isVideoMode && dailyQuota !== null && dailyQuota.remaining <= 0;

  const progressSteps = isExact10SecAudioOrDub
    ? activeFeature === 'video-translator'
      ? [
          'Extracting & transcribing spoken dialogue',
          'Translating script & generating dubbed voice',
          'Synchronizing 10.00-second MP4 & subtitles',
        ]
      : [
          'Preparing 10-second speech script',
          'Synthesizing studio voice audio',
          'Locking audio duration to 10.00 seconds',
        ]
    : activeFeature === 'text-to-image'
      ? [
          'Analyzing English / Urdu prompt',
          'Running ZeroGPU FLUX / Z-Image queue',
          'Saving verified HD PNG artwork',
        ]
      : [
          'Preparing 10-second scene & prompt',
          'Generating video visuals & AI voiceover',
          'Locking exact 10.00s HD MP4',
        ];

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Sidebar Tool Rail */}
        <aside className="lg:col-span-3 rounded-2xl border border-indigo-400/15 bg-[#0A1026] p-3">
          <div className="px-3 pt-2 pb-3 border-b border-indigo-400/15 mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-300">Studio Tools</span>
            <span
              className={`font-mono-tabular text-xs ${
                dailyQuota && dailyQuota.remaining <= 0
                  ? 'text-amber-300'
                  : 'text-emerald-300'
              }`}
            >
              {dailyQuota
                ? `${dailyQuota.remaining}/${dailyQuota.limit} videos today`
                : '4/day · 10s HD'}
            </span>
          </div>

          <div className="flex lg:flex-col gap-1.5 overflow-x-auto pb-1 lg:pb-0">
            {STUDIO_FEATURES.map((feat) => {
              const Icon = FEATURE_ICONS[feat.id];
              const isSelected = feat.id === activeFeature;
              return (
                <button
                  key={feat.id}
                  type="button"
                  onClick={() => {
                    onSelectFeature(feat.id);
                    setErrorMsg(null);
                    setErrorSpaceUrl(null);
                    setErrorIsQuota(false);
                  }}
                  className={`flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm transition-colors whitespace-nowrap shrink-0 lg:w-full ${
                    isSelected
                      ? 'bg-gradient-to-r from-blue-600/25 to-violet-600/25 border border-blue-400/40 text-white font-semibold'
                      : 'border border-transparent text-slate-300 hover:bg-[#11193B] hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${isSelected ? 'text-blue-300' : 'text-slate-400'}`}
                    />
                    <span className="truncate">{feat.title}</span>
                  </span>
                  <span className="font-mono-tabular text-[11px] text-blue-300/90 shrink-0">
                    {feat.outputLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Main Studio Canvas */}
        <div className="lg:col-span-9 space-y-6">
          {/* Quick Space Link & Import Strip (no sign-in required) */}
          {(activeZeroGpuSpace?.spaceUrl || showInlineImport) && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {activeZeroGpuSpace?.spaceUrl && (
                <a
                  href={activeZeroGpuSpace.spaceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/25 bg-[#0C1330] px-3.5 py-2 text-xs font-medium text-blue-200 hover:border-blue-400/45 hover:text-white transition-colors whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open {activeZeroGpuSpace.modelName}
                </a>
              )}
              <button
                type="button"
                onClick={() => {
                  setImportError(null);
                  setShowInlineImport((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/25 bg-[#11193B] px-3.5 py-2 text-xs font-medium text-slate-200 hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5 text-blue-300" />
                Import Media
              </button>
            </div>
          )}

          {/* Inline Import Downloaded Media Drawer */}
          {showInlineImport && (
            <form
              onSubmit={handleInlineImport}
              className="rounded-2xl border border-blue-400/30 bg-[#0B122C] p-5 space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-white">
                    Import Downloaded Hugging Face Output to My Creations
                  </h2>
                  <p className="text-xs text-slate-300 mt-0.5">
                    Generated directly on{' '}
                    <span className="text-blue-300">
                      {activeZeroGpuSpace?.id || 'Hugging Face ZeroGPU'}
                    </span>
                    ? Upload your downloaded MP4/PNG/WebP here to preview and store it in VISIONAI.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowInlineImport(false)}
                  aria-label="Close import drawer"
                  className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-center gap-2 rounded-lg border border-dashed border-indigo-400/35 bg-[#06091A] px-3 py-2.5 text-xs text-slate-200 cursor-pointer hover:border-blue-400">
                  <Upload className="h-4 w-4 text-blue-400 shrink-0" />
                  <span className="truncate">
                    {importFile ? importFile.name : 'Select MP4 / WebM / PNG / WebP...'}
                  </span>
                  <input
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime,image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => setImportFile(e.target.files?.[0] ?? null)}
                  />
                </label>
                <input
                  type="text"
                  value={importTitle}
                  onChange={(e) => setImportTitle(e.target.value)}
                  placeholder="Optional title..."
                  className="rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-xs text-white placeholder-slate-500"
                />
              </div>

              {importError && <p className="text-xs text-rose-300">{importError}</p>}

              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={importing}
                  className="vision-glow-btn inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
                >
                  {importing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Importing...
                    </>
                  ) : (
                    'Save to My Creations'
                  )}
                </button>
              </div>
            </form>
          )}

          {/* Active Tool Header */}
          <div className="rounded-2xl border border-indigo-400/15 bg-[#0B1128] p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-indigo-400/15 pb-5 mb-6">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-blue-300 mb-1">
                  <span className="font-mono-tabular">{currentFeature.index}</span>
                  <span aria-hidden="true">·</span>
                  <span>{currentFeature.outputLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-200 font-medium">
                    {currentFeature.engineBadge}
                  </span>
                  {isExact10SecAudioOrDub && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        Exact 10.00s Output
                      </span>
                    </>
                  )}
                </div>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
                  {currentFeature.title}
                </h1>
                <p className="text-sm text-slate-300 mt-1 max-w-2xl">
                  {currentFeature.summary}
                </p>
              </div>

              <span className="font-mono-tabular text-xs text-slate-400 shrink-0">
                {currentFeature.outputLabel}
              </span>
            </div>

            {/* Tool-Specific Forms */}
            <div className="space-y-6">
              {/* 01. TEXT TO VIDEO */}
              {activeFeature === 'text-to-video' && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-slate-200 mb-2">
                      Video Prompt (English, Urdu, or Roman Urdu)
                    </label>
                    <textarea
                      rows={4}
                      dir={containsUrduScript(t2vPrompt) ? 'rtl' : 'ltr'}
                      value={t2vPrompt}
                      onChange={(e) => setT2vPrompt(e.target.value)}
                      placeholder="Describe characters, scene, lighting, action, and camera movement..."
                      className={`w-full rounded-xl border border-indigo-400/25 bg-[#06091A] px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none ${
                        containsUrduScript(t2vPrompt) ? 'font-urdu text-base' : ''
                      }`}
                    />
                  </div>

                  {/* Visual Style Segmented Buttons */}
                  <div>
                    <label className="block text-sm font-medium text-slate-200 mb-2">
                      Visual Style
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {VIDEO_STYLES.map((style) => (
                        <button
                          key={style.id}
                          type="button"
                          onClick={() => setT2vStyle(style.id)}
                          className={`rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            t2vStyle === style.id
                              ? 'bg-blue-600 text-white'
                              : 'border border-indigo-400/20 bg-[#06091A] text-slate-300 hover:text-white'
                          }`}
                        >
                          {style.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Guided Character, Scene, Action, Camera Controls */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Camera Movement
                      </label>
                      <select
                        value={t2vCamera}
                        onChange={(e) => setT2vCamera(e.target.value)}
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white focus:border-blue-400 focus:outline-none"
                      >
                        {CAMERA_MOTIONS.map((cam) => (
                          <option key={cam} value={cam}>
                            {cam}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Characters (Optional)
                      </label>
                      <input
                        type="text"
                        value={t2vCharacters}
                        onChange={(e) => setT2vCharacters(e.target.value)}
                        placeholder="e.g. Astronaut in silver visor"
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Scene / Setting (Optional)
                      </label>
                      <input
                        type="text"
                        value={t2vScene}
                        onChange={(e) => setT2vScene(e.target.value)}
                        placeholder="e.g. Neon-lit coastal highway in rain"
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Main Action (Optional)
                      </label>
                      <input
                        type="text"
                        value={t2vAction}
                        onChange={(e) => setT2vAction(e.target.value)}
                        placeholder="e.g. Turns toward horizon as wind blows"
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
                      />
                    </div>
                  </div>
                </>
              )}

              {/* 02. IMAGE TO VIDEO */}
              {activeFeature === 'image-to-video' && (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
                  <div className="md:col-span-5">
                    <label className="block text-sm font-medium text-slate-200 mb-2">
                      Upload Source Image (JPG, PNG, WebP)
                    </label>
                    <label className="flex flex-col items-center justify-center rounded-xl border border-dashed border-indigo-400/35 bg-[#06091A] p-4 min-h-[220px] cursor-pointer hover:border-blue-400 transition-colors overflow-hidden">
                      {i2vPreviewUrl ? (
                        <img
                          src={i2vPreviewUrl}
                          alt="Uploaded frame preview"
                          className="max-h-52 w-full object-contain rounded-lg"
                        />
                      ) : (
                        <div className="text-center space-y-2">
                          <Upload className="h-8 w-8 text-blue-400 mx-auto" />
                          <p className="text-sm font-medium text-white">Click to upload image</p>
                          <p className="text-xs text-slate-400">Preserves subject appearance</p>
                        </div>
                      )}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => handleImageSelection(e.target.files?.[0], 'i2v')}
                      />
                    </label>
                  </div>

                  <div className="md:col-span-7 space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-200 mb-2">
                        Animation & Motion Prompt
                      </label>
                      <textarea
                        rows={4}
                        dir={containsUrduScript(i2vPrompt) ? 'rtl' : 'ltr'}
                        value={i2vPrompt}
                        onChange={(e) => setI2vPrompt(e.target.value)}
                        placeholder="Describe movement, expressions, wind, water ripples, or camera effects..."
                        className="w-full rounded-xl border border-indigo-400/25 bg-[#06091A] px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Camera Effect
                      </label>
                      <select
                        value={i2vCamera}
                        onChange={(e) => setI2vCamera(e.target.value)}
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white focus:border-blue-400 focus:outline-none"
                      >
                        {CAMERA_MOTIONS.map((cam) => (
                          <option key={cam} value={cam}>
                            {cam}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* 03. AI TALKING AVATAR */}
              {activeFeature === 'talking-avatar' && (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
                  <div className="md:col-span-5 space-y-3">
                    <label className="block text-sm font-medium text-slate-200">
                      Avatar Portrait Photo
                    </label>
                    <div className="rounded-xl border border-indigo-400/25 bg-[#06091A] overflow-hidden">
                      <img
                        src={avatarPreviewUrl}
                        alt="Selected talking avatar portrait"
                        referrerPolicy="no-referrer"
                        className="h-56 w-full object-cover object-top"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <label className="flex-1 text-center rounded-lg border border-indigo-400/25 bg-[#121A3B] px-3 py-2 text-xs font-medium text-white hover:bg-[#1A2552] cursor-pointer transition-colors whitespace-nowrap">
                        Upload Photo
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={(e) => handleImageSelection(e.target.files?.[0], 'avatar')}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setUsePresetAvatar(true);
                          setAvatarFile(null);
                          setAvatarPreviewUrl(AVATAR_PRESET_PATH);
                        }}
                        className="rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2 text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap"
                      >
                        Use Studio Presenter
                      </button>
                    </div>
                  </div>

                  <div className="md:col-span-7 space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-200 mb-2">
                        Spoken Dialogue (Up to 8 seconds for lip-sync animation)
                      </label>
                      <textarea
                        rows={4}
                        dir={avatarLanguage === 'ur' || containsUrduScript(avatarDialogue) ? 'rtl' : 'ltr'}
                        value={avatarDialogue}
                        onChange={(e) => setAvatarDialogue(e.target.value)}
                        placeholder="Enter dialogue in English or Urdu..."
                        className={`w-full rounded-xl border border-indigo-400/25 bg-[#06091A] px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none ${
                          avatarLanguage === 'ur' || containsUrduScript(avatarDialogue) ? 'font-urdu text-base' : ''
                        }`}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-300 mb-1.5">
                          Language
                        </label>
                        <select
                          value={avatarLanguage}
                          onChange={(e) => setAvatarLanguage(e.target.value as LanguageCode)}
                          className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                        >
                          {SUPPORTED_LANGUAGES.map((lang) => (
                            <option key={lang.code} value={lang.code}>
                              {lang.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-300 mb-1.5">
                          Voice Gender
                        </label>
                        <select
                          value={avatarGender}
                          onChange={(e) => setAvatarGender(e.target.value as VoiceGender)}
                          className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                        >
                          <option value="female">Female</option>
                          <option value="male">Male</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-300 mb-1.5">
                          Expression
                        </label>
                        <select
                          value={avatarExpression}
                          onChange={(e) => setAvatarExpression(e.target.value)}
                          className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                        >
                          <option value="mature, composed, and authoritative executive host">
                            Executive Host (Mature & Authoritative)
                          </option>
                          <option value="serious news broadcast anchor">News Anchor (Serious)</option>
                          <option value="calm documentary storyteller">Calm Storyteller</option>
                          <option value="warm and confident presenter">Warm Presenter</option>
                          <option value="enthusiastic and smiling">Enthusiastic</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* 04. AI VOICE GENERATOR */}
              {activeFeature === 'voice-generator' && (
                <div className="space-y-5">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <label className="block text-sm font-medium text-slate-200">
                        Voice Script (Output locked to 10.00 seconds)
                      </label>
                      {voiceLang === 'ur' && (
                        <span className="text-xs text-indigo-300">
                          Supports Urdu script, Roman Urdu, and English input
                        </span>
                      )}
                    </div>
                    <textarea
                      rows={4}
                      dir={isRtlLanguage(voiceLang) || containsUrduScript(voiceText) ? 'rtl' : 'ltr'}
                      value={voiceText}
                      onChange={(e) => setVoiceText(e.target.value)}
                      placeholder="Write your script in any of 16 languages (English, Urdu, Arabic, Hindi, Spanish, French, etc.)..."
                      className={`w-full rounded-xl border border-indigo-400/25 bg-[#06091A] px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none ${
                        isRtlLanguage(voiceLang) || containsUrduScript(voiceText) ? 'font-urdu text-base' : ''
                      }`}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Language (16 Languages)
                      </label>
                      <select
                        value={voiceLang}
                        onChange={(e) => setVoiceLang(e.target.value as LanguageCode)}
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                      >
                        {SUPPORTED_LANGUAGES.map((lang) => (
                          <option key={lang.code} value={lang.code}>
                            {lang.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Voice Actor (Male / Female)
                      </label>
                      <select
                        value={voiceName}
                        onChange={(e) => setVoiceName(e.target.value)}
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                      >
                        {VOICE_OPTIONS.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Tone & Style
                      </label>
                      <select
                        value={voiceStyle}
                        onChange={(e) => setVoiceStyle(e.target.value)}
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                      >
                        {VOICE_STYLES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* 05. VIDEO TRANSLATOR */}
              {activeFeature === 'video-translator' && (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
                  <div className="md:col-span-6 space-y-3">
                    <label className="block text-sm font-medium text-slate-200">
                      Upload Video (MP4, WebM, MOV)
                    </label>
                    <label className="flex flex-col items-center justify-center rounded-xl border border-dashed border-indigo-400/35 bg-[#06091A] p-4 min-h-[210px] cursor-pointer hover:border-blue-400 transition-colors overflow-hidden">
                      {transPreviewUrl ? (
                        <video
                          src={transPreviewUrl}
                          controls
                          className="max-h-48 w-full rounded-lg"
                        />
                      ) : (
                        <div className="text-center space-y-2">
                          <Upload className="h-8 w-8 text-blue-400 mx-auto" />
                          <p className="text-sm font-medium text-white">Upload video</p>
                          <p className="text-xs text-slate-400">
                            Output preserves exact 10.00s duration
                          </p>
                        </div>
                      )}
                      <input
                        type="file"
                        accept="video/mp4,video/webm,video/quicktime"
                        className="hidden"
                        onChange={(e) => handleTranslatorVideoSelection(e.target.files?.[0])}
                      />
                    </label>

                    {transFile && (
                      <div className="flex items-center justify-between text-xs text-slate-300 px-1">
                        <span className="truncate max-w-[220px]">{transFile.name}</span>
                        {transFileDuration !== null && (
                          <span className="font-mono-tabular text-blue-300">
                            Source: {transFileDuration.toFixed(2)}s → Output: 10.00s
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="md:col-span-6 space-y-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Spoken Source Language
                      </label>
                      <select
                        value={transSourceLang}
                        onChange={(e) =>
                          setTransSourceLang(e.target.value as 'auto' | LanguageCode)
                        }
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                      >
                        <option value="auto">Auto Detect (All Languages)</option>
                        {SUPPORTED_LANGUAGES.map((lang) => (
                          <option key={lang.code} value={lang.code}>
                            {lang.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Translate To (Speech & Subtitles)
                      </label>
                      <select
                        value={transTargetLang}
                        onChange={(e) => setTransTargetLang(e.target.value as LanguageCode)}
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                      >
                        {SUPPORTED_LANGUAGES.map((lang) => (
                          <option key={lang.code} value={lang.code}>
                            {lang.label} {lang.rtl ? '(Dub + RTL Subtitles)' : '(Dub + Subtitles)'}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Translated Voice Gender
                      </label>
                      <select
                        value={transGender}
                        onChange={(e) => setTransGender(e.target.value as VoiceGender)}
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                      >
                        <option value="female">Female Voice</option>
                        <option value="male">Male Voice</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* 06. STORY TO VIDEO */}
              {activeFeature === 'story-to-video' && (
                <div className="space-y-5">
                  <div>
                    <label className="block text-sm font-medium text-slate-200 mb-2">
                      Short Story or Scene Description (English, Urdu, or Roman Urdu)
                    </label>
                    <textarea
                      rows={4}
                      dir={containsUrduScript(storyText) ? 'rtl' : 'ltr'}
                      value={storyText}
                      onChange={(e) => setStoryText(e.target.value)}
                      placeholder="Describe your character, setting, and action..."
                      className={`w-full rounded-xl border border-indigo-400/25 bg-[#06091A] px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none ${
                        containsUrduScript(storyText) ? 'font-urdu text-base' : ''
                      }`}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Animation Style
                      </label>
                      <select
                        value={storyStyle}
                        onChange={(e) => setStoryStyle(e.target.value)}
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                      >
                        {VIDEO_STYLES.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Narration Language
                      </label>
                      <select
                        value={storyLang}
                        onChange={(e) => setStoryLang(e.target.value as LanguageCode)}
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                      >
                        {SUPPORTED_LANGUAGES.map((lang) => (
                          <option key={lang.code} value={lang.code}>
                            {lang.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Narrator Voice
                      </label>
                      <select
                        value={storyGender}
                        onChange={(e) => setStoryGender(e.target.value as VoiceGender)}
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                      >
                        <option value="female">Female Narrator</option>
                        <option value="male">Male Narrator</option>
                      </select>
                    </div>
                  </div>

                  <label className="inline-flex items-center gap-2.5 text-sm text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={storyIncludeNarration}
                      onChange={(e) => setStoryIncludeNarration(e.target.checked)}
                      className="h-4 w-4 rounded border-indigo-400/40 bg-[#06091A] text-blue-500"
                    />
                    Include synchronized AI voiceover narration & subtitles
                  </label>
                </div>
              )}

              {/* 07. URDU STUDIO */}
              {activeFeature === 'urdu-studio' && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setUrduSubMode('video')}
                      className={`rounded-lg px-4 py-2 text-xs font-medium transition-colors ${
                        urduSubMode === 'video'
                          ? 'bg-blue-600 text-white'
                          : 'border border-indigo-400/20 bg-[#06091A] text-slate-300 hover:text-white'
                      }`}
                    >
                      Urdu Text to Video (10.00s + Voice)
                    </button>
                    <button
                      type="button"
                      onClick={() => setUrduSubMode('story')}
                      className={`rounded-lg px-4 py-2 text-xs font-medium transition-colors ${
                        urduSubMode === 'story'
                          ? 'bg-blue-600 text-white'
                          : 'border border-indigo-400/20 bg-[#06091A] text-slate-300 hover:text-white'
                      }`}
                    >
                      Urdu Story + Voice (10.00s)
                    </button>
                    <button
                      type="button"
                      onClick={() => setUrduSubMode('voice')}
                      className={`rounded-lg px-4 py-2 text-xs font-medium transition-colors ${
                        urduSubMode === 'voice'
                          ? 'bg-blue-600 text-white'
                          : 'border border-indigo-400/20 bg-[#06091A] text-slate-300 hover:text-white'
                      }`}
                    >
                      Urdu Voiceover (10.00s Fixed)
                    </button>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <label className="text-sm font-medium text-slate-200">
                        Urdu or Roman Urdu Input
                      </label>
                    </div>
                    <textarea
                      rows={4}
                      dir={containsUrduScript(urduPrompt) ? 'rtl' : 'ltr'}
                      value={urduPrompt}
                      onChange={(e) => setUrduPrompt(e.target.value)}
                      placeholder="Write your idea in Urdu script, Roman Urdu, or English..."
                      className={`w-full rounded-xl border border-indigo-400/25 bg-[#06091A] px-4 py-3 text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none ${
                        containsUrduScript(urduPrompt) ? 'font-urdu text-lg' : 'text-sm'
                      }`}
                    />

                    {/* Sample Urdu & Roman Urdu Starters */}
                    <div className="flex flex-wrap gap-2 mt-3">
                      {URDU_SAMPLES.map((sample) => (
                        <button
                          key={sample.label}
                          type="button"
                          onClick={() => setUrduPrompt(sample.text)}
                          className="rounded-lg border border-indigo-400/20 bg-[#080E24] px-3 py-1.5 text-xs text-indigo-200 hover:border-blue-400/45 transition-colors"
                        >
                          {sample.label}
                        </button>
                      ))}
                    </div>

                    {/* Urdu Quick-Insert Keyboard Strip */}
                    <div className="mt-3 rounded-xl border border-indigo-400/15 bg-[#080D20] p-2.5">
                      <p className="text-[11px] text-slate-400 mb-2">
                        Quick Urdu Letters (Click to insert)
                      </p>
                      <div dir="rtl" className="flex flex-wrap gap-1.5">
                        {URDU_QUICK_CHARS.map((ch) => (
                          <button
                            key={ch}
                            type="button"
                            onClick={() => setUrduPrompt((prev) => prev + ch)}
                            className="h-8 min-w-[32px] rounded-md border border-indigo-400/20 bg-[#0F1736] px-2 text-sm text-white hover:bg-blue-600/30 transition-colors"
                          >
                            {ch}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setUrduPrompt((prev) => prev + ' ')}
                          className="h-8 rounded-md border border-indigo-400/20 bg-[#0F1736] px-3 text-xs text-slate-300 hover:bg-blue-600/30"
                        >
                          Space
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {urduSubMode !== 'voice' && (
                      <div>
                        <label className="block text-xs font-medium text-slate-300 mb-1.5">
                          Visual Style
                        </label>
                        <select
                          value={urduStyle}
                          onChange={(e) => setUrduStyle(e.target.value)}
                          className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                        >
                          {VIDEO_STYLES.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Urdu Voice Actor
                      </label>
                      <select
                        value={urduGender}
                        onChange={(e) => setUrduGender(e.target.value as VoiceGender)}
                        className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
                      >
                        <option value="male">Male Voice</option>
                        <option value="female">Female Voice</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* 08. TEXT TO IMAGE */}
              {activeFeature === 'text-to-image' && (
                <div className="space-y-5">
                  <div>
                    <label className="block text-sm font-medium text-slate-200 mb-2">
                      Image Prompt (English, Urdu, or Roman Urdu)
                    </label>
                    <textarea
                      rows={4}
                      dir={containsUrduScript(t2iPrompt) ? 'rtl' : 'ltr'}
                      value={t2iPrompt}
                      onChange={(e) => setT2iPrompt(e.target.value)}
                      placeholder="Describe the scene, subject, colors, lighting, and atmosphere..."
                      className={`w-full rounded-xl border border-indigo-400/25 bg-[#06091A] px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none ${
                        containsUrduScript(t2iPrompt) ? 'font-urdu text-base' : ''
                      }`}
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-200 mb-2">
                      Visual Style
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {VIDEO_STYLES.map((style) => (
                        <button
                          key={style.id}
                          type="button"
                          onClick={() => setT2iStyle(style.id)}
                          className={`rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            t2iStyle === style.id
                              ? 'bg-blue-600 text-white'
                              : 'border border-indigo-400/20 bg-[#06091A] text-slate-300 hover:text-white'
                          }`}
                        >
                          {style.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Voiceover Narration Controls for Text-to-Video, Image-to-Video, and Urdu Studio Video */}
              {(activeFeature === 'text-to-video' ||
                activeFeature === 'image-to-video' ||
                (activeFeature === 'urdu-studio' && urduSubMode === 'video')) && (
                <div className="rounded-xl border border-blue-400/20 bg-[#080E22] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2.5 text-sm font-medium text-white cursor-pointer">
                      <input
                        type="checkbox"
                        checked={videoIncludeVoice}
                        onChange={(e) => setVideoIncludeVoice(e.target.checked)}
                        className="h-4 w-4 rounded border-indigo-400/40 bg-[#06091A] text-blue-500"
                      />
                      <Mic className="h-4 w-4 text-blue-300" />
                      Include AI Voiceover in Video (MP4 Audio)
                    </label>
                    <span className="font-mono-tabular text-[11px] text-blue-300/90">
                      {videoIncludeVoice ? 'Gemini Free TTS · Synced' : 'Silent MP4'}
                    </span>
                  </div>

                  {videoIncludeVoice && (
                    <div className="space-y-3 pt-1">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {activeFeature !== 'urdu-studio' && (
                          <div>
                            <label className="block text-[11px] font-medium text-slate-300 mb-1">
                              Voice Language
                            </label>
                            <select
                              value={videoVoiceLang}
                              onChange={(e) => setVideoVoiceLang(e.target.value as LanguageCode)}
                              className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2 text-xs text-white"
                            >
                              {SUPPORTED_LANGUAGES.map((lang) => (
                                <option key={lang.code} value={lang.code}>
                                  {lang.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <div>
                          <label className="block text-[11px] font-medium text-slate-300 mb-1">
                            Voice Actor
                          </label>
                          <select
                            value={videoVoiceName}
                            onChange={(e) => setVideoVoiceName(e.target.value)}
                            className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2 text-xs text-white"
                          >
                            {VOICE_OPTIONS.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-300 mb-1">
                            Tone & Style
                          </label>
                          <select
                            value={videoVoiceStyle}
                            onChange={(e) => setVideoVoiceStyle(e.target.value)}
                            className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2 text-xs text-white"
                          >
                            {VOICE_STYLES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-300 mb-1">
                          Custom Spoken Line (Optional — leave blank to narrate your scene automatically)
                        </label>
                        <input
                          type="text"
                          dir={isRtlLanguage(activeFeature === 'urdu-studio' ? 'ur' : videoVoiceLang) || containsUrduScript(videoVoiceScript) ? 'rtl' : 'ltr'}
                          value={videoVoiceScript}
                          onChange={(e) => setVideoVoiceScript(e.target.value)}
                          placeholder={
                            activeFeature === 'urdu-studio'
                              ? 'اختیاری: وہ جملہ لکھیں جو ویڈیو میں بولا جائے...'
                              : 'Optional: exact line you want spoken inside the video...'
                          }
                          className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Shared Aspect Ratio, Resolution, Duration & Generate Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-indigo-400/15 pt-5">
                {isVideoMode || activeFeature === 'text-to-image' ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1.5 rounded-lg bg-[#06091A] p-1 border border-indigo-400/20">
                      {(['16:9', '9:16', '1:1'] as AspectRatio[]).map((ratio) => (
                        <button
                          key={ratio}
                          type="button"
                          onClick={() => setAspectRatio(ratio)}
                          className={`rounded-md px-3 py-1.5 font-mono-tabular text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            aspectRatio === ratio
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {ratio}
                        </button>
                      ))}
                    </div>

                    {isVideoMode && (
                      <div className="flex items-center gap-1.5 rounded-lg bg-[#06091A] p-1 border border-indigo-400/20">
                        {(['720p', '1080p'] as VideoResolution[]).map((resOpt) => (
                          <button
                            key={resOpt}
                            type="button"
                            onClick={() => setResolution(resOpt)}
                            className={`rounded-md px-3 py-1.5 font-mono-tabular text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                              resolution === resOpt
                                ? 'bg-violet-600 text-white'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {resOpt} HD
                          </button>
                        ))}
                      </div>
                    )}

                    {isVideoMode && (
                      <div className="inline-flex items-center gap-1.5 rounded-lg bg-[#06091A] px-3 py-1.5 border border-indigo-400/20 font-mono-tabular text-xs text-blue-200 whitespace-nowrap shrink-0">
                        <Clock className="h-3.5 w-3.5 text-blue-300" />
                        10.00s Fixed
                        {dailyQuota && (
                          <>
                            <span aria-hidden="true" className="text-slate-600">·</span>
                            <span
                              className={
                                dailyQuota.remaining <= 0 ? 'text-amber-300' : 'text-emerald-300'
                              }
                            >
                              {dailyQuota.remaining}/{dailyQuota.limit} left today
                            </span>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-slate-300 font-mono-tabular">
                    Duration: 10.00s Fixed · Gemini Free Tier
                  </div>
                )}

                <button
                  type="button"
                  disabled={isGenerating || isDailyLimitHit}
                  onClick={handleGenerate}
                  className="vision-glow-btn inline-flex items-center gap-2.5 rounded-xl px-6 py-3 text-sm font-semibold text-white disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {activeFeature === 'text-to-image'
                        ? 'Generating HD Image...'
                        : 'Creating 10s Output...'}
                    </>
                  ) : isDailyLimitHit ? (
                    <>Daily Limit Reached ({dailyQuota?.limit}/{dailyQuota?.limit})</>
                  ) : activeFeature === 'text-to-image' ? (
                    <>Generate Image (Free)</>
                  ) : isExact10SecAudioOrDub ? (
                    <>Generate 10-Second Output</>
                  ) : (
                    <>Generate 10s Video</>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Generation Progress Status */}
          {isGenerating && (
            <div className="rounded-2xl border border-blue-400/30 bg-[#0C1433] p-6 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
                    <Loader2 className="h-4 w-4 text-blue-400 animate-spin" />
                    {isExact10SecAudioOrDub
                      ? 'Creating your 10-second AI output'
                      : activeFeature === 'text-to-image'
                        ? 'Rendering image on Hugging Face ZeroGPU'
                        : 'Rendering MP4 video on Hugging Face ZeroGPU'}
                  </div>
                  {liveStageMsg && (
                    <p className="text-xs text-blue-200/90 pl-6">{liveStageMsg}</p>
                  )}
                </div>
                <span className="font-mono-tabular text-xs text-blue-300">
                  Elapsed: {elapsedSec}s
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {progressSteps.map((stepText, idx) => {
                  const isDone = stageIndex > idx;
                  const isCurrent = stageIndex === idx;
                  return (
                    <div
                      key={stepText}
                      className={`rounded-xl border px-3.5 py-3 text-xs flex items-center gap-2.5 ${
                        isDone
                          ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                          : isCurrent
                            ? 'border-blue-400/45 bg-blue-500/15 text-white'
                            : 'border-indigo-400/15 bg-[#06091A]/60 text-slate-400'
                      }`}
                    >
                      {isDone ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                      ) : isCurrent ? (
                        <Loader2 className="h-4 w-4 text-blue-300 animate-spin shrink-0" />
                      ) : (
                        <span className="h-2 w-2 rounded-full bg-slate-600 shrink-0" />
                      )}
                      <span>{stepText}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Clear Error / ZeroGPU Quota Action Display */}
          {errorMsg && (
            <div
              role="alert"
              className={`rounded-xl border p-4 flex items-start gap-3 text-sm ${
                errorIsQuota
                  ? 'border-amber-400/40 bg-amber-950/35 text-amber-100'
                  : 'border-rose-500/40 bg-rose-950/40 text-rose-100'
              }`}
            >
              <AlertCircle
                className={`h-5 w-5 shrink-0 mt-0.5 ${
                  errorIsQuota ? 'text-amber-300' : 'text-rose-400'
                }`}
              />
              <div className="space-y-2.5 flex-1">
                <p className="font-semibold text-white">
                  {errorIsQuota
                    ? 'Hugging Face ZeroGPU Quota Reached'
                    : 'Generation could not be completed'}
                </p>
                <p className={errorIsQuota ? 'text-amber-100/90' : 'text-rose-200'}>
                  {errorMsg}
                </p>

                <div className="flex flex-wrap gap-2 pt-1">
                  {(errorSpaceUrl || activeZeroGpuSpace?.spaceUrl) && (
                    <a
                      href={errorSpaceUrl || activeZeroGpuSpace?.spaceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="vision-glow-btn inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open Official Space on Hugging Face (Free AI Video)
                    </a>
                  )}

                  {!isExact10SecAudioOrDub && (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowInlineImport(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/35 bg-[#0A1026] px-3 py-1.5 text-xs font-medium text-blue-200 hover:bg-[#141E44] transition-colors"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Import Real Video from Space
                      </button>

                      {errorIsQuota && activeFeature !== 'text-to-image' && (
                        <button
                          type="button"
                          disabled={isGenerating}
                          onClick={() => void handleGenerateVoicedReel()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300/30 bg-[#0A1026] px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-[#141E44] transition-colors disabled:opacity-60"
                        >
                          <Film className="h-3.5 w-3.5" />
                          Create Slideshow + Voiceover (Zoom Only, Not AI Motion)
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setErrorMsg(null);
                          onSelectFeature('voice-generator');
                        }}
                        className="rounded-lg border border-indigo-400/25 bg-[#0A1026] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#141E44] transition-colors"
                      >
                        AI Voice Generator (10s)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setErrorMsg(null);
                          onSelectFeature('video-translator');
                        }}
                        className="rounded-lg border border-indigo-400/25 bg-[#0A1026] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#141E44] transition-colors"
                      >
                        Video Translator (10s)
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Video / Audio / Image Preview Stage */}
          {latestCreation && !isGenerating && (
            <div ref={previewRef} className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-semibold text-white">
                  Preview & Download
                </h2>
                <span className="text-xs text-emerald-300">
                  Saved automatically to My Creations
                </span>
              </div>
              <MediaPreviewPlayer
                creation={latestCreation}
                onVoicedCreation={(voiced) => {
                  setLatestCreation(voiced);
                  onCreationSaved(voiced);
                }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
