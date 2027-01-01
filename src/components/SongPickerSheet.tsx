import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  Check,
  Disc3,
  Loader2,
  Music,
  Pause,
  Play,
  Scissors,
  Search,
  Shuffle,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  coverUrl: string;
  previewUrl: string;
  durationSec?: number;
  isExplicit?: boolean;
  clipStartSec?: number;
  clipLengthSec?: number;
}

type PickerTab = 'for_you' | 'trending' | 'saved' | 'original';

const SAVED_SONGS_KEY = 'nanogram:saved-songs:v1';

function loadSavedSongs(): MusicTrack[] {
  try {
    const raw = window.localStorage.getItem(SAVED_SONGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is MusicTrack =>
            Boolean(item && typeof item === 'object' && 'previewUrl' in item && 'title' in item)
        )
      : [];
  } catch {
    return [];
  }
}

function saveSavedSongs(tracks: MusicTrack[]): void {
  try {
    window.localStorage.setItem(SAVED_SONGS_KEY, JSON.stringify(tracks.slice(0, 50)));
  } catch {
    // ignore storage quota errors
  }
}

function formatDuration(seconds: number | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '0:30';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function SpotifyMark({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.59 14.42c-.18.3-.56.39-.86.21-2.36-1.44-5.33-1.77-8.83-.97-.34.08-.68-.13-.76-.47-.08-.34.13-.68.47-.76 3.83-.87 7.12-.5 9.77 1.12.3.18.39.57.21.87zm1.22-2.73c-.23.37-.71.49-1.08.26-2.7-1.66-6.82-2.14-10.01-1.17-.42.13-.86-.11-.99-.53-.13-.42.11-.86.53-.99 3.65-1.11 8.19-.57 11.29 1.34.37.23.49.72.26 1.09zm.11-2.84C14.68 8.93 9.33 8.75 6.24 9.69c-.5.15-1.02-.13-1.17-.63-.15-.5.13-1.02.63-1.17 3.55-1.08 9.46-.87 13.19 1.34.45.27.6.85.33 1.3-.27.45-.85.6-1.3.32z" />
    </svg>
  );
}

function EqBars({ playing }: { playing: boolean }) {
  return (
    <span className="inline-flex items-end gap-[2px] h-3.5 shrink-0" aria-hidden="true">
      {[0, 0.2, 0.38].map((delay, idx) => (
        <span
          key={idx}
          className={`w-[2.5px] rounded-full ${playing ? 'ng-eq-bar h-full' : 'h-2 opacity-80'}`}
          style={{
            backgroundColor: '#5b9bff',
            animationDelay: `${delay}s`,
          }}
        />
      ))}
    </span>
  );
}

// Deterministic waveform bar heights for visual trimmer
const WAVE_BARS = [
  32, 54, 40, 76, 60, 90, 48, 70, 84, 52, 38, 66, 94, 72, 44, 58, 86, 64, 42, 78, 92, 56, 46, 68,
  82, 50, 36, 74, 88, 62, 44, 60,
];

interface SongPickerSheetProps {
  open: boolean;
  initialSong: MusicTrack | null;
  initialLyrics: string;
  initialOpenTrimmer?: boolean;
  playingId: string | null;
  audioCurrentTime: number;
  audioDuration?: number;
  onClose: () => void;
  onToggleStream: (id: string, url: string, startAtSec?: number, clipLengthSec?: number) => void;
  onStopAudio: () => void;
  onConfirmSong: (track: MusicTrack, lyrics: string) => void;
  onSeekPreview: (timeSec: number) => void;
}

export function SongPickerSheet({
  open,
  initialSong,
  initialLyrics,
  initialOpenTrimmer = false,
  playingId,
  audioCurrentTime,
  audioDuration,
  onClose,
  onToggleStream,
  onStopAudio,
  onConfirmSong,
  onSeekPreview,
}: SongPickerSheetProps) {
  const [tab, setTab] = useState<PickerTab>('for_you');
  const [searchQuery, setSearchQuery] = useState('');
  const [forYouTracks, setForYouTracks] = useState<MusicTrack[]>([]);
  const [trendingTracks, setTrendingTracks] = useState<MusicTrack[]>([]);
  const [searchResults, setSearchResults] = useState<MusicTrack[]>([]);
  const [savedSongs, setSavedSongs] = useState<MusicTrack[]>(() =>
    typeof window !== 'undefined' ? loadSavedSongs() : []
  );

  const [loadingFeed, setLoadingFeed] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');

  // Currently staged track (shows floating mini-player bar at bottom)
  const [stagedTrack, setStagedTrack] = useState<MusicTrack | null>(initialSong);
  const [clipStartSec, setClipStartSec] = useState<number>(initialSong?.clipStartSec || 0);
  const [clipLengthSec, setClipLengthSec] = useState<number>(initialSong?.clipLengthSec || 30);
  const [trimmerOpen, setTrimmerOpen] = useState(false);
  const [trimmerView, setTrimmerView] = useState<'trim' | 'lyrics'>('trim');

  // Lyrics state
  const [lyricsDraft, setLyricsDraft] = useState(initialLyrics);
  const [fetchingLyrics, setFetchingLyrics] = useState(false);
  const [lyricsNotice, setLyricsNotice] = useState('');

  // Original audio / device upload / custom URL state
  const [customUrl, setCustomUrl] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [customArtist, setCustomArtist] = useState('');
  const [uploadingAudio, setUploadingAudio] = useState(false);

  // Spotify info card state
  const [spotifyInfoOpen, setSpotifyInfoOpen] = useState(false);
  const [spotifySearchText, setSpotifySearchText] = useState('');

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setStagedTrack(initialSong);
    setClipStartSec(initialSong?.clipStartSec || 0);
    setClipLengthSec(initialSong?.clipLengthSec || 30);
    setLyricsDraft(initialLyrics);
    setError('');
    setLyricsNotice('');
    setTrimmerOpen(Boolean(initialOpenTrimmer && initialSong));
    setTrimmerView('trim');
    setSpotifyInfoOpen(false);
    setSavedSongs(loadSavedSongs());
  }, [open, initialSong, initialLyrics, initialOpenTrimmer]);

  const [refreshingFeed, setRefreshingFeed] = useState(false);

  const loadFeedTracks = useCallback(
    async (targetTab: 'for_you' | 'trending', forceRefresh = true) => {
      setLoadingFeed(true);
      if (forceRefresh) setRefreshingFeed(true);
      setError('');
      try {
        const qs = forceRefresh
          ? `tab=${targetTab}&refresh=1&seed=${Date.now()}`
          : `tab=${targetTab}`;
        const res = await apiRequest<{ tracks: MusicTrack[] }>(`/api/music/feed?${qs}`);
        const fresh = Array.isArray(res.tracks) ? res.tracks : [];
        if (targetTab === 'for_you') setForYouTracks(fresh);
        else setTrendingTracks(fresh);
      } catch {
        setError('Could not load song suggestions right now.');
      } finally {
        setLoadingFeed(false);
        setRefreshingFeed(false);
      }
    },
    []
  );

  // Auto-fetch a fresh randomized set of tracks every time the picker opens or switches feed tab
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;
    if (tab !== 'for_you' && tab !== 'trending') return;
    if (justOpened || (tab === 'for_you' ? forYouTracks.length === 0 : trendingTracks.length === 0)) {
      void loadFeedTracks(tab, true);
    }
  }, [open, tab, forYouTracks.length, trendingTracks.length, loadFeedTracks]);

  // Debounced live search
  useEffect(() => {
    if (!open) return;
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearching(true);
      setError('');
      apiRequest<{ tracks: MusicTrack[] }>(`/api/music/search?q=${encodeURIComponent(q)}`)
        .then((res) => {
          if (cancelled) return;
          setSearchResults(res.tracks);
          if (res.tracks.length === 0) {
            setError('No matching songs found. Try another artist or title.');
          }
        })
        .catch(() => {
          if (!cancelled) setError('Song search failed. Try again shortly.');
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, searchQuery]);

  const savedSet = useMemo(() => new Set(savedSongs.map((s) => s.previewUrl)), [savedSongs]);

  const toggleSaveSong = useCallback((track: MusicTrack) => {
    setSavedSongs((prev) => {
      const exists = prev.some((s) => s.previewUrl === track.previewUrl);
      const next = exists
        ? prev.filter((s) => s.previewUrl !== track.previewUrl)
        : [track, ...prev];
      saveSavedSongs(next);
      return next;
    });
  }, []);

  const fetchLyricsForTrack = useCallback(async (track: MusicTrack | null) => {
    const title = track?.title || customTitle.trim();
    const artist = track?.artist || customArtist.trim();
    if (!title) return;
    setFetchingLyrics(true);
    setLyricsNotice('');
    try {
      const res = await apiRequest<{ found: boolean; plainLyrics: string; syncedLyrics: string }>(
        `/api/music/lyrics?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`
      );
      const found = res.syncedLyrics || res.plainLyrics;
      if (res.found && found) {
        setLyricsDraft(found);
        setLyricsNotice(
          res.syncedLyrics
            ? 'Synced karaoke lyrics loaded!'
            : 'Lyrics loaded! Edit or keep your favorite lines.'
        );
      } else {
        setLyricsNotice('No lyrics found automatically — type or paste lines below.');
      }
    } catch {
      setLyricsNotice('Could not reach lyrics service right now.');
    } finally {
      setFetchingLyrics(false);
    }
  }, [customArtist, customTitle]);

  const handleSelectRow = (track: MusicTrack) => {
    const previewKey = `picker:${track.id}`;
    const isSame = stagedTrack?.id === track.id;
    const nextStart = isSame ? clipStartSec : 0;
    const nextLen = isSame ? clipLengthSec : Math.min(30, Math.max(5, Math.round(track.durationSec || 30)));
    setStagedTrack(track);
    setTrimmerOpen(true);
    setTrimmerView('trim');
    if (!isSame) {
      setClipStartSec(0);
      setClipLengthSec(nextLen);
      setLyricsDraft('');
      setLyricsNotice('');
      void fetchLyricsForTrack(track);
    }
    onToggleStream(previewKey, track.previewUrl, nextStart, nextLen);
  };

  const handleApplyOriginal = () => {
    const url = customUrl.trim();
    const title = customTitle.trim();
    const validUrl =
      url.startsWith('https://') ||
      url.startsWith('http://') ||
      url.startsWith('/uploads/') ||
      url.startsWith('/api/media/mega/');
    if (!validUrl || !title) {
      setError('Enter a valid audio link (.mp3/.m4a) or upload an audio file and enter a song title.');
      return;
    }
    setError('');
    const track: MusicTrack = {
      id: `orig-${Date.now()}`,
      title: title.slice(0, 80),
      artist: (customArtist.trim() || 'Original audio').slice(0, 60),
      coverUrl: '',
      previewUrl: url,
      durationSec: 30,
      clipStartSec: 0,
      clipLengthSec: 15,
    };
    setStagedTrack(track);
    setClipStartSec(0);
    setClipLengthSec(15);
    setTrimmerOpen(true);
    setTrimmerView('trim');
    onToggleStream(`picker:${track.id}`, track.previewUrl, 0, 15);
  };

  const handleUploadAudioFile = async (file: File) => {
    setError('');
    setUploadingAudio(true);
    try {
      const detectedDuration = await new Promise<number>((resolve) => {
        const objectUrl = URL.createObjectURL(file);
        const probe = new Audio();
        probe.preload = 'metadata';
        probe.onloadedmetadata = () => {
          const d = Number.isFinite(probe.duration) ? Math.round(probe.duration) : 30;
          URL.revokeObjectURL(objectUrl);
          resolve(Math.max(5, Math.min(600, d || 30)));
        };
        probe.onerror = () => {
          URL.revokeObjectURL(objectUrl);
          resolve(30);
        };
        probe.src = objectUrl;
      });

      const baseName = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
      const titleToSend = (customTitle.trim() || baseName || 'Original audio').slice(0, 80);
      const artistToSend = (customArtist.trim() || 'Uploaded audio').slice(0, 60);

      const formData = new FormData();
      formData.append('audio', file);
      formData.append('title', titleToSend);
      formData.append('artist', artistToSend);
      formData.append('durationSec', String(detectedDuration));

      const res = await apiRequest<{ track: MusicTrack }>('/api/music/upload', {
        method: 'POST',
        body: formData,
      });

      const uploadedTrack: MusicTrack = {
        ...res.track,
        durationSec: detectedDuration,
        clipStartSec: 0,
        clipLengthSec: Math.min(30, detectedDuration),
      };
      const nextLen = Math.min(30, detectedDuration);
      setCustomUrl(uploadedTrack.previewUrl);
      if (!customTitle.trim()) setCustomTitle(uploadedTrack.title);
      if (!customArtist.trim()) setCustomArtist(uploadedTrack.artist);
      setStagedTrack(uploadedTrack);
      setClipStartSec(0);
      setClipLengthSec(nextLen);
      setTrimmerOpen(true);
      setTrimmerView('trim');
      onToggleStream(`picker:${uploadedTrack.id}`, uploadedTrack.previewUrl, 0, nextLen);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload audio file.');
    } finally {
      setUploadingAudio(false);
    }
  };

  const handleSpotifyLookup = () => {
    const cleaned = spotifySearchText.trim();
    if (!cleaned) return;
    setSpotifyInfoOpen(false);
    setTab('for_you');
    setSearchQuery(cleaned.replace(/https?:\/\/\S+/gi, '').trim() || cleaned);
    window.setTimeout(() => searchInputRef.current?.focus(), 60);
  };

  const handleConfirm = () => {
    if (!stagedTrack) return;
    const isItunes = Boolean(stagedTrack.previewUrl?.includes('itunes.apple.com'));
    const total = isItunes ? 30 : Math.max(5, Math.min(600, Math.round(stagedTrack.durationSec || 30)));
    const finalLen = Math.min(clipLengthSec, total);
    const finalStart = Math.max(0, Math.min(clipStartSec, total - finalLen));
    onStopAudio();
    onConfirmSong(
      {
        ...stagedTrack,
        clipStartSec: finalStart,
        clipLengthSec: finalLen,
      },
      lyricsDraft
    );
  };

  if (!open) return null;

  const isSearchingActive = searchQuery.trim().length >= 2;
  const displayTracks = isSearchingActive
    ? searchResults
    : tab === 'for_you'
      ? forYouTracks
      : tab === 'trending'
        ? trendingTracks
        : tab === 'saved'
          ? savedSongs
          : [];

  const isListLoading = isSearchingActive ? searching : loadingFeed;
  const stagedKey = stagedTrack ? `picker:${stagedTrack.id}` : '';
  const isStagedPlaying = Boolean(stagedTrack && playingId === stagedKey);
  const isItunesPreview = Boolean(stagedTrack?.previewUrl?.includes('itunes.apple.com'));
  const rawTrackDuration =
    isStagedPlaying && audioDuration && Number.isFinite(audioDuration) && audioDuration >= 5
      ? audioDuration
      : stagedTrack?.durationSec || 30;
  const trackTotalSec = isItunesPreview
    ? 30
    : Math.max(5, Math.min(600, Math.round(rawTrackDuration)));
  const effectiveClipLength = Math.min(clipLengthSec, trackTotalSec);
  const maxStart = Math.max(0, trackTotalSec - effectiveClipLength);
  const safeClipStart = Math.min(clipStartSec, maxStart);
  const safeClipEnd = Math.min(trackTotalSec, safeClipStart + effectiveClipLength);

  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col justify-end bg-black/55 backdrop-blur-[2px]"
      onClick={() => {
        onStopAudio();
        onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Add song to note"
    >
      <div
        className="relative w-full max-w-lg mx-auto rounded-t-[28px] bg-[#16191e] border-t border-white/[0.08] text-white flex flex-col max-h-[89vh] h-[86vh] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag Handle */}
        <div className="flex justify-center pt-3 pb-2 shrink-0">
          <div className="w-10 h-1 rounded-full bg-white/30" />
        </div>

        {/* Search Pill */}
        <div className="px-4 pb-3 shrink-0">
          <div className="relative flex items-center">
            <Search className="w-[18px] h-[18px] text-white/45 absolute left-3.5 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search..."
              className="w-full pl-10 pr-9 py-2.5 rounded-2xl bg-[#252a32] text-[15px] text-white placeholder:text-white/45 focus:outline-none focus:ring-1 focus:ring-white/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-3 text-white/50 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Filter Pills: For you | Trending | Saved | Original audio + Shuffle/Refresh */}
        <div className="flex items-center justify-between gap-2 px-4 pb-3 shrink-0">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar min-w-0">
            {(
              [
                { id: 'for_you', label: 'For you' },
                { id: 'trending', label: 'Trending' },
                { id: 'saved', label: savedSongs.length > 0 ? `Saved (${savedSongs.length})` : 'Saved' },
                { id: 'original', label: 'Original audio' },
              ] as Array<{ id: PickerTab; label: string }>
            ).map((pill) => {
              const active = !isSearchingActive && tab === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => {
                    setTab(pill.id);
                    if (searchQuery) setSearchQuery('');
                    setError('');
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-[13px] font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-white text-[#111317]'
                      : 'bg-[#262b33] text-white/90 hover:bg-[#2f353f]'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            disabled={refreshingFeed}
            onClick={() => {
              const target = tab === 'trending' ? 'trending' : 'for_you';
              if (searchQuery) setSearchQuery('');
              if (tab !== 'for_you' && tab !== 'trending') setTab('for_you');
              void loadFeedTracks(target, true);
            }}
            aria-label="Shuffle and refresh tracks"
            title="Shuffle / Refresh Tracks"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#262b33] hover:bg-[#313844] text-white/90 text-[12px] font-semibold whitespace-nowrap shrink-0 border border-white/10 disabled:opacity-50"
          >
            <Shuffle className={`w-3.5 h-3.5 text-[#60a5fa] ${refreshingFeed ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Shuffle</span>
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 pb-28 space-y-1">
          {/* Share from Spotify Banner Row (For You default view) */}
          {!isSearchingActive && tab === 'for_you' && (
            <div className="py-2">
              <button
                type="button"
                onClick={() => setSpotifyInfoOpen((o) => !o)}
                className="w-full flex items-center gap-3.5 py-1.5 text-left group"
              >
                <div className="w-12 h-12 rounded-xl bg-[#262b33] flex items-center justify-center text-white shrink-0">
                  <SpotifyMark className="w-7 h-7" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[14.5px] font-semibold text-white">Share from Spotify</div>
                  <p className="text-[13px] text-white/55 leading-snug">
                    Continuously share music that you&apos;re listening to.{' '}
                    <span className="text-[#60a5fa] font-medium">How it works</span>
                  </p>
                </div>
                <span className="w-7 h-7 rounded-full bg-white text-[#111317] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                  <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                </span>
              </button>

              {spotifyInfoOpen && (
                <div className="mt-2.5 p-3.5 rounded-2xl bg-[#21262e] border border-white/10 space-y-2.5">
                  <p className="text-xs text-white/75 leading-relaxed">
                    Find the song you&apos;re playing on Spotify right here with live 30-second audio previews and synced karaoke lyrics — just type the track title or artist below.
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={spotifySearchText}
                      onChange={(e) => setSpotifySearchText(e.target.value)}
                      placeholder="Type song title & artist..."
                      className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[#13161b] border border-white/10 text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-[#5b9bff]"
                    />
                    <button
                      type="button"
                      onClick={handleSpotifyLookup}
                      className="px-3.5 py-2 rounded-xl bg-[#1db954] text-black text-xs font-bold shrink-0"
                    >
                      Find
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ORIGINAL AUDIO TAB */}
          {!isSearchingActive && tab === 'original' ? (
            <div className="space-y-4 pt-2">
              <div className="p-4 rounded-2xl bg-[#21262e] border border-white/[0.08] space-y-3">
                <div className="text-sm font-semibold">Upload song from device</div>
                <p className="text-xs text-white/55">
                  Upload any MP3, M4A, AAC, OGG, WAV, or FLAC file to play directly on your Note or Profile.
                </p>
                <input
                  ref={audioFileInputRef}
                  type="file"
                  accept="audio/*,.mp3,.m4a,.aac,.ogg,.wav,.webm,.flac"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    if (file) void handleUploadAudioFile(file);
                    e.currentTarget.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={uploadingAudio}
                  onClick={() => audioFileInputRef.current?.click()}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#5b9bff] text-white text-sm font-bold flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-50"
                >
                  {uploadingAudio ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  <span>{uploadingAudio ? 'Uploading song...' : 'Choose audio file'}</span>
                </button>
              </div>

              <div className="p-4 rounded-2xl bg-[#21262e] border border-white/[0.08] space-y-3">
                <div className="text-sm font-semibold">Add custom audio link</div>
                <p className="text-xs text-white/55">
                  Paste any direct HTTPS audio stream (.mp3, .m4a, .ogg) to play on your Note.
                </p>
                <input
                  type="url"
                  value={customUrl}
                  onChange={(e) => setCustomUrl(e.target.value)}
                  placeholder="https://example.com/track.mp3"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#14171c] border border-white/10 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-[#5b9bff]"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    maxLength={80}
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder="Song title"
                    className="px-3.5 py-2.5 rounded-xl bg-[#14171c] border border-white/10 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-[#5b9bff]"
                  />
                  <input
                    type="text"
                    maxLength={60}
                    value={customArtist}
                    onChange={(e) => setCustomArtist(e.target.value)}
                    placeholder="Artist name"
                    className="px-3.5 py-2.5 rounded-xl bg-[#14171c] border border-white/10 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-[#5b9bff]"
                  />
                </div>
                {error && <p className="text-xs text-rose-400">{error}</p>}
                <button
                  type="button"
                  onClick={handleApplyOriginal}
                  className="w-full py-2.5 rounded-xl bg-white text-[#111317] text-sm font-bold hover:opacity-90"
                >
                  Preview &amp; select audio
                </button>
              </div>

              {/* Lyrics Editor */}
              <div className="p-4 rounded-2xl bg-[#21262e] border border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold inline-flex items-center gap-1.5">
                    <Disc3 className="w-4 h-4 text-[#60a5fa]" />
                    Synced Lyrics
                  </span>
                  <button
                    type="button"
                    disabled={fetchingLyrics || (!stagedTrack && !customTitle.trim())}
                    onClick={() => void fetchLyricsForTrack(stagedTrack)}
                    className="px-3 py-1 rounded-full bg-[#5b9bff]/20 text-[#7db3ff] text-xs font-semibold disabled:opacity-40"
                  >
                    {fetchingLyrics ? 'Fetching...' : 'Auto-fetch'}
                  </button>
                </div>
                {lyricsNotice && <p className="text-xs text-white/65">{lyricsNotice}</p>}
                <textarea
                  rows={5}
                  maxLength={1200}
                  value={lyricsDraft}
                  onChange={(e) => setLyricsDraft(e.target.value)}
                  placeholder="Paste plain or timed [00:12.00] LRC lyrics..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#14171c] border border-white/10 text-xs text-white placeholder:text-white/35 focus:outline-none focus:border-[#5b9bff] resize-none"
                />
              </div>
            </div>
          ) : isListLoading ? (
            <div className="py-12 flex flex-col items-center gap-3 text-white/55">
              <Loader2 className="w-6 h-6 animate-spin" />
              <span className="text-xs">Loading tracks...</span>
            </div>
          ) : error && displayTracks.length === 0 ? (
            <div className="py-10 text-center space-y-1.5">
              <p className="text-sm text-white/75">{error}</p>
            </div>
          ) : displayTracks.length === 0 ? (
            <div className="py-14 text-center space-y-2 text-white/55">
              {tab === 'saved' ? (
                <>
                  <Bookmark className="w-8 h-8 mx-auto opacity-45" />
                  <div className="text-sm font-semibold text-white/80">No saved songs yet</div>
                  <p className="text-xs max-w-[240px] mx-auto">
                    Tap the bookmark icon beside any track to keep your favorites here.
                  </p>
                </>
              ) : (
                <>
                  <Music className="w-8 h-8 mx-auto opacity-45" />
                  <div className="text-sm font-semibold text-white/80">Search for any song</div>
                </>
              )}
            </div>
          ) : (
            displayTracks.map((track) => {
              const isSelected = stagedTrack?.previewUrl === track.previewUrl;
              const isPlaying = playingId === `picker:${track.id}`;
              const isSaved = savedSet.has(track.previewUrl);

              return (
                <div
                  key={`${track.id}-${track.previewUrl}`}
                  className={`flex items-center gap-3.5 px-2 py-2 -mx-2 rounded-xl transition-colors ${
                    isSelected ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectRow(track)}
                    className="flex items-center gap-3.5 flex-1 min-w-0 text-left"
                  >
                    {track.coverUrl ? (
                      <img
                        src={track.coverUrl}
                        alt={track.title}
                        className="w-12 h-12 rounded-lg object-cover shrink-0 shadow-sm"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-lg bg-[#252a32] flex items-center justify-center shrink-0">
                        <Music className="w-5 h-5 text-white/60" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {isSelected && <EqBars playing={isPlaying} />}
                        <span
                          className={`text-[14.5px] font-semibold truncate ${
                            isSelected ? 'text-[#60a5fa]' : 'text-white'
                          }`}
                        >
                          {track.title}
                        </span>
                        {track.isExplicit && (
                          <span
                            className="px-[4px] py-[1px] rounded-[3px] bg-white/25 text-[#111317] text-[9px] font-black leading-none shrink-0"
                            title="Explicit"
                          >
                            E
                          </span>
                        )}
                      </div>
                      <div className="text-[13px] text-white/55 truncate">
                        {track.artist} • {formatDuration(track.durationSec)}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleSaveSong(track)}
                    aria-label={isSaved ? 'Remove from saved songs' : 'Save song'}
                    className="p-2 text-white/85 hover:text-white shrink-0"
                  >
                    <Bookmark
                      className={`w-5 h-5 transition-transform active:scale-90 ${
                        isSaved ? 'fill-white text-white' : ''
                      }`}
                    />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Floating Bottom Confirm Bar + Optional Clip Trimmer & Lyrics Drawer */}
        {stagedTrack && (
          <div className="absolute inset-x-0 bottom-0 px-3 pb-3 pt-6 bg-gradient-to-t from-[#0b0d10] via-[#0b0d10]/95 to-transparent pointer-events-none">
            <div className="pointer-events-auto space-y-2.5">
              {/* Interactive Scissors Trimmer / Lyrics Panel */}
              {trimmerOpen && (
                <div className="rounded-2xl bg-[#111419] border border-white/10 p-3.5 space-y-3 shadow-2xl">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 p-0.5 rounded-lg bg-white/8">
                      <button
                        type="button"
                        onClick={() => setTrimmerView('trim')}
                        className={`px-3 py-1 rounded-md text-xs font-semibold ${
                          trimmerView === 'trim' ? 'bg-white text-black' : 'text-white/70'
                        }`}
                      >
                        Clip Trim
                      </button>
                      <button
                        type="button"
                        onClick={() => setTrimmerView('lyrics')}
                        className={`px-3 py-1 rounded-md text-xs font-semibold inline-flex items-center gap-1 ${
                          trimmerView === 'lyrics' ? 'bg-white text-black' : 'text-white/70'
                        }`}
                      >
                        Lyrics
                        {lyricsDraft.trim() && <Sparkles className="w-3 h-3" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTrimmerOpen(false)}
                      aria-label="Close trimmer"
                      className="p-1 text-white/60 hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {trimmerView === 'trim' ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-[11px] text-white/70">
                        <span>Tap waveform or drag to pick your favorite part</span>
                        <span className="font-mono-num font-semibold text-[#7db3ff]">
                          {formatDuration(safeClipStart)} – {formatDuration(safeClipEnd)}
                        </span>
                      </div>

                      {/* Interactive Tap-to-Seek Waveform Window */}
                      <div className="relative h-12 rounded-xl bg-black/45 border border-white/10 px-2 flex items-center justify-between gap-[3px] overflow-hidden">
                        {WAVE_BARS.map((height, idx) => {
                          const barSec = (idx / WAVE_BARS.length) * trackTotalSec;
                          const inWindow =
                            barSec >= safeClipStart && barSec <= safeClipEnd;
                          const isPlayhead =
                            isStagedPlaying && Math.abs(audioCurrentTime - barSec) < Math.max(0.9, trackTotalSec / 28);
                          return (
                            <button
                              key={idx}
                              type="button"
                              aria-label={`Jump clip to ${formatDuration(Math.round(barSec))}`}
                              onClick={() => {
                                const jumped = Math.max(0, Math.min(maxStart, Math.floor(barSec)));
                                setClipStartSec(jumped);
                                onSeekPreview(jumped);
                                if (!isStagedPlaying && stagedTrack) {
                                  onToggleStream(stagedKey, stagedTrack.previewUrl, jumped, effectiveClipLength);
                                }
                              }}
                              className="flex-1 h-full flex items-center cursor-pointer"
                            >
                              <span
                                className="w-full rounded-full transition-colors"
                                style={{
                                  height: `${height}%`,
                                  backgroundColor: isPlayhead
                                    ? '#ffffff'
                                    : inWindow
                                      ? '#5b9bff'
                                      : 'rgba(255,255,255,0.2)',
                                }}
                              />
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            const prev = Math.max(0, safeClipStart - 1);
                            setClipStartSec(prev);
                            onSeekPreview(prev);
                          }}
                          disabled={safeClipStart <= 0}
                          aria-label="Move start back 1 second"
                          className="px-2 py-1 rounded-lg bg-white/8 text-[11px] font-mono-num text-white/80 hover:bg-white/15 disabled:opacity-35"
                        >
                          -1s
                        </button>
                        <span className="text-[11px] font-mono-num text-white/60 w-9">
                          {formatDuration(safeClipStart)}
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={maxStart}
                          step={1}
                          value={safeClipStart}
                          onChange={(e) => {
                            const nextStart = Number(e.target.value);
                            setClipStartSec(nextStart);
                            onSeekPreview(nextStart);
                          }}
                          aria-label="Choose clip start time"
                          className="flex-1 accent-[#5b9bff] h-1.5 cursor-pointer"
                        />
                        <span className="text-[11px] font-mono-num text-white/60 w-9 text-right">
                          {formatDuration(safeClipEnd)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const next = Math.min(maxStart, safeClipStart + 1);
                            setClipStartSec(next);
                            onSeekPreview(next);
                          }}
                          disabled={safeClipStart >= maxStart}
                          aria-label="Move start forward 1 second"
                          className="px-2 py-1 rounded-lg bg-white/8 text-[11px] font-mono-num text-white/80 hover:bg-white/15 disabled:opacity-35"
                        >
                          +1s
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {(trackTotalSec >= 55 ? [5, 10, 15, 30, 60] : [5, 10, 15, 20, 30].filter((l) => l <= trackTotalSec)).map((len) => (
                            <button
                              key={len}
                              type="button"
                              onClick={() => {
                                setClipLengthSec(len);
                                const nextMaxStart = Math.max(0, trackTotalSec - len);
                                if (clipStartSec > nextMaxStart) {
                                  setClipStartSec(nextMaxStart);
                                  onSeekPreview(nextMaxStart);
                                }
                              }}
                              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                                effectiveClipLength === len
                                  ? 'bg-[#5b9bff]/20 border-[#5b9bff] text-[#7db3ff]'
                                  : 'bg-white/5 border-white/10 text-white/65'
                              }`}
                            >
                              {len}s
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            stagedTrack &&
                            onToggleStream(stagedKey, stagedTrack.previewUrl, safeClipStart, effectiveClipLength)
                          }
                          className="px-2.5 py-1 rounded-full bg-[#5b9bff] text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
                        >
                          {isStagedPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                          <span>{isStagedPlaying ? 'Pause' : 'Preview part'}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-white/60">
                          {lyricsNotice || 'Edit or auto-fetch synced karaoke lyrics.'}
                        </span>
                        <button
                          type="button"
                          disabled={fetchingLyrics}
                          onClick={() => void fetchLyricsForTrack(stagedTrack)}
                          className="px-2.5 py-1 rounded-full bg-[#5b9bff]/20 text-[#7db3ff] text-[11px] font-semibold shrink-0 disabled:opacity-50"
                        >
                          {fetchingLyrics ? 'Fetching...' : 'Refresh'}
                        </button>
                      </div>
                      <textarea
                        rows={3}
                        maxLength={1200}
                        value={lyricsDraft}
                        onChange={(e) => setLyricsDraft(e.target.value)}
                        placeholder="Add your favorite lyric lines..."
                        className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white placeholder:text-white/35 focus:outline-none focus:border-[#5b9bff] resize-none"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Bottom Mini-Player Confirm Pill */}
              <div className="rounded-2xl bg-[#0d0f12] border border-white/[0.09] px-3 py-2.5 flex items-center gap-2.5 shadow-2xl">
                <button
                  type="button"
                  onClick={() =>
                    onToggleStream(stagedKey, stagedTrack.previewUrl, safeClipStart, effectiveClipLength)
                  }
                  aria-label={isStagedPlaying ? 'Pause song preview' : 'Play song preview'}
                  className="relative w-12 h-12 rounded-xl overflow-hidden shrink-0 group"
                >
                  {stagedTrack.coverUrl ? (
                    <img
                      src={stagedTrack.coverUrl}
                      alt={stagedTrack.title}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full bg-[#252a32] flex items-center justify-center">
                      <Music className="w-5 h-5 text-white/70" />
                    </div>
                  )}
                  <span className="absolute inset-0 bg-black/35 flex items-center justify-center">
                    {isStagedPlaying ? (
                      <Pause className="w-5 h-5 text-white fill-white" />
                    ) : (
                      <Play className="w-5 h-5 text-white fill-white ml-0.5" />
                    )}
                  </span>
                </button>

                <div className="min-w-0 flex-1">
                  <div className="text-[14.5px] font-semibold text-white truncate">
                    {stagedTrack.title}
                  </div>
                  <div className="text-[12px] text-white/60 truncate">
                    {stagedTrack.artist} · {formatDuration(safeClipStart)}–{formatDuration(safeClipEnd)}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setTrimmerOpen((o) => !o)}
                  aria-label="Trim song clip and lyrics"
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shrink-0 ${
                    trimmerOpen
                      ? 'bg-[#5b9bff]/25 text-[#7db3ff] border border-[#5b9bff]/50'
                      : 'bg-white/10 text-white hover:bg-white/15'
                  }`}
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>Trim</span>
                </button>

                <button
                  type="button"
                  onClick={handleConfirm}
                  aria-label="Confirm song selection"
                  className="w-9 h-9 rounded-full bg-white text-[#111317] flex items-center justify-center hover:opacity-90 transition-opacity shrink-0"
                >
                  <Check className="w-5 h-5 stroke-[2.4]" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
