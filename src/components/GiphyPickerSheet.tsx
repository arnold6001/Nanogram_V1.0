import { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  Frown,
  Heart,
  PartyPopper,
  Search,
  Smile,
  Star,
  ThumbsUp,
  TrendingUp,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

export interface GifItem {
  id: string;
  title: string;
  url: string;
  previewUrl: string;
  width: number;
  height: number;
  category: string;
}

type GifTab =
  | 'recent'
  | 'favorites'
  | 'trending'
  | 'funny'
  | 'love'
  | 'sad'
  | 'thumbs'
  | 'celebrate';

const RECENT_KEY = 'ng_recent_gifs_v1';
const FAV_KEY = 'ng_fav_gifs_v1';

const TABS: Array<{ id: GifTab; label: string; icon: typeof TrendingUp }> = [
  { id: 'recent', label: 'Recent', icon: Clock },
  { id: 'favorites', label: 'Favorites', icon: Star },
  { id: 'trending', label: 'Trending', icon: TrendingUp },
  { id: 'funny', label: 'Funny', icon: Smile },
  { id: 'love', label: 'Love', icon: Heart },
  { id: 'sad', label: 'Sad', icon: Frown },
  { id: 'thumbs', label: 'Reactions', icon: ThumbsUp },
  { id: 'celebrate', label: 'Celebrate', icon: PartyPopper },
];

function readStoredGifs(key: string): GifItem[] {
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

function writeStoredGifs(key: string, items: GifItem[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(items.slice(0, 30)));
  } catch {
    // ignore storage quota errors
  }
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
  const [tab, setTab] = useState<GifTab>('trending');
  const [query, setQuery] = useState('');
  const [gifs, setGifs] = useState<GifItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [recent, setRecent] = useState<GifItem[]>(() => readStoredGifs(RECENT_KEY));
  const [favorites, setFavorites] = useState<GifItem[]>(() => readStoredGifs(FAV_KEY));

  const fetchGifs = useCallback(async (search: string, activeTab: GifTab) => {
    if (!search && (activeTab === 'recent' || activeTab === 'favorites')) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const category =
        activeTab === 'recent' || activeTab === 'favorites' ? 'trending' : activeTab;
      const res = await apiRequest<{ source: string; gifs: GifItem[] }>(
        `/api/gifs?q=${encodeURIComponent(search)}&category=${encodeURIComponent(category)}`
      );
      setGifs(Array.isArray(res.gifs) ? res.gifs : []);
    } catch {
      setGifs([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    const timer = window.setTimeout(() => {
      void fetchGifs(trimmed, tab);
    }, trimmed ? 260 : 0);
    return () => window.clearTimeout(timer);
  }, [query, tab, fetchGifs]);

  const handlePick = (gif: GifItem) => {
    const nextRecent = [gif, ...recent.filter((item) => item.url !== gif.url)].slice(0, 24);
    setRecent(nextRecent);
    writeStoredGifs(RECENT_KEY, nextRecent);
    onSelect(gif.url, gif);
  };

  const toggleFavorite = (gif: GifItem, e: React.MouseEvent) => {
    e.stopPropagation();
    const exists = favorites.some((item) => item.url === gif.url);
    const nextFavs = exists
      ? favorites.filter((item) => item.url !== gif.url)
      : [gif, ...favorites].slice(0, 30);
    setFavorites(nextFavs);
    writeStoredGifs(FAV_KEY, nextFavs);
  };

  const trimmedQuery = query.trim();
  const visibleGifs =
    !trimmedQuery && tab === 'recent'
      ? recent
      : !trimmedQuery && tab === 'favorites'
        ? favorites
        : gifs;

  return (
    <div className="bg-[#11151c] rounded-2xl border border-white/10 overflow-hidden shadow-2xl">
      {/* Top Drag Handle */}
      <div className="relative flex items-center justify-center pt-2.5 pb-1.5">
        <div className="w-10 h-1 rounded-full bg-white/30" />
        {(selectedUrl && onClear) || onClose ? (
          <div className="absolute right-2.5 top-1.5 flex items-center gap-1">
            {selectedUrl && onClear && (
              <button
                type="button"
                onClick={onClear}
                className="px-2 py-0.5 rounded-full text-[11px] font-medium text-rose-300 bg-rose-500/15 hover:bg-rose-500/25 transition-colors"
              >
                Remove GIF
              </button>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close GIF picker"
                className="w-6 h-6 rounded-full flex items-center justify-center text-white/60 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : null}
      </div>

      {/* Search GIPHY Pill */}
      <div className="px-3 pb-2.5 pt-1">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-white/55 absolute left-3.5 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search GIPHY"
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

      {/* 8-Icon Category Tab Bar with White Active Underline */}
      <div className="grid grid-cols-8 border-b border-white/10">
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = !trimmedQuery && tab === id;
          return (
            <button
              key={id}
              type="button"
              title={label}
              aria-label={label}
              onClick={() => {
                setQuery('');
                setTab(id);
              }}
              className={`relative h-10 flex items-center justify-center transition-colors ${
                active ? 'text-white' : 'text-white/50 hover:text-white/80'
              }`}
            >
              <Icon className="w-[18px] h-[18px]" strokeWidth={active ? 2.4 : 1.9} />
              {active && (
                <span className="absolute bottom-0 left-1 right-1 h-[2px] rounded-full bg-white" />
              )}
            </button>
          );
        })}
      </div>

      {/* 2-Column Animated GIF Grid */}
      <div className="p-2 max-h-[320px] overflow-y-auto">
        {loading ? (
          <div className="grid grid-cols-2 gap-1.5">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className={`rounded-xl bg-white/[0.06] animate-pulse ${
                  idx % 3 === 0 ? 'h-40' : 'h-32'
                }`}
              />
            ))}
          </div>
        ) : visibleGifs.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-1.5">
            <p className="text-sm font-semibold text-white/85">
              {tab === 'recent'
                ? 'No recent GIFs yet'
                : tab === 'favorites'
                  ? 'No favorite GIFs yet'
                  : 'No GIFs found'}
            </p>
            <p className="text-xs text-white/50">
              {tab === 'favorites'
                ? 'Tap the star icon on any GIF to save it here.'
                : 'Try searching GIPHY for something else.'}
            </p>
          </div>
        ) : (
          <div className="columns-2 gap-1.5 space-y-1.5">
            {visibleGifs.map((gif) => {
              const isSelected = selectedUrl === gif.url || selectedUrl === gif.previewUrl;
              const isFav = favorites.some((item) => item.url === gif.url);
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
                  className={`group relative block w-full break-inside-avoid rounded-xl overflow-hidden bg-[#1a202a] cursor-pointer transition-transform active:scale-[0.98] ${
                    isSelected ? 'ring-2 ring-white' : ''
                  }`}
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
                    className="w-full h-auto block object-cover"
                  />
                  <button
                    type="button"
                    aria-label={isFav ? 'Remove from favorites' : 'Save to favorites'}
                    onClick={(e) => toggleFavorite(gif, e)}
                    className={`absolute top-1.5 right-1.5 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-sm transition-opacity ${
                      isFav
                        ? 'bg-black/65 text-amber-400 opacity-100'
                        : 'bg-black/50 text-white/80 opacity-0 group-hover:opacity-100 focus:opacity-100'
                    }`}
                  >
                    <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-400' : ''}`} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Subtle attribution footer */}
      <div className="px-3 py-1.5 border-t border-white/5 flex items-center justify-between text-[10px] uppercase tracking-wider text-white/35 font-semibold">
        <span>Powered by GIPHY</span>
        <span>{visibleGifs.length} GIFs</span>
      </div>
    </div>
  );
}
