import { useMemo, useRef, useState, type TouchEvent } from 'react';
import {
  ChevronLeft,
  Clock,
  Frown,
  Heart,
  PartyPopper,
  Search,
  Smile,
  SmilePlus,
  Star,
  ThumbsUp,
  TrendingUp,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';

export interface BubbleSwatch {
  id: string;
  label: string;
  bg: string;
  textColor: string;
  dotColor: string;
}

// 5 swipeable pages × 6 swatches = 30 vivid Nanogram Bubble Editor colors
export const BUBBLE_COLOR_PAGES: BubbleSwatch[][] = [
  [
    { id: 'periwinkle', label: 'Periwinkle', bg: '#8b9dff', textColor: '#0b1020', dotColor: '#8b9dff' },
    { id: 'indigo', label: 'Indigo', bg: '#4f6bff', textColor: '#ffffff', dotColor: '#4f6bff' },
    { id: 'cobalt', label: 'Cobalt', bg: '#2f45c5', textColor: '#ffffff', dotColor: '#2f45c5' },
    { id: 'silver', label: 'Silver', bg: '#cbd5e1', textColor: '#0f172a', dotColor: '#cbd5e1' },
    { id: 'slate', label: 'Slate', bg: '#737d8c', textColor: '#ffffff', dotColor: '#737d8c' },
    { id: 'graphite', label: 'Graphite', bg: '#323741', textColor: '#ffffff', dotColor: '#323741' },
  ],
  [
    { id: 'peach', label: 'Peach', bg: '#ffc06b', textColor: '#1f1608', dotColor: '#ffc06b' },
    { id: 'tangerine', label: 'Tangerine', bg: '#ff7d00', textColor: '#ffffff', dotColor: '#ff7d00' },
    { id: 'burnt', label: 'Burnt Orange', bg: '#c84b00', textColor: '#ffffff', dotColor: '#c84b00' },
    { id: 'lemon', label: 'Lemon', bg: '#fff566', textColor: '#1f1c05', dotColor: '#fff566' },
    { id: 'gold', label: 'Gold', bg: '#ffd000', textColor: '#1f1805', dotColor: '#ffd000' },
    { id: 'amber', label: 'Amber', bg: '#a87c00', textColor: '#ffffff', dotColor: '#a87c00' },
  ],
  [
    { id: 'blush', label: 'Blush', bg: '#ff8ec6', textColor: '#260817', dotColor: '#ff8ec6' },
    { id: 'hotpink', label: 'Hot Pink', bg: '#ff007a', textColor: '#ffffff', dotColor: '#ff007a' },
    { id: 'berry', label: 'Berry', bg: '#a3004c', textColor: '#ffffff', dotColor: '#a3004c' },
    { id: 'coral', label: 'Coral', bg: '#ff8792', textColor: '#26090c', dotColor: '#ff8792' },
    { id: 'scarlet', label: 'Scarlet', bg: '#ff2332', textColor: '#ffffff', dotColor: '#ff2332' },
    { id: 'crimson', label: 'Crimson', bg: '#b8000c', textColor: '#ffffff', dotColor: '#b8000c' },
  ],
  [
    { id: 'lavender', label: 'Lavender', bg: '#b89cff', textColor: '#180c2e', dotColor: '#b89cff' },
    { id: 'violet', label: 'Violet', bg: '#8b4dff', textColor: '#ffffff', dotColor: '#8b4dff' },
    { id: 'deepviolet', label: 'Deep Violet', bg: '#5a00c8', textColor: '#ffffff', dotColor: '#5a00c8' },
    { id: 'orchid', label: 'Orchid', bg: '#ff96ff', textColor: '#260626', dotColor: '#ff96ff' },
    { id: 'fuchsia', label: 'Fuchsia', bg: '#e600c9', textColor: '#ffffff', dotColor: '#e600c9' },
    { id: 'plum', label: 'Plum', bg: '#8c007d', textColor: '#ffffff', dotColor: '#8c007d' },
  ],
  [
    { id: 'mint', label: 'Mint', bg: '#69ffa3', textColor: '#042411', dotColor: '#69ffa3' },
    { id: 'neon', label: 'Emerald', bg: '#00d95f', textColor: '#042110', dotColor: '#00d95f' },
    { id: 'forest', label: 'Forest', bg: '#008c3b', textColor: '#ffffff', dotColor: '#008c3b' },
    { id: 'sky', label: 'Sky', bg: '#73c2ff', textColor: '#061c2e', dotColor: '#73c2ff' },
    { id: 'azure', label: 'Azure', bg: '#009dff', textColor: '#ffffff', dotColor: '#009dff' },
    { id: 'ocean', label: 'Ocean', bg: '#005eb8', textColor: '#ffffff', dotColor: '#005eb8' },
  ],
];

export const ALL_BUBBLE_SWATCHES: BubbleSwatch[] = BUBBLE_COLOR_PAGES.flat();

export function findBubbleSwatch(hexOrId?: string | null): BubbleSwatch | undefined {
  if (!hexOrId) return undefined;
  const target = hexOrId.toLowerCase();
  return ALL_BUBBLE_SWATCHES.find((s) => s.id === target || s.bg.toLowerCase() === target);
}

export interface NanoReactionClip {
  id: string;
  emoji: string;
  title: string;
  category: 'trending' | 'happy' | 'love' | 'sad' | 'hype' | 'party';
  bg: string;
  tall?: boolean;
  tags: string[];
}

export const NANO_REACTION_CLIPS: NanoReactionClip[] = [
  { id: 'monday', emoji: '🧸', title: 'MONDAY ALREADY?', category: 'trending', bg: 'linear-gradient(150deg,#f59e0b,#ef4444)', tags: ['monday', 'tired', 'morning', 'mood'] },
  { id: 'biggrin', emoji: '😁', title: 'PURE CHAOS', category: 'happy', bg: 'linear-gradient(160deg,#22c55e,#0d9488)', tall: true, tags: ['happy', 'grin', 'funny', 'smile'] },
  { id: 'sideeye', emoji: '🤨', title: 'SIDE EYE', category: 'trending', bg: 'linear-gradient(155deg,#3b82f6,#1d4ed8)', tall: true, tags: ['look', 'sus', 'side eye', 'wait'] },
  { id: 'standcat', emoji: '😼', title: 'STANDING ON BIZ', category: 'hype', bg: 'linear-gradient(145deg,#334155,#0f172a)', tags: ['cat', 'boss', 'ready', 'locked in'] },
  { id: 'susdog', emoji: '🐶', title: 'WAIT A MINUTE', category: 'sad', bg: 'linear-gradient(150deg,#92400e,#451a03)', tags: ['dog', 'sus', 'hmm', 'really'] },
  { id: 'hearteyes', emoji: '😍', title: 'OBSESSED', category: 'love', bg: 'linear-gradient(150deg,#ec4899,#f43f5e)', tall: true, tags: ['love', 'crush', 'obsessed', 'heart'] },
  { id: 'firevibe', emoji: '🔥', title: 'TOO LIT', category: 'hype', bg: 'linear-gradient(145deg,#f97316,#dc2626)', tags: ['fire', 'lit', 'energy', 'hot'] },
  { id: 'confetti', emoji: '🎉', title: 'WE WON', category: 'party', bg: 'linear-gradient(145deg,#a855f7,#ec4899)', tags: ['party', 'win', 'celebrate', 'yay'] },
  { id: 'crying', emoji: '😭', title: 'SEND HELP', category: 'sad', bg: 'linear-gradient(155deg,#6366f1,#312e81)', tall: true, tags: ['cry', 'dead', 'sad', 'help'] },
  { id: 'disco', emoji: '🪩', title: 'OUTSIDE TONIGHT', category: 'party', bg: 'linear-gradient(145deg,#0ea5e9,#8b5cf6)', tags: ['dance', 'party', 'music', 'club'] },
  { id: 'sparkle', emoji: '✨', title: 'MAIN ERA', category: 'happy', bg: 'linear-gradient(145deg,#eab308,#ec4899)', tags: ['sparkle', 'glow', 'era', 'vibe'] },
  { id: 'hug', emoji: '💖', title: 'SOFT HOURS', category: 'love', bg: 'linear-gradient(150deg,#f472b6,#db2777)', tags: ['love', 'soft', 'sweet', 'miss'] },
  { id: 'crown', emoji: '👑', title: 'UNBOTHERED', category: 'hype', bg: 'linear-gradient(145deg,#f59e0b,#b45309)', tags: ['king', 'queen', 'boss', 'peace'] },
  { id: 'coffee', emoji: '☕', title: 'NEED COFFEE', category: 'sad', bg: 'linear-gradient(155deg,#78350f,#451a03)', tags: ['coffee', 'sleepy', 'morning', 'tired'] },
  { id: 'cool', emoji: '😎', title: 'EASY WORK', category: 'happy', bg: 'linear-gradient(145deg,#06b6d4,#2563eb)', tags: ['cool', 'chill', 'sunglasses', 'easy'] },
  { id: 'champagne', emoji: '🥂', title: 'TOAST TO US', category: 'party', bg: 'linear-gradient(145deg,#fbbf24,#f97316)', tags: ['cheers', 'party', 'celebrate', 'weekend'] },
];

type ClipTab = 'recent' | 'favorites' | 'trending' | 'happy' | 'love' | 'sad' | 'hype' | 'party';

const CLIP_RECENTS_KEY = 'ng_note_clip_recents';
const CLIP_FAVS_KEY = 'ng_note_clip_favs';

function readIdList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

interface NanoBubbleEditorProps {
  avatarUrl: string | null;
  displayName: string;
  noteText: string;
  initialColor: string;
  initialClipId: string;
  onApply: (color: string, clipId: string) => void;
  onClose: () => void;
}

export function NanoBubbleEditor({
  avatarUrl,
  displayName,
  noteText,
  initialColor,
  initialClipId,
  onApply,
  onClose,
}: NanoBubbleEditorProps) {
  const initialPageIdx = Math.max(
    0,
    BUBBLE_COLOR_PAGES.findIndex((page) =>
      page.some((s) => s.bg.toLowerCase() === initialColor.toLowerCase() || s.id === initialColor.toLowerCase())
    )
  );
  const [pageIdx, setPageIdx] = useState(initialPageIdx);
  const [selectedColor, setSelectedColor] = useState(initialColor);
  const [selectedClipId, setSelectedClipId] = useState(initialClipId);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [clipTab, setClipTab] = useState<ClipTab>('trending');
  const [clipQuery, setClipQuery] = useState('');
  const [recents, setRecents] = useState<string[]>(() => readIdList(CLIP_RECENTS_KEY));
  const [favs, setFavs] = useState<string[]>(() => readIdList(CLIP_FAVS_KEY));
  const touchXRef = useRef<number | null>(null);

  const activeSwatch = findBubbleSwatch(selectedColor);
  const activeClip = NANO_REACTION_CLIPS.find((c) => c.id === selectedClipId);
  const hasChanges = selectedColor !== initialColor || selectedClipId !== initialClipId;
  const hasSelection = Boolean(selectedColor || selectedClipId);

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    touchXRef.current = e.touches[0]?.clientX ?? null;
  };
  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (touchXRef.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchXRef.current;
    const delta = endX - touchXRef.current;
    if (delta < -40) setPageIdx((p) => (p + 1) % BUBBLE_COLOR_PAGES.length);
    if (delta > 40) setPageIdx((p) => (p - 1 + BUBBLE_COLOR_PAGES.length) % BUBBLE_COLOR_PAGES.length);
    touchXRef.current = null;
  };

  const selectClip = (clipId: string) => {
    setSelectedClipId(clipId);
    const nextRecents = [clipId, ...recents.filter((id) => id !== clipId)].slice(0, 12);
    setRecents(nextRecents);
    try {
      localStorage.setItem(CLIP_RECENTS_KEY, JSON.stringify(nextRecents));
    } catch {
      // ignore storage quota
    }
    setPickerOpen(false);
  };

  const toggleFav = (clipId: string) => {
    const next = favs.includes(clipId) ? favs.filter((id) => id !== clipId) : [clipId, ...favs];
    setFavs(next);
    try {
      localStorage.setItem(CLIP_FAVS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const visibleClips = useMemo(() => {
    const q = clipQuery.trim().toLowerCase();
    let list = NANO_REACTION_CLIPS;
    if (q) {
      list = list.filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.category.includes(q) ||
          c.tags.some((t) => t.includes(q))
      );
      return list;
    }
    switch (clipTab) {
      case 'recent':
        return recents
          .map((id) => NANO_REACTION_CLIPS.find((c) => c.id === id))
          .filter((c): c is NanoReactionClip => Boolean(c));
      case 'favorites':
        return favs
          .map((id) => NANO_REACTION_CLIPS.find((c) => c.id === id))
          .filter((c): c is NanoReactionClip => Boolean(c));
      case 'trending':
        return list;
      default:
        return list.filter((c) => c.category === clipTab);
    }
  }, [clipQuery, clipTab, favs, recents]);

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col text-white select-none"
      style={{ backgroundColor: '#0b0e13' }}
    >
      {/* Header */}
      <header className="h-14 px-3 flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to note composer"
          className="w-11 h-11 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
        >
          <ChevronLeft className="w-6 h-6" strokeWidth={2.2} />
        </button>
        <h2 className="text-[17px] font-bold tracking-tight">Bubble Editor</h2>
        <div className="w-11" />
      </header>

      {/* Centered Live Preview */}
      <div className="flex-1 flex flex-col items-center justify-center px-6">
        <div className="relative flex flex-col items-center">
          {/* Note thought bubble */}
          <div className="relative -mb-4 z-10">
            <div
              className="min-w-[128px] max-w-[196px] px-4 py-3 rounded-[26px] text-center shadow-2xl transition-colors duration-200"
              style={{
                background: activeSwatch ? activeSwatch.bg : '#1c2128',
                color: activeSwatch ? activeSwatch.textColor : '#d0d7de',
              }}
            >
              <span className="text-[19px] font-medium leading-tight break-words line-clamp-3">
                {noteText.trim() || 'Inspo needed...'}
              </span>
            </div>

            {/* Thought-bubble trailing dots */}
            <span
              className="absolute -bottom-2 left-6 w-3.5 h-3.5 rounded-full transition-colors duration-200"
              style={{ backgroundColor: activeSwatch ? activeSwatch.dotColor : '#1c2128' }}
            />
            <span
              className="absolute -bottom-4 left-9 w-2 h-2 rounded-full transition-colors duration-200"
              style={{ backgroundColor: activeSwatch ? activeSwatch.dotColor : '#1c2128' }}
            />

            {/* Floating Nano Clips reaction badge button */}
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              aria-label="Choose reaction clip"
              className="absolute -top-3.5 -left-4 w-10 h-10 rounded-full flex items-center justify-center border border-white/15 shadow-lg transition-transform active:scale-90"
              style={{ backgroundColor: activeClip ? 'transparent' : '#1c2128' }}
            >
              {activeClip ? (
                <span
                  className="w-10 h-10 rounded-full flex items-center justify-center text-xl shadow-md ng-sticker-anim"
                  style={{ background: activeClip.bg }}
                >
                  {activeClip.emoji}
                </span>
              ) : (
                <SmilePlus className="w-5 h-5 text-[#ec4899]" />
              )}
            </button>
          </div>

          <Avatar
            src={avatarUrl}
            name={displayName}
            size="xl"
            className="[&>div]:w-[96px] [&>div]:h-[96px] [&>div]:border-0 shadow-2xl"
          />

          <p className="mt-5 text-xs text-white/45 text-center">
            Tap the top-left badge to add a Nano Clip · Swipe swatches below
          </p>
        </div>
      </div>

      {/* Bottom Color Palette Carousel + Apply / Clear */}
      <div
        className="px-4 pb-6 pt-3 space-y-4 shrink-0"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <div className="flex items-center justify-center gap-2.5">
          {BUBBLE_COLOR_PAGES[pageIdx].map((swatch) => {
            const active =
              selectedColor.toLowerCase() === swatch.bg.toLowerCase() ||
              selectedColor.toLowerCase() === swatch.id;
            return (
              <button
                key={swatch.id}
                type="button"
                aria-label={swatch.label}
                title={swatch.label}
                onClick={() => setSelectedColor(active ? '' : swatch.bg)}
                className={`w-[46px] h-[46px] rounded-[13px] transition-all border-2 ${
                  active
                    ? 'border-white scale-105 shadow-lg'
                    : 'border-white/25 hover:scale-105'
                }`}
                style={{ backgroundColor: swatch.bg }}
              />
            );
          })}
        </div>

        {/* 5 Pagination Dots */}
        <div className="flex items-center justify-center gap-2.5" role="tablist" aria-label="Color palette pages">
          {BUBBLE_COLOR_PAGES.map((_, idx) => (
            <button
              key={idx}
              type="button"
              role="tab"
              aria-selected={pageIdx === idx}
              aria-label={`Palette page ${idx + 1}`}
              onClick={() => setPageIdx(idx)}
              className={`h-2 rounded-full transition-all ${
                pageIdx === idx ? 'w-2 bg-white/90' : 'w-2 bg-white/25 hover:bg-white/45'
              }`}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={() => onApply(selectedColor, selectedClipId)}
          disabled={!hasChanges && !hasSelection}
          className={`w-full h-12 rounded-2xl text-[15px] font-semibold transition-colors ${
            hasChanges || hasSelection
              ? 'bg-[#3b5bdb] hover:bg-[#4c6ef5] text-white'
              : 'bg-[#1a2240] text-white/40'
          }`}
        >
          Apply
        </button>

        <button
          type="button"
          onClick={() => {
            setSelectedColor('');
            setSelectedClipId('');
          }}
          className={`w-full h-10 text-[15px] font-semibold transition-colors ${
            hasSelection ? 'text-[#5b9bff] hover:text-[#7db3ff]' : 'text-[#2d3e66]'
          }`}
        >
          Clear
        </button>
      </div>

      {/* Nano Clips Reaction Picker Sheet (original Nanogram feature) */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-[80] bg-black/65 backdrop-blur-sm flex items-end"
          onClick={() => setPickerOpen(false)}
        >
          <div
            className="w-full max-w-lg mx-auto h-[84vh] rounded-t-[28px] flex flex-col overflow-hidden border-t border-white/10"
            style={{ backgroundColor: '#12161c' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drag handle */}
            <div className="pt-2.5 pb-1 flex justify-center shrink-0">
              <span className="w-10 h-1 rounded-full bg-white/25" />
            </div>

            {/* Search bar */}
            <div className="px-4 py-2 flex items-center gap-2 shrink-0">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-white/45 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={clipQuery}
                  onChange={(e) => setClipQuery(e.target.value)}
                  placeholder="Search Nano Clips & moods"
                  className="w-full h-11 pl-10 pr-9 rounded-2xl bg-[#1f2630] text-sm text-white placeholder:text-white/45 outline-none focus:ring-2 focus:ring-[#5b9bff]"
                />
                {clipQuery && (
                  <button
                    type="button"
                    onClick={() => setClipQuery('')}
                    aria-label="Clear search"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-white/55 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                aria-label="Close Nano Clips"
                className="w-10 h-10 rounded-full flex items-center justify-center text-white/70 hover:bg-white/10 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Category Icon Tabs */}
            <div className="flex items-center justify-between px-2 border-b border-white/10 shrink-0">
              {(
                [
                  { id: 'recent', icon: Clock, label: 'Recent' },
                  { id: 'favorites', icon: Star, label: 'Favorites' },
                  { id: 'trending', icon: TrendingUp, label: 'Trending' },
                  { id: 'happy', icon: Smile, label: 'Happy' },
                  { id: 'love', icon: Heart, label: 'Love' },
                  { id: 'sad', icon: Frown, label: 'Mood' },
                  { id: 'hype', icon: ThumbsUp, label: 'Hype' },
                  { id: 'party', icon: PartyPopper, label: 'Party' },
                ] as const
              ).map(({ id, icon: Icon, label }) => {
                const active = clipTab === id && !clipQuery.trim();
                return (
                  <button
                    key={id}
                    type="button"
                    aria-label={label}
                    title={label}
                    onClick={() => {
                      setClipTab(id);
                      setClipQuery('');
                    }}
                    className={`flex-1 h-11 flex items-center justify-center relative transition-colors ${
                      active ? 'text-white' : 'text-white/50 hover:text-white/80'
                    }`}
                  >
                    <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 1.8} />
                    {active && (
                      <span className="absolute bottom-0 left-2 right-2 h-[2px] rounded-full bg-white" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* 2-Column Masonry Grid */}
            <div className="flex-1 overflow-y-auto p-3">
              {visibleClips.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-6 gap-2 text-white/55">
                  <Star className="w-8 h-8 opacity-40" />
                  <p className="text-sm font-medium">
                    {clipTab === 'recent'
                      ? 'No recently used Nano Clips yet'
                      : clipTab === 'favorites'
                        ? 'Tap the star on any clip to save favorites'
                        : 'No matching Nano Clips'}
                  </p>
                </div>
              ) : (
                <div className="columns-2 gap-2.5 space-y-2.5">
                  {visibleClips.map((clip) => {
                    const isFav = favs.includes(clip.id);
                    const isSelected = selectedClipId === clip.id;
                    return (
                      <div
                        key={clip.id}
                        className={`relative break-inside-avoid rounded-2xl overflow-hidden group border transition-transform active:scale-[0.98] ${
                          isSelected ? 'border-white ring-2 ring-[#5b9bff]' : 'border-white/10'
                        }`}
                        style={{ background: clip.bg }}
                      >
                        <button
                          type="button"
                          onClick={() => selectClip(clip.id)}
                          className={`w-full flex flex-col items-center justify-center gap-2 p-4 text-center ${
                            clip.tall ? 'min-h-[210px]' : 'min-h-[146px]'
                          }`}
                        >
                          <span className="text-5xl drop-shadow-lg ng-sticker-anim">
                            {clip.emoji}
                          </span>
                          <span className="text-[13px] font-black uppercase tracking-wide text-white drop-shadow-md leading-tight">
                            {clip.title}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFav(clip.id);
                          }}
                          aria-label={isFav ? 'Remove from favorites' : 'Save to favorites'}
                          className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/35 backdrop-blur-sm flex items-center justify-center text-white hover:bg-black/55"
                        >
                          <Star
                            className="w-4 h-4"
                            fill={isFav ? '#facc15' : 'none'}
                            color={isFav ? '#facc15' : '#ffffff'}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
