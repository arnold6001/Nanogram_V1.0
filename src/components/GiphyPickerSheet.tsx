import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Clock,
  Flame,
  Frown,
  Gamepad2,
  Hand,
  Heart,
  Loader2,
  Music,
  PartyPopper,
  PawPrint,
  Search,
  Smile,
  Sparkles,
  Star,
  ThumbsUp,
  TrendingUp,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

export type GifMediaType = 'gifs' | 'stickers';

export interface GifItem {
  id: string;
  title: string;
  url: string;
  previewUrl: string;
  width: number;
  height: number;
  category: string;
  type?: GifMediaType;
}

type GifTab =
  | 'recent'
  | 'favorites'
  | 'trending'
  | 'funny'
  | 'reactions'
  | 'love'
  | 'memes'
  | 'celebrate'
  | 'sad'
  | 'angry'
  | 'dance'
  | 'music'
  | 'sports'
  | 'animals'
  | 'gaming'
  | 'anime'
  | 'greetings';

export const RECENT_GIFS_KEY = 'ng_recent_gifs_v1';
export const FAV_GIFS_KEY = 'ng_fav_gifs_v1';
const PAGE_SIZE = 40;

const TABS: Array<{ id: GifTab; label: string; icon: typeof TrendingUp }> = [
  { id: 'recent', label: 'Recent', icon: Clock },
  { id: 'favorites', label: 'Saved', icon: Star },
  { id: 'trending', label: 'Trending', icon: TrendingUp },
  { id: 'funny', label: 'Funny', icon: Smile },
  { id: 'reactions', label: 'Reactions', icon: ThumbsUp },
  { id: 'love', label: 'Love', icon: Heart },
  { id: 'memes', label: 'Memes', icon: Sparkles },
  { id: 'celebrate', label: 'Celebrate', icon: PartyPopper },
  { id: 'sad', label: 'Sad', icon: Frown },
  { id: 'angry', label: 'Angry', icon: Flame },
  { id: 'dance', label: 'Dance', icon: Zap },
  { id: 'music', label: 'Music', icon: Music },
  { id: 'sports', label: 'Sports', icon: Trophy },
  { id: 'animals', label: 'Animals', icon: PawPrint },
  { id: 'gaming', label: 'Gaming', icon: Gamepad2 },
  { id: 'anime', label: 'Anime', icon: Star },
  { id: 'greetings', label: 'Hello', icon: Hand },
];

export function readStoredGifs(key: string): GifItem[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is GifItem =>
        Boolean(item) && typeof item.url === 'string' && typeof item.id === 'string'
    );
  } catch {
    return [];
  }
}

export function writeStoredGifs(key: string, items: GifItem[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(items.slice(0, 60)));
  } catch {
    // ignore storage quota errors
  }
}

interface GifApiPayload {
  source: string;
  type?: GifMediaType;
  gifs: GifItem[];
  offset?: number;
  nextOffset?: number;
  totalCount?: number;
  hasMore?: boolean;
}

interface GiphyPickerSheetProps {
  selectedUrl?: string;
  onSelect: (gifUrl: string, gif?: GifItem) => void;
  onClear?: () => void;
  onClose?: () => void;
}

export function GiphyPickerSheet({
  selectedUrl,
  onSelect,
  onClear,
  onClose,
}: GiphyPickerSheetProps) {
  const [mediaType, setMediaType] = useState<GifMediaType>('gifs');
  const [tab, setTab] = useState<GifTab>('trending');
  const [query, setQuery] = useState('');
  const [gifs, setGifs] = useState<GifItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [source, setSource] = useState<string>('giphy');
  const [recent, setRecent] = useState<GifItem[]>(() => readStoredGifs(RECENT_GIFS_KEY));
  const [favorites, setFavorites] = useState<GifItem[]>(() => readStoredGifs(FAV_GIFS_KEY));

  const reqSeqRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const fetchPage = useCallback(
    async (
      search: string,
      activeTab: GifTab,
      activeType: GifMediaType,
      offset: number,
      append: boolean
    ) => {
      if (!search && (activeTab === 'recent' || activeTab === 'favorites')) {
        setLoading(false);
        setLoadingMore(false);
        setHasMore(false);
        return;
      }

      const seq = ++reqSeqRef.current;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }

      try {
        const category =
          activeTab === 'recent' || activeTab === 'favorites' ? 'trending' : activeTab;
        const params = new URLSearchParams({
          q: search,
          category,
          type: activeType,
          limit: String(PAGE_SIZE),
          offset: String(offset),
        });
        const res = await apiRequest<GifApiPayload>(`/api/gifs?${params.toString()}`);
        if (seq !== reqSeqRef.current) return;

        const incoming = Array.isArray(res.gifs) ? res.gifs : [];
        setSource(res.source || 'giphy');
        setTotalCount(Number(res.totalCount) || incoming.length);
        setNextOffset(
          typeof res.nextOffset === 'number' ? res.nextOffset : offset + incoming.length
        );
        setHasMore(Boolean(res.hasMore));

        setGifs((prev) => {
          if (!append) return incoming;
          const seen = new Set(prev.map((g) => g.id));
          return [...prev, ...incoming.filter((g) => !seen.has(g.id))];
        });
      } catch {
        if (seq !== reqSeqRef.current) return;
        if (!append) {
          setGifs([]);
          setTotalCount(0);
          setHasMore(false);
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const trimmed = query.trim();
    const timer = window.setTimeout(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0;
      }
      void fetchPage(trimmed, tab, mediaType, 0, false);
    }, trimmed ? 260 : 0);
    return () => window.clearTimeout(timer);
  }, [query, tab, mediaType, fetchPage]);

  const handleLoadMore = useCallback(() => {
    const trimmed = query.trim();
    if (!trimmed && (tab === 'recent' || tab === 'favorites')) return;
    if (loading || loadingMore || !hasMore) return;
    void fetchPage(trimmed, tab, mediaType, nextOffset, true);
  }, [query, tab, mediaType, nextOffset, hasMore, loading, loadingMore, fetchPage]);

  const handleGridScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 280) {
      handleLoadMore();
    }
  };

  const handlePick = (gif: GifItem) => {
    const entry: GifItem = { ...gif, type: gif.type || mediaType };
    const nextRecent = [entry, ...recent.filter((item) => item.url !== entry.url)].slice(0, 48);
    setRecent(nextRecent);
    writeStoredGifs(RECENT_GIFS_KEY, nextRecent);
    onSelect(entry.url, entry);
  };

  const toggleFavorite = (gif: GifItem, e: React.MouseEvent) => {
    e.stopPropagation();
    const entry: GifItem = { ...gif, type: gif.type || mediaType };
    const exists = favorites.some((item) => item.url === entry.url);
    const nextFavs = exists
      ? favorites.filter((item) => item.url !== entry.url)
      : [entry, ...favorites].slice(0, 60);
    setFavorites(nextFavs);
    writeStoredGifs(FAV_GIFS_KEY, nextFavs);
  };

  const trimmedQuery = query.trim();
  const isLocalTab = !trimmedQuery && (tab === 'recent' || tab === 'favorites');
  const visibleGifs =
    !trimmedQuery && tab === 'recent'
      ? recent
      : !trimmedQuery && tab === 'favorites'
        ? favorites
        : gifs;

  const noun = mediaType === 'stickers' ? 'Stickers' : 'GIFs';
  const countLabel = isLocalTab
    ? `${visibleGifs.length} saved`
    : totalCount > visibleGifs.length
      ? `${visibleGifs.length} of ${totalCount.toLocaleString()}+ ${noun}`
      : `${visibleGifs.length} ${noun}`;

  return (
    <div className="bg-[#11151c] rounded-2xl border border-white/10 overflow-hidden shadow-2xl">
      {/* Top Drag Handle & GIFs/Stickers Switch */}
      <div className="relative flex items-center justify-between px-3 pt-2.5 pb-1.5">
        <div className="inline-flex items-center rounded-xl bg-white/[0.06] p-0.5 border border-white/10">
          {(['gifs', 'stickers'] as const).map((mode) => {
            const active = mediaType === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => setMediaType(mode)}
                className={`px-3 py-1 rounded-[10px] text-[11px] font-semibold transition-colors ${
                  active ? 'bg-white text-[#11151c]' : 'text-white/65 hover:text-white'
                }`}
              >
                {mode === 'gifs' ? 'GIFs' : 'Stickers'}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          {selectedUrl && onClear && (
            <button
              type="button"
              onClick={onClear}
              className="px-2 py-0.5 rounded-full text-[11px] font-medium text-rose-300 bg-rose-500/15 hover:bg-rose-500/25 transition-colors"
            >
              Remove
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close GIF picker"
              className="w-7 h-7 rounded-full flex items-center justify-center text-white/60 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Search GIPHY Input */}
      <div className="px-3 pb-2 pt-1">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-white/55 absolute left-3.5 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search millions of GIPHY ${mediaType === 'stickers' ? 'stickers' : 'GIFs'}...`}
            className="w-full h-10 pl-10 pr-9 rounded-xl bg-[#202631] text-[14px] text-white placeholder:text-white/50 outline-none focus:ring-1 focus:ring-white/25"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 w-5 h-5 rounded-full bg-white/15 flex items-center justify-center text-white/80 hover:bg-white/25"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Category Bar */}
      <div className="flex items-center gap-1 overflow-x-auto px-2 pb-1.5 border-b border-white/10 no-scrollbar">
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = !trimmedQuery && tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setQuery('');
                setTab(id);
              }}
              className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-white text-[#11151c]'
                  : 'text-white/65 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={active ? 2.4 : 1.9} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* Infinite-Scroll Animated Grid */}
      <div
        ref={scrollRef}
        onScroll={handleGridScroll}
        className="p-2 max-h-[360px] overflow-y-auto"
      >
        {loading ? (
          <div className="grid grid-cols-2 gap-1.5">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className={`rounded-xl bg-white/[0.06] animate-pulse ${
                  idx % 3 === 0 ? 'h-36' : 'h-28'
                }`}
              />
            ))}
          </div>
        ) : visibleGifs.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-1.5">
            <p className="text-sm font-semibold text-white/85">
              {tab === 'recent'
                ? 'No recent items yet'
                : tab === 'favorites'
                  ? 'No saved GIFs or stickers yet'
                  : `No ${mediaType} found`}
            </p>
            <p className="text-xs text-white/50">
              {tab === 'favorites'
                ? 'Tap the star on any GIF or sticker to save it here.'
                : 'Try searching GIPHY for any mood, meme, show, or reaction.'}
            </p>
          </div>
        ) : (
          <>
            <div className="columns-2 gap-1.5 space-y-1.5">
              {visibleGifs.map((gif) => {
                const isSelected = selectedUrl === gif.url || selectedUrl === gif.previewUrl;
                const isFav = favorites.some((item) => item.url === gif.url);
                const isSticker = (gif.type || mediaType) === 'stickers';
                return (
                  <div
                    key={`${gif.id}-${gif.url}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => handlePick(gif)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handlePick(gif);
                      }
                    }}
                    className={`group relative block w-full break-inside-avoid rounded-xl overflow-hidden cursor-pointer transition-transform active:scale-[0.98] ${
                      isSticker
                        ? 'bg-[radial-gradient(#ffffff1a_1px,transparent_1px)] [background-size:10px_10px] bg-[#1a202a] p-2'
                        : 'bg-[#1a202a]'
                    } ${isSelected ? 'ring-2 ring-white' : ''}`}
                  >
                    <img
                      src={gif.previewUrl || gif.url}
                      alt={gif.title}
                      loading="lazy"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (gif.url && img.src !== gif.url) {
                          img.src = gif.url;
                        }
                      }}
                      className={`w-full h-auto block ${isSticker ? 'object-contain' : 'object-cover'}`}
                    />
                    <button
                      type="button"
                      aria-label={isFav ? 'Remove from saved' : 'Save favorite'}
                      onClick={(e) => toggleFavorite(gif, e)}
                      className={`absolute top-1.5 right-1.5 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-sm transition-opacity ${
                        isFav
                          ? 'bg-black/70 text-amber-400 opacity-100'
                          : 'bg-black/55 text-white/80 opacity-0 group-hover:opacity-100 focus:opacity-100'
                      }`}
                    >
                      <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-400' : ''}`} />
                    </button>
                  </div>
                );
              })}
            </div>

            {!isLocalTab && (hasMore || loadingMore) && (
              <div className="pt-2.5 pb-1 flex justify-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={handleLoadMore}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white disabled:opacity-60 transition-colors"
                >
                  {loadingMore ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Loading more {mediaType}...</span>
                    </>
                  ) : (
                    <span>Load more {noun}</span>
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer */}
      <div className="px-3 py-1.5 border-t border-white/5 flex items-center justify-between text-[10px] uppercase tracking-wider text-white/40 font-semibold">
        <span>{source === 'giphy' ? 'Live GIPHY' : 'Built-in Library'}</span>
        <span>{countLabel}</span>
      </div>
    </div>
  );
}
