import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Clapperboard, Clock, ImagePlus, Music, UploadCloud, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { publishFirebaseStory, uploadFirebaseStoryMedia } from '../lib/firebaseStories';

export type CreateMode = 'post' | 'chronicle' | 'insight';

interface CreateModalProps {
  initialMode?: CreateMode;
  onClose: () => void;
  onCreated: (mode: CreateMode) => void;
}

export function CreateModal({ initialMode = 'post', onClose, onCreated }: CreateModalProps) {
  const { user } = useAuth();
  const [mode, setMode] = useState<CreateMode>(initialMode);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [musicQuery, setMusicQuery] = useState('');
  const [musicResults, setMusicResults] = useState<Array<{
    trackName: string;
    artistName: string;
    previewUrl: string;
  }>>([]);
  const [selectedMusic, setSelectedMusic] = useState<{
    trackTitle: string;
    artist: string;
    audioUrl: string;
    startTime: number;
  } | null>(null);
  const [musicBusy, setMusicBusy] = useState(false);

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
    setFile(selected);
    setError('');
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(URL.createObjectURL(selected));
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

    const endpoint =
      mode === 'post' ? '/api/posts' : mode === 'chronicle' ? '/api/chronicles' : '/api/insights';

    try {
      const created = await apiRequest<{
        chronicle?: {
          id: number;
          mediaUrl: string;
          mediaKind: 'image' | 'video';
        };
      }>(endpoint, { method: 'POST', body: formData });
      if (mode === 'chronicle' && user) {
        const uploaded = created.chronicle
          ? await uploadFirebaseStoryMedia(user.id, file).catch(() => ({
              mediaUrl: created.chronicle!.mediaUrl,
              mediaType: created.chronicle!.mediaKind,
            }))
          : null;
        await publishFirebaseStory({
          storyId: created.chronicle ? String(created.chronicle.id) : undefined,
          userId: user.id,
          username: user.username,
          userAvatar: user.avatarUrl,
          mediaUrl: uploaded?.mediaUrl ?? '',
          mediaType: uploaded?.mediaType ?? 'image',
          captionOverlay: caption.trim(),
          music: selectedMusic,
        });
      }
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      onCreated(mode);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const searchMusic = async () => {
    const query = musicQuery.trim();
    if (!query) return;
    setMusicBusy(true);
    setError('');
    try {
      const response = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=8`);
      if (!response.ok) throw new Error('Music search is unavailable.');
      const data = await response.json() as {
        results: Array<{ trackName: string; artistName: string; previewUrl?: string }>;
      };
      setMusicResults(data.results
        .filter((item) => Boolean(item.previewUrl))
        .map((item) => ({
          trackName: item.trackName,
          artistName: item.artistName,
          previewUrl: item.previewUrl!,
        })));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setMusicBusy(false);
    }
  };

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
                onClick={() => setMode(tab.id)}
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

        <p className="text-xs ng-muted">
          {mode === 'post' && 'Photos or videos published to the main chronological feed.'}
          {mode === 'chronicle' && 'A short moment that automatically expires and hides after 24 hours.'}
          {mode === 'insight' && 'Full-height vertical video or visual clip featured in the Insights tab.'}
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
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
            {previewUrl ? (
              <div className={`w-full ${mode === 'insight' || mode === 'chronicle' ? 'aspect-[4/5] max-h-[340px]' : 'aspect-[4/3] max-h-[300px]'} bg-black/10`}>
                {isVideo ? (
                  <video src={previewUrl} controls className="w-full h-full object-cover" />
                ) : (
                  <img src={previewUrl} alt="Upload preview" className="w-full h-full object-cover" />
                )}
              </div>
            ) : (
              <div className="py-12 px-6 flex flex-col items-center justify-center gap-2 text-center">
                <UploadCloud className="w-8 h-8 ng-muted" />
                <span className="text-sm font-semibold">Choose photo or video</span>
                <span className="text-xs ng-muted">JPG, PNG, WEBP, GIF, MP4, WEBM, or MOV</span>
              </div>
            )}
          </label>

          <textarea
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            rows={3}
            maxLength={mode === 'chronicle' ? 200 : 600}
            placeholder={
              mode === 'chronicle'
                ? 'Add a brief note for your Chronicle...'
                : 'Write a caption...'
            }
            className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none resize-none"
            style={{ color: 'var(--ng-text)' }}
          />

          {mode === 'chronicle' && (
            <div className="space-y-2 rounded-2xl border ng-border p-3 ng-surface-alt">
              <div className="flex items-center gap-2">
                <Music className="w-4 h-4 ng-muted" />
                <span className="text-xs font-semibold">Add music</span>
              </div>
              <div className="flex gap-2">
                <input
                  type="search"
                  value={musicQuery}
                  onChange={(event) => setMusicQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void searchMusic();
                    }
                  }}
                  placeholder="Search iTunes songs..."
                  className="flex-1 px-3 py-2 rounded-xl border ng-border ng-surface text-sm outline-none"
                  style={{ color: 'var(--ng-text)' }}
                />
                <button
                  type="button"
                  onClick={() => void searchMusic()}
                  disabled={musicBusy || !musicQuery.trim()}
                  className="px-3 py-2 rounded-xl ng-btn-primary text-xs font-semibold disabled:opacity-40"
                >
                  {musicBusy ? '...' : 'Search'}
                </button>
              </div>
              {selectedMusic && (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate">♪ {selectedMusic.trackTitle} — {selectedMusic.artist}</span>
                  <button type="button" onClick={() => setSelectedMusic(null)} className="ng-muted">Remove</button>
                </div>
              )}
              {musicResults.length > 0 && (
                <div className="max-h-36 overflow-y-auto space-y-1">
                  {musicResults.map((track) => (
                    <button
                      key={`${track.trackName}-${track.artistName}`}
                      type="button"
                      onClick={() => {
                        setSelectedMusic({
                          trackTitle: track.trackName,
                          artist: track.artistName,
                          audioUrl: track.previewUrl,
                          startTime: 0,
                        });
                        setMusicResults([]);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-xs border ng-border ng-surface"
                    >
                      <span className="font-semibold">{track.trackName}</span>
                      <span className="ng-muted"> — {track.artistName}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {error && (
            <p className="text-xs px-3 py-2 rounded-lg" style={{ color: 'var(--ng-danger)', backgroundColor: 'var(--ng-danger-bg)' }}>
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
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
              {submitting ? 'Publishing...' : `Publish ${mode === 'post' ? 'Post' : mode === 'chronicle' ? 'Chronicle' : 'Insight'}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
