import {
  AlertCircle,
  ExternalLink,
  Link2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

interface HuggingFaceConnectBannerProps {
  compact?: boolean;
  activeSpaceUrl?: string;
  activeSpaceLabel?: string;
  onOpenImport?: () => void;
}

function formatQuotaTime(seconds?: number): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null;
  const clamped = Math.max(0, Math.round(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  if (mins > 0) {
    return `${mins}m ${secs}s`;
  }
  return `${secs}s`;
}

export function HuggingFaceConnectBanner({
  compact = false,
  activeSpaceUrl,
  activeSpaceLabel,
  onOpenImport,
}: HuggingFaceConnectBannerProps) {
  const {
    hfAuth,
    loadingHfStatus,
    hfConnecting,
    hfError,
    connectHuggingFace,
    disconnectHuggingFace,
    refreshHfStatus,
    clearHfError,
  } = useAuth();

  const leftFormatted = formatQuotaTime(hfAuth.quota?.secondsLeft);
  const totalFormatted = formatQuotaTime(hfAuth.quota?.dailyLimitSeconds);
  const pct =
    typeof hfAuth.quota?.secondsLeft === 'number' &&
    typeof hfAuth.quota?.dailyLimitSeconds === 'number' &&
    hfAuth.quota.dailyLimitSeconds > 0
      ? Math.max(
          0,
          Math.min(
            100,
            (hfAuth.quota.secondsLeft / hfAuth.quota.dailyLimitSeconds) * 100
          )
        )
      : null;

  return (
    <div
      className={`rounded-xl border ${
        hfAuth.connected
          ? 'border-emerald-400/30 bg-[#0A142D]'
          : 'border-indigo-400/25 bg-[#0C1330]/95'
      } ${compact ? 'p-4' : 'p-5'} space-y-3`}
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-blue-300">
            <Sparkles className="h-4 w-4 shrink-0 text-amber-300" />
            <span>
              {hfAuth.connected
                ? 'Hugging Face Account Connected · Personal Free ZeroGPU Quota'
                : 'Free AI Video & Image Engine · Hugging Face ZeroGPU'}
            </span>
            {hfAuth.connected && hfAuth.user?.isPro && (
              <span className="font-mono-tabular text-emerald-300">· PRO Tier</span>
            )}
          </div>

          {hfAuth.connected ? (
            <div className="space-y-1">
              <p className="text-sm text-slate-200">
                Signed in as{' '}
                <span className="font-semibold text-white">
                  {hfAuth.user?.name || hfAuth.user?.username || 'Hugging Face User'}
                </span>
                {hfAuth.user?.username ? (
                  <span className="text-slate-400 font-mono-tabular text-xs ml-1.5">
                    @{hfAuth.user.username}
                  </span>
                ) : null}
                {leftFormatted ? (
                  <span className="text-emerald-300 font-mono-tabular text-xs ml-2">
                    · {leftFormatted}
                    {totalFormatted ? ` / ${totalFormatted}` : ''} ZeroGPU time left
                  </span>
                ) : (
                  <span className="text-emerald-300 text-xs ml-2">
                    · Requests use your personal Hugging Face ZeroGPU quota
                  </span>
                )}
              </p>

              {pct !== null && (
                <div className="h-2 w-full max-w-md rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-blue-500 transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              )}
            </div>
          ) : hfAuth.oauthConfigured ? (
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Connect your own free Hugging Face account to run Video, Image, and Talking Avatar generation on{' '}
              <span className="text-white font-medium">your personal ZeroGPU quota</span>{' '}
              (~5 min/day free) instead of the shared server IP quota.
            </p>
          ) : (
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Sign-in with personal Hugging Face OAuth awaits{' '}
              <span className="font-mono-tabular text-slate-200">HF_CLIENT_ID</span> &{' '}
              <span className="font-mono-tabular text-slate-200">HF_CLIENT_SECRET</span>{' '}
              in project Secrets. Meanwhile, you can generate directly here (shared free IP pool) or open the official Space with your own Hugging Face account and import the MP4/PNG.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {hfAuth.connected ? (
            <>
              <button
                type="button"
                disabled={loadingHfStatus}
                onClick={() => void refreshHfStatus()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/25 bg-[#070B1E] px-3 py-2 text-xs font-medium text-slate-200 hover:text-white transition-colors"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loadingHfStatus ? 'animate-spin' : ''}`}
                />
                Refresh Quota
              </button>
              <button
                type="button"
                onClick={() => void disconnectHuggingFace()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/25 bg-[#121024] px-3 py-2 text-xs font-medium text-rose-200 hover:bg-rose-950/50 transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" />
                Disconnect HF
              </button>
            </>
          ) : (
            hfAuth.oauthConfigured && (
              <button
                type="button"
                disabled={hfConnecting}
                onClick={() => void connectHuggingFace()}
                className="vision-glow-btn inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs sm:text-sm font-semibold text-white whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                <Link2 className="h-4 w-4" />
                {hfConnecting ? 'Connecting Hugging Face...' : 'Connect Hugging Face Account'}
              </button>
            )
          )}

          {activeSpaceUrl && (
            <a
              href={activeSpaceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/25 bg-[#070B1E] px-3.5 py-2 text-xs font-medium text-blue-200 hover:border-blue-400/45 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {activeSpaceLabel
                ? `Open ${activeSpaceLabel}`
                : 'Open Official Space (Your HF Account)'}
            </a>
          )}

          {onOpenImport && (
            <button
              type="button"
              onClick={onOpenImport}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/25 bg-[#11193B] px-3.5 py-2 text-xs font-medium text-slate-200 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-blue-300" />
              Import HF File
            </button>
          )}
        </div>
      </div>

      {hfError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/35 bg-rose-950/40 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-rose-100"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
            {hfError}
          </span>
          <button
            type="button"
            onClick={clearHfError}
            className="text-rose-200 hover:text-white font-medium shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
