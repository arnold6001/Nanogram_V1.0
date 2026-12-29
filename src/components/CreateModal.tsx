import { useEffect, useState, type ChangeEvent, type FormEvent, type MouseEvent } from 'react';
import { Clapperboard, Clock, FileText, ImagePlus, MapPin, Plus, Sparkles, Tag, Trash2, UploadCloud, Users, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import {
  addOfflineDraft,
  getOfflineDrafts,
  removeOfflineDraft,
  subscribeOfflineQueue,
  type OfflineDraftItem,
} from '../lib/offlineCache';
import { ChronicleEditor, type ChronicleEditorResult } from './ChronicleEditor';
import { ChronicleAlsoShareSheet } from './ChronicleShareSheets';
import { CreateGroupForm } from './CreateGroupModal';
import { VideoTrimmerModal } from './VideoTrimmerModal';
import {
  applyMentionSelection,
  getActiveMentionQuery,
  MentionDropdown,
  type SearchableUser,
} from './RichText';

export type CreateMode = 'post' | 'chronicle' | 'insight' | 'group';

interface CreateModalProps {
  initialMode?: CreateMode;
  onClose: () => void;
  onCreated: (mode: CreateMode, groupId?: number) => void;
}

interface PendingTag {
  userId: number;
  username: string;
  displayName: string;
  x: number;
  y: number;
}

export function CreateModal({ initialMode = 'post', onClose, onCreated }: CreateModalProps) {
  const { user } = useAuth();
  const [mode, setMode] = useState<CreateMode>(initialMode);
  const [mediaSlides, setMediaSlides] = useState<Array<{ file: File; previewUrl: string; kind: 'image' | 'video' }>>([]);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [location, setLocation] = useState('');
  const [caption, setCaption] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const file = mediaSlides[activeSlideIdx]?.file ?? mediaSlides[0]?.file ?? null;
  const previewUrl = mediaSlides[activeSlideIdx]?.previewUrl ?? mediaSlides[0]?.previewUrl ?? null;
  const [draftNotice, setDraftNotice] = useState('');
  const [draftBusy, setDraftBusy] = useState(false);
  const [aiCaptionBusy, setAiCaptionBusy] = useState(false);
  const [showDrafts, setShowDrafts] = useState(false);
  const [drafts, setDrafts] = useState<Array<{ id: string | number; mode: CreateMode; caption: string; updatedAt: number }>>([]);
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineDraftItem[]>(() => getOfflineDrafts());

  // People tagging state (for posts & insights)
  const [tags, setTags] = useState<PendingTag[]>([]);
  const [taggingMode, setTaggingMode] = useState(false);
  const [pendingPin, setPendingPin] = useState<{ x: number; y: number } | null>(null);
  const [tagSearch, setTagSearch] = useState('');

  // 60-second video trimmer & post-publish share sheet for Chronicles
  const [trimSourceFile, setTrimSourceFile] = useState<File | null>(null);
  const [trimRange, setTrimRange] = useState<{ startSec: number; endSec: number } | null>(null);
  const [publishedChronicle, setPublishedChronicle] = useState<{
    id: number;
    mediaUrl: string;
    mediaKind: 'image' | 'video';
    caption: string;
  } | null>(null);

  const mentionQuery = mode === 'chronicle' ? null : getActiveMentionQuery(caption);
  const totalDraftsCount = drafts.length + offlineDrafts.length;

  useEffect(() => {
    return subscribeOfflineQueue(() => setOfflineDrafts(getOfflineDrafts()));
  }, []);

  useEffect(() => {
    if (!user) {
      setDrafts([]);
      return;
    }
    let cancelled = false;
    apiRequest<{ drafts: Array<{ id: number; mode: CreateMode; caption: string; updatedAt: number }> }>('/api/drafts')
      .then((res) => {
        if (!cancelled) setDrafts(res.drafts);
      })
      .catch(() => {
        // ignore if offline
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const handleSaveDraft = async () => {
    if (mode === 'group') return;
    if (!caption.trim()) {
      setError('Write a caption first to save a draft.');
      return;
    }
    const draftMode: 'post' | 'chronicle' | 'insight' = mode;
    setDraftBusy(true);
    setError('');
    setDraftNotice('');
    try {
      const online = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (online && user) {
        const res = await apiRequest<{ draft: { id: number; mode: CreateMode; caption: string; updatedAt: number } }>('/api/drafts', {
          method: 'POST',
          body: { mode: draftMode, caption },
        });
        setDrafts((prev) => [res.draft, ...prev.filter((d) => String(d.id) !== String(res.draft.id))]);
        setDraftNotice('Draft saved permanently in Cloud SQL.');
      } else {
        const local = addOfflineDraft({ mode: draftMode, caption });
        setOfflineDrafts((prev) => [local, ...prev.filter((d) => d.id !== local.id)]);
        setDraftNotice('Saved offline on this device — ready when you reconnect.');
      }
    } catch {
      const local = addOfflineDraft({ mode: draftMode, caption });
      setOfflineDrafts((prev) => [local, ...prev.filter((d) => d.id !== local.id)]);
      setDraftNotice('Saved offline on this device — will sync when online.');
    } finally {
      setDraftBusy(false);
    }
  };

  const handleGenerateAiCaption = async () => {
    if (aiCaptionBusy) return;
    setAiCaptionBusy(true);
    setError('');
    setDraftNotice('');
    try {
      const res = await apiRequest<{ caption: string }>('/api/ai/caption', {
        method: 'POST',
        body: {
          mode,
          topic: caption.trim(),
          tone: 'chill',
        },
      });
      setCaption(res.caption);
      setDraftNotice('Nano AI wrote a caption for you!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nano AI could not write a caption right now.');
    } finally {
      setAiCaptionBusy(false);
    }
  };

  const handleDeleteDraft = async (draftId: string | number, isOffline = false) => {
    setDraftBusy(true);
    try {
      if (isOffline) {
        removeOfflineDraft(String(draftId));
        setOfflineDrafts((prev) => prev.filter((d) => d.id !== String(draftId)));
      } else {
        await apiRequest(`/api/drafts/${draftId}`, { method: 'DELETE' });
        setDrafts((prev) => prev.filter((d) => String(d.id) !== String(draftId)));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete draft.');
    } finally {
      setDraftBusy(false);
    }
  };

  const resetMedia = () => {
    mediaSlides.forEach((slide) => URL.revokeObjectURL(slide.previewUrl));
    setMediaSlides([]);
    setActiveSlideIdx(0);
    setTrimSourceFile(null);
    setTrimRange(null);
    setTags([]);
    setPendingPin(null);
    setTaggingMode(false);
    setTagSearch('');
    setError('');
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    if (selectedFiles.length === 0) return;
    setError('');
    setTags([]);
    setPendingPin(null);
    setTrimRange(null);

    const selected = selectedFiles[0];
    if (selected.type.startsWith('video/') && mode === 'chronicle') {
      const probeUrl = URL.createObjectURL(selected);
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.src = probeUrl;
      probe.onloadedmetadata = () => {
        URL.revokeObjectURL(probeUrl);
        if (Number.isFinite(probe.duration) && probe.duration > 60) {
          setTrimSourceFile(selected);
        } else {
          mediaSlides.forEach((s) => URL.revokeObjectURL(s.previewUrl));
          setMediaSlides([{ file: selected, previewUrl: URL.createObjectURL(selected), kind: 'video' }]);
          setActiveSlideIdx(0);
        }
      };
      probe.onerror = () => {
        URL.revokeObjectURL(probeUrl);
        mediaSlides.forEach((s) => URL.revokeObjectURL(s.previewUrl));
        setMediaSlides([{ file: selected, previewUrl: URL.createObjectURL(selected), kind: 'video' }]);
        setActiveSlideIdx(0);
      };
      return;
    }

    if (mode === 'post') {
      const added = selectedFiles.map((f) => ({
        file: f,
        previewUrl: URL.createObjectURL(f),
        kind: f.type.startsWith('video/') ? ('video' as const) : ('image' as const),
      }));
      setMediaSlides((prev) => {
        const merged = [...prev, ...added].slice(0, 6);
        return merged;
      });
      return;
    }

    mediaSlides.forEach((s) => URL.revokeObjectURL(s.previewUrl));
    setMediaSlides([
      {
        file: selected,
        previewUrl: URL.createObjectURL(selected),
        kind: selected.type.startsWith('video/') ? 'video' : 'image',
      },
    ]);
    setActiveSlideIdx(0);
  };

  const handlePreviewTap = (e: MouseEvent<HTMLDivElement>) => {
    if (mode === 'chronicle' || !taggingMode) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.min(0.96, Math.max(0.04, (e.clientX - rect.left) / rect.width));
    const y = Math.min(0.96, Math.max(0.04, (e.clientY - rect.top) / rect.height));
    setPendingPin({ x, y });
    setTagSearch('');
  };

  const handleAddTagUser = (user: SearchableUser) => {
    const coords = pendingPin ?? { x: 0.5, y: 0.5 };
    setTags((prev) => {
      const filtered = prev.filter((item) => item.userId !== user.id);
      return [
        ...filtered,
        {
          userId: user.id,
          username: user.username,
          displayName: user.displayName,
          x: coords.x,
          y: coords.y,
        },
      ].slice(0, 15);
    });
    setPendingPin(null);
    setTagSearch('');
  };

  const handlePublishChronicle = async (result: ChronicleEditorResult) => {
    setSubmitting(true);
    setError('');

    const metaWithTrim = trimRange
      ? { ...result.editorMeta, trimStartSec: trimRange.startSec, trimEndSec: trimRange.endSec }
      : result.editorMeta;

    const formData = new FormData();
    formData.append('media', result.file);
    formData.append('caption', result.caption.trim());
    formData.append('editorMeta', JSON.stringify(metaWithTrim));
    formData.append('audience', result.audience);

    if (result.poll) {
      formData.append('poll', JSON.stringify(result.poll));
    }

    if (result.music?.audioUrl) {
      formData.append('audioUrl', result.music.audioUrl);
      formData.append('audioTitle', result.music.trackTitle);
      formData.append('audioArtist', result.music.artist);
    }

    try {
      const res = await apiRequest<{
        chronicle?: { id: number; mediaUrl: string; mediaKind: 'image' | 'video'; caption: string };
      }>('/api/chronicles', { method: 'POST', body: formData });
      mediaSlides.forEach((s) => URL.revokeObjectURL(s.previewUrl));
      if (result.crosspostEcho) {
        void apiRequest('/api/echoes', {
          method: 'POST',
          body: {
            body: result.caption.trim() || 'Shared a new Chronicle on Nanogram!',
            topic: 'Daily vibe',
          },
        }).catch(() => {
          // Best-effort crosspost; Chronicle itself succeeded
        });
      }
      onCreated('chronicle');
      if (res.chronicle?.id) {
        setPublishedChronicle({
          id: res.chronicle.id,
          mediaUrl: res.chronicle.mediaUrl,
          mediaKind: res.chronicle.mediaKind,
          caption: res.chronicle.caption || result.caption.trim(),
        });
      } else {
        onClose();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (mediaSlides.length === 0) {
      setError('Select a photo or video file first.');
      return;
    }

    setSubmitting(true);
    setError('');

    const formData = new FormData();
    if (mode === 'post') {
      mediaSlides.slice(0, 6).forEach((slide) => formData.append('media', slide.file));
      if (location.trim()) {
        formData.append('location', location.trim());
      }
    } else {
      formData.append('media', mediaSlides[0].file);
    }
    formData.append('caption', caption.trim());
    if (tags.length > 0) {
      formData.append(
        'taggedUsers',
        JSON.stringify(
          tags.map((tag) => ({
            userId: tag.userId,
            x: tag.x,
            y: tag.y,
          }))
        )
      );
    }

    const endpoint = mode === 'post' ? '/api/posts' : '/api/insights';

    try {
      await apiRequest(endpoint, { method: 'POST', body: formData });
      mediaSlides.forEach((s) => URL.revokeObjectURL(s.previewUrl));
      onCreated(mode);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  // Post-publish "Also share to" sheet for Chronicles
  if (publishedChronicle) {
    return (
      <ChronicleAlsoShareSheet
        chronicleId={publishedChronicle.id}
        mediaUrl={publishedChronicle.mediaUrl}
        mediaKind={publishedChronicle.mediaKind}
        caption={publishedChronicle.caption}
        onDone={() => {
          setPublishedChronicle(null);
          onClose();
        }}
      />
    );
  }

  // Open 60-second video trimmer when a long video is chosen for a Chronicle
  if (trimSourceFile) {
    return (
      <VideoTrimmerModal
        file={trimSourceFile}
        maxDurationSec={60}
        onCancel={() => {
          setTrimSourceFile(null);
          setDraftNotice('Trim cancelled — pick a shorter clip or try again.');
        }}
        onTrimComplete={({ file: trimmedFile, startSec, endSec, wasEncoded }) => {
          mediaSlides.forEach((s) => URL.revokeObjectURL(s.previewUrl));
          setTrimSourceFile(null);
          setMediaSlides([{ file: trimmedFile, previewUrl: URL.createObjectURL(trimmedFile), kind: 'video' }]);
          setActiveSlideIdx(0);
          setTrimRange(wasEncoded ? null : { startSec, endSec });
          setDraftNotice(`Ready! Clip trimmed to ${Math.round(endSec - startSec)}s for your Chronicle.`);
        }}
      />
    );
  }

  // Launch full Nanogram pre-post editor when a Chronicle media file is selected
  if (mode === 'chronicle' && file && previewUrl) {
    return (
      <ChronicleEditor
        file={file}
        previewUrl={previewUrl}
        initialCaption={caption}
        submitting={submitting}
        error={error}
        onCancel={resetMedia}
        onTrimVideo={file.type.startsWith('video/') ? () => setTrimSourceFile(file) : undefined}
        onPublish={handlePublishChronicle}
      />
    );
  }

  const isVideo = file?.type.startsWith('video/');

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg ng-surface border rounded-t-3xl sm:rounded-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">Share something new</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close creator"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl ng-muted hover:opacity-80"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Segmented Control */}
        <div className="grid grid-cols-4 gap-1 p-1 rounded-xl ng-surface-alt border ng-border">
          {[
            { id: 'post' as const, label: 'Post', icon: ImagePlus },
            { id: 'chronicle' as const, label: 'Chronicle', icon: Clock },
            { id: 'insight' as const, label: 'Insight', icon: Clapperboard },
            { id: 'group' as const, label: 'Group', icon: Users },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMode(tab.id);
                  setTaggingMode(false);
                  setPendingPin(null);
                  setShowDrafts(false);
                }}
                className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px]"
                style={{
                  backgroundColor: active ? 'var(--ng-surface)' : 'transparent',
                  color: active ? 'var(--ng-text)' : 'var(--ng-text-muted)',
                  boxShadow: active ? 'var(--ng-shadow)' : 'none',
                }}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {mode === 'group' ? (
          <CreateGroupForm
            embedded
            onCancel={() => setMode('post')}
            onCreated={(group) => {
              onCreated('group', group.id);
              onClose();
            }}
          />
        ) : (
        <>
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs ng-muted">
            {mode === 'post' && 'Photos or videos published to the main feed. Tap the image to tag people or type @ to mention.'}
            {mode === 'chronicle' && 'Pick a photo or video to open the full Chronicle editor with filters, text, drawing, stickers, polls, and music.'}
            {mode === 'insight' && 'Full-height vertical video or visual clip featured in the Insights tab.'}
          </p>
          <button
            type="button"
            onClick={() => setShowDrafts((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border ng-border ng-surface-alt text-[11px] font-semibold shrink-0 hover:opacity-85"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Drafts ({totalDraftsCount})</span>
          </button>
        </div>

        {showDrafts && (
          <div className="p-3 rounded-xl border ng-border ng-surface-alt space-y-2 max-h-48 overflow-y-auto">
            {totalDraftsCount === 0 ? (
              <p className="text-xs ng-muted text-center py-2">
                No saved drafts yet. Drafts save offline too when mobile data is off.
              </p>
            ) : (
              <>
                {offlineDrafts.map((draft) => (
                  <div
                    key={draft.id}
                    className="flex items-start justify-between gap-2 p-2.5 rounded-lg ng-surface border ng-border"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMode(draft.mode);
                        setCaption(draft.caption);
                        setShowDrafts(false);
                        setDraftNotice('Loaded offline draft.');
                      }}
                      className="text-left flex-1 min-w-0"
                    >
                      <div className="text-[10px] font-semibold uppercase tracking-wide ng-muted">
                        {draft.mode} · Saved on device
                      </div>
                      <div className="text-xs truncate">{draft.caption || '(empty caption)'}</div>
                    </button>
                    <button
                      type="button"
                      disabled={draftBusy}
                      onClick={() => void handleDeleteDraft(draft.id, true)}
                      aria-label="Delete offline draft"
                      className="p-1.5 rounded-lg ng-muted hover:opacity-100 shrink-0"
                      style={{ color: 'var(--ng-danger)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                {drafts.map((draft) => (
                  <div
                    key={draft.id}
                    className="flex items-start justify-between gap-2 p-2.5 rounded-lg ng-surface border ng-border"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMode(draft.mode);
                        setCaption(draft.caption);
                        setShowDrafts(false);
                        setDraftNotice('Loaded cloud draft.');
                      }}
                      className="text-left flex-1 min-w-0"
                    >
                      <div className="text-[10px] font-semibold uppercase tracking-wide ng-muted">
                        {draft.mode} · Cloud
                      </div>
                      <div className="text-xs truncate">{draft.caption || '(empty caption)'}</div>
                    </button>
                    <button
                      type="button"
                      disabled={draftBusy}
                      onClick={() => void handleDeleteDraft(draft.id, false)}
                      aria-label="Delete draft"
                      className="p-1.5 rounded-lg ng-muted hover:opacity-100 shrink-0"
                      style={{ color: 'var(--ng-danger)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {previewUrl ? (
            <div className="space-y-2">
              <div
                onClick={handlePreviewTap}
                className={`w-full rounded-2xl border ng-border overflow-hidden relative select-none ${
                  mode === 'insight' ? 'aspect-[4/5] max-h-[340px]' : 'aspect-[4/3] max-h-[300px]'
                } ${taggingMode ? 'cursor-crosshair' : ''} bg-black/10`}
              >
                {isVideo ? (
                  <video src={previewUrl} controls={!taggingMode} className="w-full h-full object-contain bg-black" />
                ) : (
                  <img src={previewUrl} alt="Upload preview" className="w-full h-full object-cover" />
                )}

                {/* Existing tag pins */}
                {tags.map((tag) => (
                  <button
                    key={tag.userId}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setTags((prev) => prev.filter((item) => item.userId !== tag.userId));
                    }}
                    title={`Remove @${tag.username}`}
                    className="absolute -translate-x-1/2 -translate-y-1/2 px-2.5 py-1 rounded-lg bg-black/80 text-white text-[11px] font-semibold flex items-center gap-1 shadow-lg hover:bg-red-600/90"
                    style={{ left: `${tag.x * 100}%`, top: `${tag.y * 100}%` }}
                  >
                    <span>@{tag.username}</span>
                    <X className="w-3 h-3" />
                  </button>
                ))}

                {/* Active pending pin */}
                {pendingPin && (
                  <span
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 border-white bg-[#0095f6] shadow-lg animate-pulse"
                    style={{ left: `${pendingPin.x * 100}%`, top: `${pendingPin.y * 100}%` }}
                  />
                )}

                {taggingMode && (
                  <div className="pointer-events-none absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-black/70 text-white text-[11px] font-medium">
                    Tap anywhere on the media to drop a tag pin
                  </div>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (mode === 'post' && mediaSlides.length > 1) {
                      const target = mediaSlides[activeSlideIdx];
                      if (target) URL.revokeObjectURL(target.previewUrl);
                      setMediaSlides((prev) => prev.filter((_, idx) => idx !== activeSlideIdx));
                      setActiveSlideIdx((idx) => Math.max(0, idx - 1));
                    } else {
                      resetMedia();
                    }
                  }}
                  aria-label="Remove media"
                  className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-black/85"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* FrameStack Multi-slide strip (Post mode) */}
              {mode === 'post' && (
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
                  {mediaSlides.map((slide, idx) => (
                    <button
                      key={slide.previewUrl}
                      type="button"
                      onClick={() => setActiveSlideIdx(idx)}
                      className={`relative w-12 h-12 rounded-xl overflow-hidden shrink-0 border-2 transition-all ${
                        idx === activeSlideIdx ? 'border-[#0095f6]' : 'border-transparent opacity-70'
                      }`}
                    >
                      {slide.kind === 'video' ? (
                        <video src={slide.previewUrl} muted className="w-full h-full object-cover" />
                      ) : (
                        <img src={slide.previewUrl} alt={`Slide ${idx + 1}`} className="w-full h-full object-cover" />
                      )}
                      <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/70 text-[9px] text-white font-mono-num">
                        {idx + 1}
                      </span>
                    </button>
                  ))}
                  {mediaSlides.length < 6 && (
                    <label className="w-12 h-12 rounded-xl border border-dashed ng-border ng-surface-alt flex flex-col items-center justify-center cursor-pointer shrink-0 hover:opacity-85">
                      <input
                        type="file"
                        multiple
                        accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
                        onChange={handleFileChange}
                        className="sr-only"
                      />
                      <Plus className="w-4 h-4 ng-muted" />
                      <span className="text-[9px] ng-muted">{mediaSlides.length}/6</span>
                    </label>
                  )}
                </div>
              )}

              {/* People tagging toolbar */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next = !taggingMode;
                    setTaggingMode(next);
                    if (!next) {
                      setPendingPin(null);
                      setTagSearch('');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors"
                  style={{
                    backgroundColor: taggingMode ? 'var(--ng-brand-blue)' : 'var(--ng-surface-alt)',
                    color: taggingMode ? '#ffffff' : 'var(--ng-text)',
                    borderColor: taggingMode ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                  }}
                >
                  <Tag className="w-3.5 h-3.5" />
                  <span>{taggingMode ? 'Done tagging' : 'Tag people'}</span>
                </button>

                {tags.map((tag) => (
                  <span
                    key={tag.userId}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border ng-border ng-surface-alt"
                  >
                    @{tag.username}
                    <button
                      type="button"
                      onClick={() => setTags((prev) => prev.filter((item) => item.userId !== tag.userId))}
                      aria-label={`Remove tag @${tag.username}`}
                      className="ng-muted hover:opacity-100"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>

              {/* Tag user search popover */}
              {(pendingPin || taggingMode) && (
                <div className="space-y-1.5 p-3 rounded-xl border ng-border ng-surface-alt">
                  <div className="flex items-center justify-between text-[11px] ng-muted">
                    <span>
                      {pendingPin
                        ? 'Search who to tag at this pin'
                        : 'Search a member (or tap the photo first to place the pin)'}
                    </span>
                    {pendingPin && (
                      <button
                        type="button"
                        onClick={() => setPendingPin(null)}
                        className="font-semibold hover:opacity-80"
                      >
                        Cancel pin
                      </button>
                    )}
                  </div>
                  <input
                    type="search"
                    value={tagSearch}
                    onChange={(e) => setTagSearch(e.target.value)}
                    placeholder="Search username or name..."
                    className="w-full px-3 py-2 rounded-lg border ng-border ng-surface text-xs outline-none"
                    style={{ color: 'var(--ng-text)' }}
                  />
                  <MentionDropdown query={tagSearch} onSelect={handleAddTagUser} />
                </div>
              )}
            </div>
          ) : (
            <label
              className="block rounded-2xl border border-dashed ng-border overflow-hidden cursor-pointer relative"
              style={{ backgroundColor: 'var(--ng-surface-alt)' }}
            >
              <input
                type="file"
                multiple={mode === 'post'}
                accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
                onChange={handleFileChange}
                className="sr-only"
              />
              <div className="py-12 px-6 flex flex-col items-center justify-center gap-2 text-center">
                <UploadCloud className="w-8 h-8 ng-muted" />
                <span className="text-sm font-semibold">
                  {mode === 'chronicle'
                    ? 'Choose photo or video to edit'
                    : mode === 'post'
                      ? 'Choose photo, video, or FrameStack (up to 6)'
                      : 'Choose photo or video'}
                </span>
                <span className="text-xs ng-muted">JPG, PNG, WEBP, GIF, MP4, WEBM, or MOV</span>
              </div>
            </label>
          )}

          {/* Quick caption templates + Nano AI writer */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <button
              type="button"
              disabled={aiCaptionBusy}
              onClick={() => void handleGenerateAiCaption()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--ng-brand-blue)',
                color: '#ffffff',
              }}
            >
              <Sparkles className={`w-3 h-3 ${aiCaptionBusy ? 'animate-pulse' : ''}`} />
              <span>{aiCaptionBusy ? 'Writing...' : 'Write with Nano AI'}</span>
            </button>
            {[
              { label: 'Daily vibe', text: 'Current mood and daily vibe ✨ #dailyvibe' },
              { label: 'Now playing', text: 'This track has been on repeat all day 🎧 #nowplaying' },
              { label: 'Throwback', text: 'Taking it back to a favorite moment 📸 #throwback' },
              { label: 'Grateful', text: 'Small wins and good energy today 🙌 #grateful' },
            ].map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                onClick={() => setCaption((prev) => (prev.trim() ? `${prev.trim()} ${tpl.text}` : tpl.text).slice(0, 600))}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium border ng-border ng-surface-alt shrink-0 hover:opacity-80 transition-opacity"
                style={{ color: 'var(--ng-text-muted)' }}
              >
                + {tpl.label}
              </button>
            ))}
          </div>

          {/* Caption with @mention autocomplete */}
          <div className="space-y-1.5 relative">
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              rows={3}
              maxLength={600}
              placeholder="Write a caption... Use @username to mention or #hashtag"
              className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none resize-none"
              style={{ color: 'var(--ng-text)' }}
            />
            {mentionQuery !== null && (
              <MentionDropdown
                query={mentionQuery}
                onSelect={(selected) => setCaption((prev) => applyMentionSelection(prev, selected.username))}
              />
            )}
          </div>

          {mode === 'post' && (
            <div className="relative">
              <MapPin className="w-4 h-4 ng-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                maxLength={80}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Add location (optional)"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-xs outline-none min-h-[40px]"
                style={{ color: 'var(--ng-text)' }}
              />
            </div>
          )}

          {draftNotice && (
            <p className="text-xs px-3 py-2 rounded-lg" style={{ color: 'var(--ng-brand-blue)', backgroundColor: 'var(--ng-surface-alt)' }}>
              {draftNotice}
            </p>
          )}

          {error && (
            <p className="text-xs px-3 py-2 rounded-lg" style={{ color: 'var(--ng-danger)', backgroundColor: 'var(--ng-danger-bg)' }}>
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={draftBusy || !caption.trim()}
              onClick={() => void handleSaveDraft()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold border ng-border ng-surface-alt disabled:opacity-45 min-h-[44px]"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{draftBusy ? 'Saving...' : 'Save draft'}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold border ng-border min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !file}
                className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-45 min-h-[44px]"
              >
                {submitting ? 'Publishing...' : `Publish ${mode === 'post' ? 'Post' : 'Insight'}`}
              </button>
            </div>
          </div>
        </form>
        </>
        )}
      </div>
    </div>
  );
}
