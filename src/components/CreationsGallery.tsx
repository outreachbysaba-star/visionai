import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Download,
  Eye,
  FileAudio,
  Film,
  Loader2,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { fetchCreationResponse, triggerVerifiedDownload } from '../lib/api.ts';
import {
  STUDIO_FEATURES,
  containsUrduScript,
  type CreationRecord,
  type FeatureId,
} from '../types.ts';
import { MediaPreviewPlayer } from './MediaPreviewPlayer.tsx';
import { PlayableImage, PlayableVideo } from './PlayableMedia.tsx';

interface CreationsGalleryProps {
  creations: CreationRecord[];
  loading: boolean;
  onDeleteCreation: (id: string) => Promise<void>;
  onCreationImported: (record: CreationRecord) => void;
  onStartCreating: () => void;
}

export function CreationsGallery({
  creations,
  loading,
  onDeleteCreation,
  onCreationImported,
  onStartCreating,
}: CreationsGalleryProps) {
  const { getFreshToken } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | FeatureId>('all');
  const [previewItem, setPreviewItem] = useState<CreationRecord | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Import Hugging Face Space output modal state
  const [showImport, setShowImport] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importTitle, setImportTitle] = useState('');
  const [importPrompt, setImportPrompt] = useState('');
  const [importFeature, setImportFeature] = useState<FeatureId>('text-to-video');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return creations.filter((item) => {
      const matchesType = filterType === 'all' || item.type === filterType;
      const matchesQuery =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.prompt.toLowerCase().includes(q);
      return matchesType && matchesQuery;
    });
  }, [creations, filterType, searchQuery]);

  const handleConfirmDelete = async (id: string) => {
    setDeletingId(id);
    setActionError(null);
    try {
      await onDeleteCreation(id);
      if (previewItem?.id === id) {
        setPreviewItem(null);
      }
      setConfirmDeleteId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delete creation.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleDownload = async (item: CreationRecord) => {
    setDownloadingId(item.id);
    setActionError(null);
    try {
      await triggerVerifiedDownload(item.mediaUrl, item.filename, getFreshToken);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to download media file.'
      );
    } finally {
      setDownloadingId(null);
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile) {
      setImportError('Please choose an MP4, WebM, MOV, PNG, JPG, or WebP file.');
      return;
    }
    setImporting(true);
    setImportError(null);
    try {
      const form = new FormData();
      form.append('file', importFile);
      form.append('featureType', importFeature);
      if (importTitle.trim()) form.append('title', importTitle.trim());
      if (importPrompt.trim()) form.append('prompt', importPrompt.trim());

      const res = await fetchCreationResponse<{ creation: CreationRecord }>(
        '/api/creations/import',
        getFreshToken,
        {
          method: 'POST',
          body: form,
        }
      );

      onCreationImported(res.creation);
      setPreviewItem(res.creation);
      setShowImport(false);
      setImportFile(null);
      setImportTitle('');
      setImportPrompt('');
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Unable to import media file.'
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-10 sm:px-6 lg:px-8 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-blue-300 mb-1.5">Saved Library</p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
            My Creations
          </h1>
          <p className="text-sm text-slate-300 mt-1">
            Preview, download MP4/WAV/PNG files, or import outputs generated on Hugging Face ZeroGPU Spaces.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full md:w-auto">
          <button
            type="button"
            onClick={() => {
              setImportError(null);
              setShowImport((prev) => !prev);
            }}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-indigo-400/25 bg-[#0E1535] px-4 py-2.5 text-xs sm:text-sm font-medium text-blue-200 hover:border-blue-400/45 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="h-4 w-4 text-blue-400" />
            Import Hugging Face Media
          </button>

          <div className="relative w-full sm:w-64">
            <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search creations..."
              className="w-full rounded-xl border border-indigo-400/20 bg-[#0A1026] pl-10 pr-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Import Downloaded Hugging Face Space Media Panel */}
      {showImport && (
        <form
          onSubmit={handleImportSubmit}
          className="rounded-2xl border border-blue-400/30 bg-[#0B122C] p-6 space-y-4"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-white">
                Import Media from Hugging Face Space
              </h2>
              <p className="text-xs sm:text-sm text-slate-300 mt-0.5">
                If you generated a video or image directly on a Hugging Face Space using your own HF browser session, upload the downloaded MP4/PNG/WebP here to save and manage it in VISIONAI.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowImport(false)}
              aria-label="Close import panel"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Media File (MP4, WebM, MOV, PNG, JPG, WebP)
              </label>
              <label className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-indigo-400/35 bg-[#06091A] px-3 py-2.5 text-xs text-slate-200 cursor-pointer hover:border-blue-400">
                <Upload className="h-4 w-4 text-blue-400 shrink-0" />
                <span className="truncate">
                  {importFile ? importFile.name : 'Choose downloaded file...'}
                </span>
                <input
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => setImportFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Category
              </label>
              <select
                value={importFeature}
                onChange={(e) => setImportFeature(e.target.value as FeatureId)}
                className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white"
              >
                <option value="text-to-video">Text to Video</option>
                <option value="image-to-video">Image to Video</option>
                <option value="talking-avatar">AI Talking Avatar</option>
                <option value="story-to-video">Story to Video</option>
                <option value="text-to-image">Text to Image</option>
                <option value="urdu-studio">Urdu Studio</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Title (Optional)
              </label>
              <input
                type="text"
                value={importTitle}
                onChange={(e) => setImportTitle(e.target.value)}
                placeholder="e.g. LTX Rain Courtyard Clip"
                className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white placeholder-slate-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Prompt / Notes (Optional)
            </label>
            <input
              type="text"
              value={importPrompt}
              onChange={(e) => setImportPrompt(e.target.value)}
              placeholder="Prompt used on Hugging Face ZeroGPU Space..."
              className="w-full rounded-lg border border-indigo-400/25 bg-[#06091A] px-3 py-2.5 text-sm text-white placeholder-slate-500"
            />
          </div>

          {importError && (
            <p className="text-xs text-rose-300">{importError}</p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="rounded-lg border border-slate-600 px-4 py-2 text-xs font-medium text-slate-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={importing}
              className="vision-glow-btn inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
            >
              {importing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Importing & Verifying...
                </>
              ) : (
                <>Save to My Creations</>
              )}
            </button>
          </div>
        </form>
      )}

      {/* Category Filter Buttons */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setFilterType('all')}
          className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
            filterType === 'all'
              ? 'bg-blue-600 text-white'
              : 'border border-indigo-400/20 bg-[#0A1026] text-slate-300 hover:text-white'
          }`}
        >
          All ({creations.length})
        </button>
        {STUDIO_FEATURES.map((feat) => (
          <button
            key={feat.id}
            type="button"
            onClick={() => setFilterType(feat.id)}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              filterType === feat.id
                ? 'bg-blue-600 text-white'
                : 'border border-indigo-400/20 bg-[#0A1026] text-slate-300 hover:text-white'
            }`}
          >
            {feat.title}
          </button>
        ))}
      </div>

      {/* Action error display */}
      {actionError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-950/40 p-4 flex items-center gap-3 text-sm text-rose-100"
        >
          <AlertCircle className="h-5 w-5 text-rose-400 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Loading / Empty / Grid States */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-64 rounded-xl border border-indigo-400/15 bg-[#0C122B] animate-pulse"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-indigo-400/15 bg-[#0B1128] p-12 text-center space-y-4">
          <Film className="h-10 w-10 text-blue-400 mx-auto" />
          <div className="space-y-1">
            <h2 className="font-display text-xl font-semibold text-white">
              {creations.length === 0 ? 'No creations saved yet' : 'No matching creations found'}
            </h2>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              {creations.length === 0
                ? 'Generate your first AI video, talking avatar, image, or 10-second voice clip in the studio, or import an output from Hugging Face Spaces.'
                : 'Try clearing your search filter or selecting All categories.'}
            </p>
          </div>
          {creations.length === 0 && (
            <button
              type="button"
              onClick={onStartCreating}
              className="vision-glow-btn rounded-xl px-5 py-2.5 text-sm font-semibold text-white"
            >
              Create First Output
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filtered.map((item) => {
            const featureLabel =
              STUDIO_FEATURES.find((f) => f.id === item.type)?.title ?? item.type;
            const dateStr = new Date(item.createdAt).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
            });
            const extLabel =
              item.mediaKind === 'image'
                ? 'PNG'
                : item.mediaKind === 'video'
                  ? 'MP4'
                  : 'WAV';

            return (
              <div
                key={item.id}
                className="rounded-xl border border-indigo-400/15 bg-[#0C122B] overflow-hidden flex flex-col justify-between"
              >
                <div>
                  <div className="relative bg-black h-48 flex items-center justify-center overflow-hidden">
                    {item.mediaKind === 'video' ? (
                      <PlayableVideo
                        src={item.mediaUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="h-full w-full object-cover"
                      />
                    ) : item.mediaKind === 'image' ? (
                      <PlayableImage
                        src={item.mediaUrl}
                        alt={item.title}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center gap-2 text-blue-300">
                        <FileAudio className="h-10 w-10" />
                        <span className="font-mono-tabular text-xs text-slate-300">
                          {item.duration.toFixed(2)}s Studio WAV
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setPreviewItem(item)}
                      className="absolute inset-0 bg-black/25 opacity-0 hover:opacity-100 transition-opacity flex items-center justify-center"
                      aria-label={`Preview ${item.title}`}
                    >
                      <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#06091A]/90 border border-white/20 px-3.5 py-2 text-xs font-semibold text-white">
                        <Eye className="h-3.5 w-3.5" />
                        Preview
                      </span>
                    </button>
                  </div>

                  <div className="p-4 space-y-2">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <span>{featureLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular text-blue-300">
                        {item.mediaKind === 'image' ? 'HD PNG' : `${item.duration.toFixed(2)}s`}
                      </span>
                      {item.aspectRatio && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{item.aspectRatio}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{dateStr}</span>
                    </div>

                    <h3 className="font-display text-base font-semibold text-white truncate">
                      {item.title}
                    </h3>

                    <p
                      dir={containsUrduScript(item.prompt) ? 'rtl' : 'ltr'}
                      className={`text-xs text-slate-300 line-clamp-2 ${
                        containsUrduScript(item.prompt) ? 'font-urdu text-sm' : ''
                      }`}
                    >
                      {item.prompt}
                    </p>
                  </div>
                </div>

                <div className="border-t border-indigo-400/15 px-4 py-3 flex items-center justify-between gap-2 bg-[#090E22]">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewItem(item)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/20 bg-[#121A3B] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1A2552] transition-colors"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Preview
                    </button>
                    <button
                      type="button"
                      disabled={downloadingId === item.id}
                      onClick={() => void handleDownload(item)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/20 bg-[#121A3B] px-3 py-1.5 text-xs font-medium text-blue-200 hover:bg-[#1A2552] transition-colors disabled:opacity-60"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {downloadingId === item.id ? '...' : extLabel}
                    </button>
                  </div>

                  {confirmDeleteId === item.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={deletingId === item.id}
                        onClick={() => handleConfirmDelete(item.id)}
                        className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
                      >
                        {deletingId === item.id ? '...' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-slate-600 px-2 py-1.5 text-xs text-slate-300 hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(item.id)}
                      aria-label={`Delete ${item.title}`}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300 transition-colors"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Preview Modal */}
      {previewItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl border border-indigo-400/25 bg-[#080D20] shadow-2xl">
            <div className="flex items-center justify-between border-b border-indigo-400/15 px-5 py-3.5">
              <h3 className="font-display text-base font-semibold text-white truncate">
                {previewItem.title}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                aria-label="Close preview"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-4">
              <MediaPreviewPlayer
                creation={previewItem}
                onVoicedCreation={(voiced) => {
                  setPreviewItem(voiced);
                  onCreationImported(voiced);
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
