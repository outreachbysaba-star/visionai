import { LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type { AppView, FeatureId } from '../types.ts';

interface NavbarProps {
  activeView: AppView;
  onNavigate: (view: AppView, feature?: FeatureId) => void;
  onScrollSection: (sectionId: string) => void;
}

export function Navbar({ activeView, onNavigate, onScrollSection }: NavbarProps) {
  const { user, signOutUser } = useAuth();

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-[#060913]/92 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-4 sm:gap-8 px-4 sm:px-6 lg:px-7">
        {/* Zone 1: Crisp studio brand wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-md"
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 32 32"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <defs>
              <linearGradient
                id="visionai-logo-grad"
                x1="0"
                y1="0"
                x2="32"
                y2="32"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#3B82F6" />
                <stop offset="100%" stopColor="#6366F1" />
              </linearGradient>
            </defs>
            <rect
              x="2"
              y="2"
              width="28"
              height="28"
              rx="8"
              fill="url(#visionai-logo-grad)"
              fillOpacity="0.16"
              stroke="url(#visionai-logo-grad)"
              strokeWidth="1.75"
            />
            <path d="M12.5 10.5L22.5 16L12.5 21.5V10.5Z" fill="#60A5FA" />
          </svg>
          <span className="font-display text-[17px] font-semibold tracking-[-0.02em] text-white">
            VISIONAI
          </span>
        </button>

        {/* Zone 2: Clean precision navigation */}
        <nav className="hidden md:flex items-center gap-1 text-[13px] font-medium">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className={`rounded-lg px-3 py-1.5 whitespace-nowrap shrink-0 transition-colors ${
              activeView === 'home'
                ? 'bg-white/[0.08] text-white'
                : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
            }`}
          >
            Dashboard
          </button>
          <button
            type="button"
            onClick={() => onNavigate('studio', 'text-to-video')}
            className={`rounded-lg px-3 py-1.5 whitespace-nowrap shrink-0 transition-colors ${
              activeView === 'studio'
                ? 'bg-white/[0.08] text-white'
                : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
            }`}
          >
            Studio
          </button>
          <button
            type="button"
            onClick={() => onNavigate('creations')}
            className={`rounded-lg px-3 py-1.5 whitespace-nowrap shrink-0 transition-colors ${
              activeView === 'creations'
                ? 'bg-white/[0.08] text-white'
                : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
            }`}
          >
            Library
          </button>
          <button
            type="button"
            onClick={() => {
              onNavigate('home');
              setTimeout(() => onScrollSection('sample-results'), 80);
            }}
            className="rounded-lg px-3 py-1.5 text-slate-400 hover:bg-white/[0.04] hover:text-slate-100 whitespace-nowrap shrink-0 transition-colors"
          >
            Showcase
          </button>
        </nav>

        {/* Zone 3: Primary Action */}
        <div className="flex items-center gap-2.5 shrink-0">
          {user && (
            <button
              type="button"
              onClick={() => void signOutUser()}
              title={`Signed in as ${user.displayName || user.email || 'User'} — Sign out`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onNavigate('studio', 'text-to-video')}
            className="vision-glow-btn rounded-lg px-3.5 py-1.5 text-xs sm:text-[13px] font-semibold text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            Open Studio
          </button>
        </div>
      </div>

      {/* Mobile compact secondary navigation row */}
      <div className="flex md:hidden items-center justify-around border-t border-indigo-400/10 px-3 py-2 text-xs font-medium text-slate-300">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className={`whitespace-nowrap shrink-0 px-2 py-1 ${activeView === 'home' ? 'text-white font-semibold' : ''}`}
        >
          Home
        </button>
        <button
          type="button"
          onClick={() => onNavigate('studio', 'text-to-video')}
          className={`whitespace-nowrap shrink-0 px-2 py-1 ${activeView === 'studio' ? 'text-white font-semibold' : ''}`}
        >
          Studio
        </button>
        <button
          type="button"
          onClick={() => onNavigate('studio', 'urdu-studio')}
          className="whitespace-nowrap shrink-0 px-2 py-1"
        >
          Urdu
        </button>
        <button
          type="button"
          onClick={() => onNavigate('creations')}
          className={`whitespace-nowrap shrink-0 px-2 py-1 ${activeView === 'creations' ? 'text-white font-semibold' : ''}`}
        >
          Creations
        </button>
      </div>
    </header>
  );
}
