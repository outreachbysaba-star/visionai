import { useCallback, useEffect, useState } from 'react';
import { Navbar } from './components/Navbar.tsx';
import { HomePage } from './components/HomePage.tsx';
import { StudioWorkspace } from './components/StudioWorkspace.tsx';
import { CreationsGallery } from './components/CreationsGallery.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import type { AppView, CreationRecord, FeatureId } from './types.ts';
import { fetchAuthJson } from './lib/api.ts';
import { syncCreationMetaToFirestore } from './lib/firebase.ts';

function VisionAiAppShell() {
  const { authReady, user, getFreshToken } = useAuth();
  const [activeView, setActiveView] = useState<AppView>('home');
  const [activeFeature, setActiveFeature] = useState<FeatureId>('text-to-video');
  const [starterPrompt, setStarterPrompt] = useState<string | undefined>(undefined);
  const [starterStyle, setStarterStyle] = useState<string | undefined>(undefined);
  const [starterAspectRatio, setStarterAspectRatio] = useState<'16:9' | '9:16' | '1:1' | undefined>(undefined);
  const [starterDuration, setStarterDuration] = useState<number | undefined>(undefined);
  const [creations, setCreations] = useState<CreationRecord[]>([]);
  const [loadingCreations, setLoadingCreations] = useState(false);

  const loadCreations = useCallback(async () => {
    setLoadingCreations(true);
    try {
      const data = await fetchAuthJson<{ creations?: CreationRecord[] }>(
        '/api/creations',
        getFreshToken
      );
      setCreations(data.creations ?? []);
    } catch {
      // Keep current creations list if initial network poll fails
    } finally {
      setLoadingCreations(false);
    }
  }, [getFreshToken]);

  useEffect(() => {
    if (authReady) {
      void loadCreations();
    }
  }, [authReady, user, loadCreations]);

  const handleNavigate = (view: AppView, feature?: FeatureId) => {
    setActiveView(view);
    if (feature) {
      setActiveFeature(feature);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleLaunchFeature = (
    feature: FeatureId,
    prompt?: string,
    style?: string,
    opts?: { aspectRatio?: '16:9' | '9:16' | '1:1'; duration?: number }
  ) => {
    setStarterPrompt(prompt);
    setStarterStyle(style);
    setStarterAspectRatio(opts?.aspectRatio);
    setStarterDuration(opts?.duration);
    setActiveFeature(feature);
    setActiveView('studio');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleScrollSection = (sectionId: string) => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleCreationSaved = (record: CreationRecord) => {
    setCreations((prev) => [record, ...prev.filter((c) => c.id !== record.id)]);
    if (user) {
      void syncCreationMetaToFirestore(user, record).catch((err) => {
        console.error('Firestore creation metadata sync warning:', err);
      });
    }
  };

  const handleDeleteCreation = async (id: string) => {
    await fetchAuthJson<{ ok?: boolean }>(
      `/api/creations/${encodeURIComponent(id)}`,
      getFreshToken,
      { method: 'DELETE' }
    );
    setCreations((prev) => prev.filter((item) => item.id !== id));
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#05070E] text-slate-100">
      <Navbar
        activeView={activeView}
        onNavigate={handleNavigate}
        onScrollSection={handleScrollSection}
      />

      <main className="flex-1">
        {activeView === 'home' && (
          <HomePage
            onLaunchFeature={handleLaunchFeature}
            onNavigate={handleNavigate}
            creations={creations}
            loadingCreations={loadingCreations}
            onCreationSaved={handleCreationSaved}
          />
        )}

        {activeView === 'studio' && (
          <StudioWorkspace
            activeFeature={activeFeature}
            onSelectFeature={(id) => {
              setStarterPrompt(undefined);
              setStarterStyle(undefined);
              setStarterAspectRatio(undefined);
              setStarterDuration(undefined);
              setActiveFeature(id);
            }}
            starterPrompt={starterPrompt}
            starterStyle={starterStyle}
            starterAspectRatio={starterAspectRatio}
            starterDuration={starterDuration}
            onCreationSaved={handleCreationSaved}
          />
        )}

        {activeView === 'creations' && (
          <CreationsGallery
            creations={creations}
            loading={loadingCreations}
            onDeleteCreation={handleDeleteCreation}
            onCreationImported={handleCreationSaved}
            onStartCreating={() => handleLaunchFeature('text-to-video')}
          />
        )}
      </main>

      <footer className="border-t border-white/[0.06] bg-[#05070E] py-5">
        <div className="mx-auto flex max-w-[1600px] flex-col sm:flex-row items-center justify-between gap-4 px-4 sm:px-6 lg:px-7 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <span className="font-display font-semibold text-slate-300 tracking-tight">VISIONAI</span>
            <span aria-hidden="true">·</span>
            <span>Open-weight AI video, HD image, and 10s voice studio</span>
          </div>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => handleNavigate('studio', 'text-to-video')}
              className="hover:text-slate-200 transition-colors"
            >
              Video Studio
            </button>
            <button
              type="button"
              onClick={() => handleNavigate('studio', 'voice-generator')}
              className="hover:text-slate-200 transition-colors"
            >
              Voice Studio
            </button>
            <button
              type="button"
              onClick={() => handleNavigate('creations')}
              className="hover:text-slate-200 transition-colors"
            >
              Library
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <VisionAiAppShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
