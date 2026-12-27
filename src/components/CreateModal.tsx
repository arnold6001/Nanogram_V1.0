import { useEffect, useState, type ChangeEvent, type FormEvent, type MouseEvent } from 'react';
import { Clapperboard, Clock, FileText, ImagePlus, Sparkles, Tag, Trash2, UploadCloud, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useFirebase } from '../context/FirebaseContext';
import {
  deleteCloudDraft,
  listCloudDrafts,
  saveCloudDraft,
  type CloudDraftRecord,
} from '../lib/firebase';
import {
  addOfflineDraft,
  getOfflineDrafts,
  removeOfflineDraft,
  subscribeOfflineQueue,
  type OfflineDraftItem,
} from '../lib/offlineCache';
import { ChronicleEditor, type ChronicleEditorResult } from './ChronicleEditor';
import {
  applyMentionSelection,
  getActiveMentionQuery,
  MentionDropdown,
  type SearchableUser,
} from './RichText';

export type CreateMode = 'post' | 'chronicle' | 'insight';

interface CreateModalProps {
  initialMode?: CreateMode;
  onClose: () => void;
  onCreated: (mode: CreateMode) => void;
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
  const { firebaseUser, refreshCounts } = useFirebase();
  const [mode, setMode] = useState<CreateMode>(initialMode);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [draftNotice, setDraftNotice] = useState('');
  const [draftBusy, setDraftBusy] = useState(false);
  const [aiCaptionBusy, setAiCaptionBusy] = useState(false);
  const [showDrafts, setShowDrafts] = useState(false);
  const [drafts, setDrafts] = useState<CloudDraftRecord[]>([]);
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineDraftItem[]>(() => getOfflineDrafts());

  // People tagging state (for posts & insights)
  const [tags, setTags] = useState<PendingTag[]>([]);
  const [taggingMode, setTaggingMode] = useState(false);
  const [pendingPin, setPendingPin] = useState<{ x: number; y: number } | null>(null);
  const [tagSearch, setTagSearch] = useState('');

  const mentionQuery = mode === 'chronicle' ? null : getActiveMentionQuery(caption);
  const canUseCloudDrafts = Boolean(firebaseUser?.emailVerified && user);
  const totalDraftsCount = drafts.length + offlineDrafts.length;

  useEffect(() => {
    return subscribeOfflineQueue(() => setOfflineDrafts(getOfflineDrafts()));
  }, []);

  useEffect(() => {
    if (!canUseCloudDrafts || !firebaseUser) {
      setDrafts([]);
      return;
    }
    let cancelled = false;
    listCloudDrafts(firebaseUser.uid)
      .then((rows) => {
        if (!cancelled) setDrafts(rows);
      })
      .catch(() => {
        // ignore if rules/network unavailable
      });
    return () => {
      cancelled = true;
    };
  }, [canUseCloudDrafts, firebaseUser]);

  const handleSaveDraft = async () => {
    if (!caption.trim()) {
      setError('Write a caption first to save a draft.');
      return;
    }
    setDraftBusy(true);
    setError('');
    setDraftNotice('');
    try {
      const online = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (online && user && canUseCloudDrafts) {
        const saved = await saveCloudDraft(user, { mode, caption });
        setDrafts((prev) => [saved, ...prev.filter((d) => d.id !== saved.id)]);
        setDraftNotice('Draft saved to Cloud Firestore.');
        void refreshCounts();
      } else {
        const local = addOfflineDraft({ mode, caption });
        setOfflineDrafts((prev) => [local, ...prev.filter((d) => d.id !== local.id)]);
        setDraftNotice('Saved offline on this device — ready when you reconnect.');
      }
    } catch {
      const local = addOfflineDraft({ mode, caption });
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

  const handleDeleteDraft = async (draftId: string, isOffline = false) => {
    setDraftBusy(true);
    try {
      if (isOffline) {
        removeOfflineDraft(draftId);
        setOfflineDrafts((prev) => prev.filter((d) => d.id !== draftId));
      } else {
        await deleteCloudDraft(draftId);
        setDrafts((prev) => prev.filter((d) => d.id !== draftId));
        void refreshCounts();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete draft.');
    } finally {
      setDraftBusy(false);
    }
  };

  const resetMedia = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl(null);
    setTags([]);
    setPendingPin(null);
    setTaggingMode(false);
    setTagSearch('');
    setError('');
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (!selected) return;
    if (selected.type.startsWith('video/') && mode === 'chronicle') {
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.src = URL.createObjectURL(selected);
      probe.onloadedmetadata = () => {
        URL.revokeObjectURL(probe.src);
        if (probe.duration > 60) {
          setError('Chronicles can be no longer than 60 seconds.');
          setFile(null);
          setPreviewUrl(null);
        }
      };
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(selected);
    setError('');
    setTags([]);
    setPendingPin(null);
    setPreviewUrl(URL.createObjectURL(selected));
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

    const formData = new FormData();
    formData.append('media', result.file);
    formData.append('caption', result.caption.trim());
    formData.append('editorMeta', JSON.stringify(result.editorMeta));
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
      await apiRequest('/api/chronicles', { method: 'POST', body: formData });
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      onCreated('chronicle');
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Select a photo or video file first.');
      return;
    }

    setSubmitting(true);
    setError('');

    const formData = new FormData();
    formData.append('media', file);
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
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      onCreated(mode);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  // Launch full Instagram-style pre-post editor when a Chronicle media file is selected
  if (mode === 'chronicle' && file && previewUrl) {
    return (
      <ChronicleEditor
        file={file}
        previewUrl={previewUrl}
        initialCaption={caption}
        submitting={submitting}
        error={error}
        onCancel={resetMedia}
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
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl ng-surface-alt border ng-border">
          {[
            { id: 'post' as const, label: 'Post', icon: ImagePlus },
            { id: 'chronicle' as const, label: 'Chronicle', icon: Clock },
            { id: 'insight' as const, label: 'Insight', icon: Clapperboard },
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
                }}
                className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px]"
                style={{
                  backgroundColor: active ? 'var(--ng-surface)' : 'transparent',
                  color: active ? 'var(--ng-text)' : 'var(--ng-text-muted)',
                  boxShadow: active ? 'var(--ng-shadow)' : 'none',
                }}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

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
                  <video src={previewUrl} controls={!taggingMode} className="w-full h-full object-cover" />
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
                    resetMedia();
                  }}
                  aria-label="Remove media"
                  className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-black/85"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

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
                accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
                onChange={handleFileChange}
                className="sr-only"
              />
              <div className="py-12 px-6 flex flex-col items-center justify-center gap-2 text-center">
                <UploadCloud className="w-8 h-8 ng-muted" />
                <span className="text-sm font-semibold">
                  {mode === 'chronicle' ? 'Choose photo or video to edit' : 'Choose photo or video'}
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
      </div>
    </div>
  );
}
