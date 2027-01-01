import { useState } from 'react';
import { Check, Copy, Star, Trash2 } from 'lucide-react';
import {
  FAV_GIFS_KEY,
  RECENT_GIFS_KEY,
  readStoredGifs,
  writeStoredGifs,
  type GifItem,
} from './GiphyPickerSheet';

export function SavedGifsPanel() {
  const [tab, setTab] = useState<'favorites' | 'recent'>('favorites');
  const [favorites, setFavorites] = useState<GifItem[]>(() => readStoredGifs(FAV_GIFS_KEY));
  const [recent, setRecent] = useState<GifItem[]>(() => readStoredGifs(RECENT_GIFS_KEY));
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const items = tab === 'favorites' ? favorites : recent;

  const removeItem = (gif: GifItem) => {
    if (tab === 'favorites') {
      const next = favorites.filter((item) => item.url !== gif.url);
      setFavorites(next);
      writeStoredGifs(FAV_GIFS_KEY, next);
    } else {
      const next = recent.filter((item) => item.url !== gif.url);
      setRecent(next);
      writeStoredGifs(RECENT_GIFS_KEY, next);
    }
  };

  const clearRecent = () => {
    setRecent([]);
    writeStoredGifs(RECENT_GIFS_KEY, []);
  };

  const copyLink = (gif: GifItem) => {
    void navigator.clipboard
      ?.writeText(gif.url)
      .then(() => {
        setCopiedId(gif.id);
        window.setTimeout(() => setCopiedId((prev) => (prev === gif.id ? null : prev)), 1600);
      })
      .catch(() => {});
  };

  return (
    <div className="space-y-4">
      <div className="ng-surface border ng-border rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl p-0.5 ng-surface-alt border ng-border">
          <button
            type="button"
            onClick={() => setTab('favorites')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              tab === 'favorites' ? 'ng-btn-primary' : 'ng-muted'
            }`}
          >
            Favorites ({favorites.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('recent')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              tab === 'recent' ? 'ng-btn-primary' : 'ng-muted'
            }`}
          >
            Recent ({recent.length})
          </button>
        </div>
        {tab === 'recent' && recent.length > 0 && (
          <button
            type="button"
            onClick={clearRecent}
            className="text-xs font-semibold text-rose-500 hover:underline"
          >
            Clear history
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="ng-surface border ng-border rounded-2xl p-8 text-center space-y-2">
          <Star className="w-8 h-8 mx-auto ng-muted" />
          <p className="text-sm font-semibold">
            {tab === 'favorites' ? 'No saved GIFs or stickers yet' : 'No recent GIFs yet'}
          </p>
          <p className="text-xs ng-muted max-w-xs mx-auto">
            {tab === 'favorites'
              ? 'Tap the star icon in the GIPHY picker when messaging or commenting to keep favorites right here.'
              : 'GIFs and stickers you send in chats will show up here for fast reuse.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {items.map((gif) => (
            <div
              key={`${tab}-${gif.id}-${gif.url}`}
              className="rounded-2xl overflow-hidden border ng-border ng-surface flex flex-col"
            >
              <div
                className={`aspect-square overflow-hidden flex items-center justify-center ${
                  gif.type === 'stickers'
                    ? 'bg-[radial-gradient(#80808026_1px,transparent_1px)] [background-size:10px_10px] p-2'
                    : 'bg-black/10'
                }`}
              >
                <img
                  src={gif.previewUrl || gif.url}
                  alt={gif.title}
                  loading="lazy"
                  className={`w-full h-full ${gif.type === 'stickers' ? 'object-contain' : 'object-cover'}`}
                />
              </div>
              <div className="p-2 flex items-center justify-between gap-1.5 border-t ng-border">
                <span className="text-[11px] font-medium truncate">{gif.title}</span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => copyLink(gif)}
                    aria-label="Copy GIF link"
                    className="w-7 h-7 rounded-lg flex items-center justify-center ng-surface-alt border ng-border"
                  >
                    {copiedId === gif.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeItem(gif)}
                    aria-label="Remove GIF"
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-rose-500 ng-surface-alt border ng-border"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
