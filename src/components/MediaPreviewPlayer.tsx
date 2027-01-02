import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  Film,
  Image as ImageIcon,
  Loader2,
  Mic,
  Pause,
  Play,
  Share2,
  Volume2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  buildMediaDownloadUrl,
  dataUrlToBlob,
  ensureDownloadFilename,
  fetchCreationResponse,
  resolveAbsoluteUrl,
  triggerVerifiedDownload,
} from '../lib/api.ts';
import { usePlayableMediaUrl } from '../lib/usePlayableMediaUrl.ts';
import {
  SUPPORTED_LANGUAGES,
  VOICE_STYLE_VERSIONS,
  containsUrduScript,
  isRtlLanguage,
  type CreationRecord,
  type LanguageCode,
  type VoiceGender,
} from '../types.ts';

interface MediaPreviewPlayerProps {
  creation: CreationRecord;
  onVoicedCreation?: (creation: CreationRecord) => void;
}

const PREVIEW_VOICE_OPTIONS: Array<{ id: string; label: string; gender: VoiceGender }> = [
  { id: 'Charon', label: 'Charon (Male · Deep)', gender: 'male' },
  { id: 'Orus', label: 'Orus (Male · Crisp)', gender: 'male' },
  { id: 'Puck', label: 'Puck (Male · Expressive)', gender: 'male' },
  { id: 'Fenrir', label: 'Fenrir (Male · Energetic)', gender: 'male' },
  { id: 'Kore', label: 'Kore (Female · Clear)', gender: 'female' },
  { id: 'Zephyr', label: 'Zephyr (Female · Warm)', gender: 'female' },
  { id: 'Aoede', label: 'Aoede (Female · Expressive)', gender: 'female' },
  { id: 'Leda', label: 'Leda (Female · Gentle)', gender: 'female' },
];

function formatSrtTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)},${pad(ms, 3)}`;
}

export function MediaPreviewPlayer({
  creation,
  onVoicedCreation,
}: MediaPreviewPlayerProps) {
  const { getFreshToken } = useAuth();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [measuredDuration, setMeasuredDuration] = useState<number>(
    creation.mediaKind === 'image' ? 0 : creation.duration || 0
  );
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [downloadedOk, setDownloadedOk] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const playableUrl = usePlayableMediaUrl(creation.mediaUrl);
  const isInlineMedia =
    creation.mediaUrl.startsWith('data:') || creation.mediaUrl.startsWith('blob:');

  // One-click Add Voiceover state for videos
  const [showAddVoice, setShowAddVoice] = useState(false);
  const [voiceLang, setVoiceLang] = useState<LanguageCode>('en');
  const [voiceName, setVoiceName] = useState('Charon');
  const [voiceStyle, setVoiceStyle] = useState('Cinematic Narrator');
  const [voiceScript, setVoiceScript] = useState('');
  const [addingVoice, setAddingVoice] = useState(false);
  const [addVoiceError, setAddVoiceError] = useState<string | null>(null);

  useEffect(() => {
    setCurrentTime(0);
    setMeasuredDuration(
      creation.mediaKind === 'image' ? 0 : creation.duration || 0
    );
    setDownloadError(null);
    setIsPlayingAudio(false);
    setAudioError(null);
    setVideoError(null);
    setShowAddVoice(false);
    setAddVoiceError(null);
  }, [creation.id, creation.duration, creation.mediaKind]);

  const handleAddVoiceSubmit = async () => {
    setAddingVoice(true);
    setAddVoiceError(null);
    try {
      const chosen =
        PREVIEW_VOICE_OPTIONS.find((v) => v.id === voiceName) ?? PREVIEW_VOICE_OPTIONS[0];
      const res = await fetchCreationResponse<{ creation: CreationRecord }>(
        `/api/creations/${encodeURIComponent(creation.id)}/add-voice`,
        getFreshToken,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            language: voiceLang,
            voiceName: chosen.id,
            voiceGender: chosen.gender,
            voiceStyle,
            script: voiceScript.trim() || undefined,
          }),
        }
      );
      setShowAddVoice(false);
      setVoiceScript('');
      onVoicedCreation?.(res.creation);
    } catch (err) {
      setAddVoiceError(
        err instanceof Error ? err.message : 'Unable to add voiceover to this video.'
      );
    } finally {
      setAddingVoice(false);
    }
  };

  const toggleAudioPlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    setAudioError(null);
    if (!el.paused) {
      el.pause();
      return;
    }
    try {
      await el.play();
    } catch (err) {
      setAudioError(
        err instanceof Error
          ? `Audio could not play: ${err.message}`
          : 'Browser blocked audio playback. Click the player play icon or download WAV.'
      );
    }
  };

  const activeCue = useMemo(() => {
    if (!creation.subtitles || creation.subtitles.length === 0) return null;
    return (
      creation.subtitles.find(
        (cue) => currentTime >= cue.start && currentTime <= cue.end + 0.15
      ) ?? creation.subtitles[0]
    );
  }, [creation.subtitles, currentTime]);

  const downloadSubtitles = () => {
    if (!creation.subtitles || creation.subtitles.length === 0) return;
    const srt = creation.subtitles
      .map(
        (cue, idx) =>
          `${idx + 1}\n${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}\n${cue.text}\n`
      )
      .join('\n');
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${creation.filename.replace(/\.[^.]+$/, '')}.srt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadMedia = async () => {
    setDownloading(true);
    setDownloadError(null);
    setDownloadedOk(false);
    try {
      await triggerVerifiedDownload(
        creation.mediaUrl,
        creation.filename,
        getFreshToken
      );
      setDownloadedOk(true);
      setTimeout(() => setDownloadedOk(false), 2600);
    } catch (err) {
      setDownloadError(
        err instanceof Error
          ? `${err.message} — Try "Open File" right beside this button and save directly.`
          : 'Unable to trigger automatic download. Use "Open File" to save directly.'
      );
    } finally {
      setDownloading(false);
    }
  };

  const handleCopyLink = async () => {
    if (isInlineMedia) {
      setDownloadError(
        'This file is embedded directly in your browser for instant playback and download. Use "Download" to save it.'
      );
      return;
    }
    const abs = resolveAbsoluteUrl(buildMediaDownloadUrl(creation.mediaUrl));
    try {
      await navigator.clipboard.writeText(abs);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      setDownloadError('Could not copy automatically. Use "Open File" to access the link.');
    }
  };

  const handleShare = async () => {
    if (isInlineMedia && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        const blob = creation.mediaUrl.startsWith('data:')
          ? dataUrlToBlob(creation.mediaUrl)
          : await (await fetch(creation.mediaUrl)).blob();
        const safeName = ensureDownloadFilename(creation.filename, blob.type || creation.mimeType);
        const file = new File([blob], safeName, { type: blob.type || creation.mimeType });
        if (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] })) {
          await navigator.share({ title: creation.title, files: [file] });
          return;
        }
      } catch {
        // User cancelled or file sharing unsupported — fall through cleanly
      }
    }
    if (isInlineMedia) {
      await handleDownloadMedia();
      return;
    }
    const abs = resolveAbsoluteUrl(creation.mediaUrl);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: creation.title, url: abs });
        return;
      } catch {
        // User cancelled or frame restricted — fall back to copy
      }
    }
    await handleCopyLink();
  };

  const isUrduCue = activeCue ? containsUrduScript(activeCue.text) : false;

  const downloadLabel =
    creation.mediaKind === 'image'
      ? 'Download PNG'
      : creation.mediaKind === 'video'
        ? 'Download MP4'
        : 'Download WAV';

  return (
    <div className="rounded-xl border border-indigo-400/20 bg-[#0A1026] overflow-hidden">
      {creation.mediaKind === 'video' ? (
        <div className="relative bg-black flex flex-col items-center justify-center">
          <video
            key={playableUrl}
            ref={videoRef}
            src={playableUrl}
            controls
            playsInline
            preload="auto"
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onError={() =>
              setVideoError(
                'Video preview could not decode in this browser. Click "Download MP4" below to save and play it directly.'
              )
            }
            onLoadedMetadata={(e) => {
              setVideoError(null);
              const dur = e.currentTarget.duration;
              if (Number.isFinite(dur) && dur > 0) {
                setMeasuredDuration(Number(dur.toFixed(2)));
              }
            }}
            className="w-full max-h-[460px] object-contain"
          />

          {videoError && (
            <p className="w-full bg-rose-950/70 px-4 py-2 text-center text-xs text-rose-200 border-t border-rose-500/30">
              {videoError}
            </p>
          )}

          {showSubtitles && activeCue && (
            <div className="pointer-events-none absolute inset-x-4 bottom-14 flex justify-center">
              <div
                dir={isUrduCue ? 'rtl' : 'ltr'}
                className={`max-w-[90%] rounded-lg bg-black/80 px-4 py-2 text-center text-white shadow-lg border border-white/10 ${
                  isUrduCue ? 'font-urdu text-base sm:text-lg' : 'text-sm sm:text-base font-medium'
                }`}
              >
                {activeCue.text}
              </div>
            </div>
          )}
        </div>
      ) : creation.mediaKind === 'image' ? (
        <div className="bg-[#050816] flex items-center justify-center p-4">
          <img
            src={playableUrl}
            alt={creation.title}
            className="max-h-[480px] w-auto rounded-lg object-contain border border-indigo-400/15"
          />
        </div>
      ) : (
        <div className="p-6 bg-gradient-to-br from-[#0F1736] to-[#1A133B] flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-500/15 border border-blue-400/25 text-blue-300 shrink-0">
                <Volume2 className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <h4 className="font-display text-base font-semibold text-white truncate">
                  {creation.title}
                </h4>
                <p className="text-xs text-slate-300">
                  Studio WAV Audio · <span className="font-mono-tabular">{measuredDuration.toFixed(2)}s</span>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void toggleAudioPlay()}
              className="vision-glow-btn inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold text-white whitespace-nowrap shrink-0"
            >
              {isPlayingAudio ? (
                <>
                  <Pause className="h-4 w-4" />
                  Pause Voice
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" />
                  Play Voice
                </>
              )}
            </button>
          </div>

          <audio
            key={playableUrl}
            ref={audioRef}
            src={playableUrl}
            preload="auto"
            controls
            onPlay={() => {
              setIsPlayingAudio(true);
              setAudioError(null);
            }}
            onPause={() => setIsPlayingAudio(false)}
            onEnded={() => setIsPlayingAudio(false)}
            onError={() =>
              setAudioError(
                'Unable to stream this audio file in the player. Please click Download WAV or regenerate.'
              )
            }
            onLoadedMetadata={(e) => {
              const dur = e.currentTarget.duration;
              if (Number.isFinite(dur) && dur > 0) {
                setMeasuredDuration(Number(dur.toFixed(2)));
              }
            }}
            className="w-full"
          />

          {audioError && (
            <p className="text-xs text-rose-300">{audioError}</p>
          )}

          {creation.translatedText && (
            <p
              dir={containsUrduScript(creation.translatedText) ? 'rtl' : 'ltr'}
              className={`rounded-lg border border-indigo-400/15 bg-[#06091A]/70 p-3 text-sm text-slate-200 ${
                containsUrduScript(creation.translatedText) ? 'font-urdu text-base' : ''
              }`}
            >
              {creation.translatedText}
            </p>
          )}
        </div>
      )}

      {/* Metadata & Download Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-indigo-400/15 bg-[#0C122B] px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            {creation.mediaKind === 'video' ? (
              <Film className="h-3.5 w-3.5 text-blue-400 shrink-0" />
            ) : creation.mediaKind === 'image' ? (
              <ImageIcon className="h-3.5 w-3.5 text-blue-400 shrink-0" />
            ) : (
              <FileAudio className="h-3.5 w-3.5 text-violet-400 shrink-0" />
            )}
            <span className="font-mono-tabular text-slate-200 font-medium">
              {creation.mediaKind === 'image' ? 'HD PNG' : `${measuredDuration.toFixed(2)}s`}
            </span>
            {creation.aspectRatio && (
              <>
                <span aria-hidden="true">·</span>
                <span>{creation.aspectRatio}</span>
              </>
            )}
            {creation.resolution && (
              <>
                <span aria-hidden="true">·</span>
                <span>{creation.resolution}</span>
              </>
            )}
            {creation.style && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{creation.style}</span>
              </>
            )}
          </div>
          <p
            dir={containsUrduScript(creation.prompt) ? 'rtl' : 'ltr'}
            className={`mt-1 text-sm text-slate-300 line-clamp-2 ${
              containsUrduScript(creation.prompt) ? 'font-urdu' : ''
            }`}
          >
            {creation.prompt}
          </p>
          {downloadError && (
            <p className="mt-1.5 text-xs text-rose-300">{downloadError}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {creation.mediaKind === 'video' && (
            <button
              type="button"
              onClick={() => {
                setAddVoiceError(null);
                setShowAddVoice((prev) => !prev);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-400/35 bg-blue-500/10 px-3 py-2 text-xs font-medium text-blue-200 hover:bg-blue-500/20 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Mic className="h-3.5 w-3.5" />
              {creation.hasAudio ? 'Change Voice' : 'Add Voice'}
            </button>
          )}
          {creation.subtitles && creation.subtitles.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setShowSubtitles((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0"
              >
                <Captions className="h-3.5 w-3.5" />
                {showSubtitles ? 'Hide CC' : 'Show CC'}
              </button>
              <button
                type="button"
                onClick={downloadSubtitles}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                SRT
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => void handleCopyLink()}
            title="Copy direct download link"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08] hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {copiedLink ? (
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

          <button
            type="button"
            onClick={() => void handleShare()}
            title="Share or copy media link"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08] hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Share2 className="h-3.5 w-3.5" />
            Share
          </button>

          <a
            href={isInlineMedia ? playableUrl : buildMediaDownloadUrl(creation.mediaUrl)}
            target="_blank"
            rel="noopener noreferrer"
            download={ensureDownloadFilename(creation.filename, creation.mimeType)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08] hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open File
          </a>

          <button
            type="button"
            disabled={downloading}
            onClick={() => void handleDownloadMedia()}
            className="vision-glow-btn inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {downloadedOk ? (
              <>
                <Check className="h-3.5 w-3.5" />
                Saved
              </>
            ) : (
              <>
                <Download className="h-3.5 w-3.5" />
                {downloading ? 'Saving...' : downloadLabel}
              </>
            )}
          </button>
        </div>
      </div>

      {creation.mediaKind === 'video' && showAddVoice && (
        <div className="border-t border-blue-400/20 bg-[#080E22] px-5 py-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-white">
              Add / Replace AI Voiceover in This Video
            </p>
            <button
              type="button"
              aria-label="Close voiceover panel"
              onClick={() => setShowAddVoice(false)}
              className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <select
              aria-label="Voice language"
              value={voiceLang}
              onChange={(e) => setVoiceLang(e.target.value as LanguageCode)}
              className="rounded-lg border border-indigo-400/25 bg-[#06091A] px-2.5 py-2 text-xs text-white"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Voice actor"
              value={voiceName}
              onChange={(e) => setVoiceName(e.target.value)}
              className="rounded-lg border border-indigo-400/25 bg-[#06091A] px-2.5 py-2 text-xs text-white"
            >
              {PREVIEW_VOICE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Voice tone"
              value={voiceStyle}
              onChange={(e) => setVoiceStyle(e.target.value)}
              className="rounded-lg border border-indigo-400/25 bg-[#06091A] px-2.5 py-2 text-xs text-white"
            >
              {VOICE_STYLE_VERSIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              dir={isRtlLanguage(voiceLang) || containsUrduScript(voiceScript) ? 'rtl' : 'ltr'}
              value={voiceScript}
              onChange={(e) => setVoiceScript(e.target.value)}
              placeholder="Optional spoken line (leave blank to auto-narrate scene)..."
              className="flex-1 rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
            />
            <button
              type="button"
              disabled={addingVoice}
              onClick={() => void handleAddVoiceSubmit()}
              className="vision-glow-btn inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {addingVoice ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Adding Voice...
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5" />
                  Add Voice to MP4
                </>
              )}
            </button>
          </div>
          {addVoiceError && (
            <p className="text-xs text-rose-300">{addVoiceError}</p>
          )}
        </div>
      )}

      {creation.originalText && creation.translatedText && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-indigo-400/15 bg-[#080D20] px-5 py-4">
          <div>
            <p className="text-xs font-medium text-slate-400 mb-1">Original Spoken Transcript</p>
            <p
              dir={containsUrduScript(creation.originalText) ? 'rtl' : 'ltr'}
              className={`text-sm text-slate-200 ${
                containsUrduScript(creation.originalText) ? 'font-urdu' : ''
              }`}
            >
              {creation.originalText}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-blue-300 mb-1">Translated Script & Voiceover</p>
            <p
              dir={containsUrduScript(creation.translatedText) ? 'rtl' : 'ltr'}
              className={`text-sm text-white ${
                containsUrduScript(creation.translatedText) ? 'font-urdu' : ''
              }`}
            >
              {creation.translatedText}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
