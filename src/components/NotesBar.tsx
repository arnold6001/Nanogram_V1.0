import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  CirclePlay,
  CircleStop,
  Cloud,
  Copy,
  Loader2,
  MapPin,
  MessageCircle,
  MessageSquarePlus,
  Music,
  Palette,
  Pause,
  Play,
  Scissors,
  Search,
  Send,
  Star,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { PresenceCornerBadge } from './PresenceBadge';
import {
  findBubbleSwatch,
  NANO_REACTION_CLIPS,
  NanoBubbleEditor,
} from './NanoBubbleEditor';
import { SongPickerSheet, type MusicTrack } from './SongPickerSheet';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { toPlayableAudioUrl } from '../lib/audio';
import { isDataSaverEnabled } from '../lib/offlineCache';
import { registerManagedAudio, registerMediaStopCallback } from '../lib/mediaControl';
import { GiphyPickerSheet } from './GiphyPickerSheet';

type NoteAudience = 'friends' | 'close_friends' | 'inner_circle';
type NoteStyle = 'bubble' | 'glow' | 'minimal' | 'neon';
type NoteTheme =
  | 'obsidian'
  | 'sunset'
  | 'ocean'
  | 'forest'
  | 'rose'
  | 'midnight'
  | 'aurora'
  | 'gold'
  | 'magenta'
  | 'emerald';

interface CloudStatusNote {
  id: string;
  ownerUid: string;
  userId: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  mood: string;
  text: string;
  songTitle: string;
  songArtist: string;
  songUrl: string;
  songCoverUrl: string;
  songLyrics: string;
  clipStartSec?: number;
  clipLengthSec?: number;
  noteTheme: NoteTheme;
  location: string;
  stickerId: string;
  audience: NoteAudience;
  noteStyle: NoteStyle;
  updatedAtMs: number;
  isOnline?: boolean;
  lastActiveAt?: number | null;
}

interface ActiveContactItem {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  hasBadge: boolean;
  isOnline: boolean;
  lastActiveAt: number | null;
}

const MOOD_PRESETS = ['✨', '🎵', '☕', '🔥', '💭', '🌙', '📍', '💪', '🎉', '😌'];

const HIGHLIGHT_MOODS = new Set(['🎵', '🔥', '🎉', '✨']);

const NOTE_THEMES: Array<{
  id: NoteTheme;
  label: string;
  className: string;
  dotColor: string;
  swatch: string;
}> = [
  { id: 'obsidian', label: 'Obsidian', className: 'ng-note-bubble', dotColor: '#252b32', swatch: '#252b32' },
  { id: 'magenta', label: 'Magenta', className: 'ng-note-highlight', dotColor: '#c015c9', swatch: 'linear-gradient(135deg, #e017d6, #c015c9)' },
  { id: 'ocean', label: 'Ocean', className: 'ng-note-ocean', dotColor: '#0ea5e9', swatch: 'linear-gradient(135deg, #2563eb, #0ea5e9)' },
  { id: 'sunset', label: 'Sunset', className: 'ng-note-sunset', dotColor: '#ec4899', swatch: 'linear-gradient(135deg, #f97316, #ec4899)' },
  { id: 'emerald', label: 'Emerald', className: 'ng-note-emerald', dotColor: '#10b981', swatch: 'linear-gradient(135deg, #059669, #10b981)' },
];

const NOTE_STYLES: Array<{ id: NoteStyle; label: string }> = [
  { id: 'bubble', label: 'Classic' },
  { id: 'glow', label: 'Soft Glow' },
  { id: 'neon', label: 'Neon Ring' },
];

const LOCATION_PRESETS = [
  'Nairobi, Kenya',
  'Mombasa, Kenya',
  'Kisumu, Kenya',
  'Eldoret, Kenya',
  'Nakuru, Kenya',
  'Westlands, Nairobi',
  'Kilimani, Nairobi',
  'Home',
  'At the gym',
  'In transit',
  'Coffee spot',
  'Studio',
];

interface AnimatedSticker {
  id: string;
  emoji: string;
  label: string;
  bg: string;
}

const ANIMATED_STICKERS: AnimatedSticker[] = [
  { id: 'vibe', emoji: '🪩', label: 'Vibe', bg: 'linear-gradient(135deg, #6366f1, #ec4899)' },
  { id: 'fire', emoji: '🔥', label: 'Lit', bg: 'linear-gradient(135deg, #f97316, #ef4444)' },
  { id: 'heart', emoji: '💖', label: 'Love', bg: 'linear-gradient(135deg, #ec4899, #f43f5e)' },
  { id: 'music', emoji: '🎧', label: 'Spinning', bg: 'linear-gradient(135deg, #0ea5e9, #6366f1)' },
  { id: 'sparkle', emoji: '✨', label: 'Main Era', bg: 'linear-gradient(135deg, #f59e0b, #ec4899)' },
  { id: 'laugh', emoji: '😭', label: 'Dead', bg: 'linear-gradient(135deg, #3b82f6, #8b5cf6)' },
  { id: 'crown', emoji: '👑', label: 'King/Queen', bg: 'linear-gradient(135deg, #eab308, #f97316)' },
  { id: 'wave', emoji: '👋', label: 'Say Hi', bg: 'linear-gradient(135deg, #10b981, #0ea5e9)' },
  { id: 'moon', emoji: '🌙', label: 'Late Night', bg: 'linear-gradient(135deg, #312e81, #6366f1)' },
  { id: 'bolt', emoji: '⚡', label: 'Locked In', bg: 'linear-gradient(135deg, #facc15, #f97316)' },
  { id: 'party', emoji: '🎉', label: 'Celebrate', bg: 'linear-gradient(135deg, #a855f7, #ec4899)' },
  { id: 'chill', emoji: '☕', label: 'Chilling', bg: 'linear-gradient(135deg, #059669, #14b8a6)' },
];

const QUICK_REACTIONS = ['🔥', '❤️', '😂', '👏', '🎵', '😮'];

function isGifUrl(id: string | undefined): boolean {
  if (!id) return false;
  return id.startsWith('https://') || id.startsWith('http://') || id.startsWith('/');
}

function findSticker(id: string | undefined): AnimatedSticker | undefined {
  if (!id || isGifUrl(id)) return undefined;
  const base = ANIMATED_STICKERS.find((s) => s.id === id);
  if (base) return base;
  const clip = NANO_REACTION_CLIPS.find((c) => c.id === id);
  if (clip) return { id: clip.id, emoji: clip.emoji, label: clip.title, bg: clip.bg };
  return undefined;
}

const BUBBLE_COLOR_STORAGE_KEY = 'ng_note_bubble_color';
function loadSavedBubbleColor(userId?: number): string {
  if (!userId) return '';
  try {
    const raw = localStorage.getItem(BUBBLE_COLOR_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    return map[String(userId)] || '';
  } catch {
    return '';
  }
}
function persistSavedBubbleColor(userId: number, color: string): void {
  try {
    const raw = localStorage.getItem(BUBBLE_COLOR_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    if (color) map[String(userId)] = color;
    else delete map[String(userId)];
    localStorage.setItem(BUBBLE_COLOR_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}


interface SyncedLyricLine {
  timeSec: number;
  text: string;
}

function parseSyncedLyrics(raw: string): { isSynced: boolean; lines: SyncedLyricLine[] } {
  const trimmed = raw.trim();
  if (!trimmed) return { isSynced: false, lines: [] };
  const lrcRegex = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;
  const rawLines = trimmed.split(/\r?\n/);
  const timed: SyncedLyricLine[] = [];

  for (const line of rawLines) {
    const match = line.trim().match(lrcRegex);
    if (match) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const frac = match[3] ? Number(`0.${match[3]}`) : 0;
      const text = match[4].trim();
      if (text) timed.push({ timeSec: mins * 60 + secs + frac, text });
    }
  }

  if (timed.length >= 2) {
    return { isSynced: true, lines: timed };
  }
  return {
    isSynced: false,
    lines: rawLines
      .map((l) => l.replace(lrcRegex, '$4').trim())
      .filter(Boolean)
      .map((text, idx) => ({ timeSec: idx * -1, text })),
  };
}

function firstLyricSnippet(raw: string): string {
  const parsed = parseSyncedLyrics(raw);
  return parsed.lines[0]?.text || '';
}

/**
 * Computes the active lyric index smoothly synced to the audio playback currentTime.
 * - If LRC timestamps fall inside the playable clip window, matches timestamps with beat lookahead.
 * - If LRC timestamps belong to a full track (>30s) or lyrics are plain text, smoothly distributes
 *   lines proportionally across the active clip duration (e.g. 30s preview) so progression never lags.
 */
function computeActiveLyricIndex(
  parsed: { isSynced: boolean; lines: SyncedLyricLine[] },
  currentTimeSec: number,
  clipStartSec = 0,
  clipLengthSec = 30
): number {
  const lines = parsed.lines;
  if (lines.length === 0) return 0;

  const safeLen = Math.max(5, clipLengthSec || 30);
  const clipEndSec = clipStartSec + safeLen;

  if (parsed.isSynced) {
    const hasTimestampsInClip = lines.some(
      (l) => l.timeSec >= Math.max(0, clipStartSec - 2) && l.timeSec <= clipEndSec + 2
    );
    if (hasTimestampsInClip && lines[0].timeSec <= clipEndSec) {
      let idx = 0;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].timeSec <= currentTimeSec + 0.18) {
          idx = i;
        } else {
          break;
        }
      }
      return idx;
    }
  }

  // Fallback proportional progression smoothly synced to the clip playback clock
  const elapsed = Math.max(0, currentTimeSec - clipStartSec);
  const progress = Math.min(0.9999, elapsed / safeLen);
  return Math.min(lines.length - 1, Math.floor(progress * lines.length));
}

function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function resolveNoteTheme(note: Pick<CloudStatusNote, 'noteTheme' | 'mood'>) {
  const explicit = NOTE_THEMES.find((t) => t.id === note.noteTheme);
  if (explicit && explicit.id !== 'obsidian') return explicit;
  if (HIGHLIGHT_MOODS.has(note.mood)) {
    return NOTE_THEMES.find((t) => t.id === 'magenta')!;
  }
  return NOTE_THEMES[0];
}

function resolveNoteStyleClass(style?: NoteStyle): string {
  if (style === 'glow') return 'ng-note-style-glow';
  if (style === 'neon') return 'ng-note-style-neon';
  return '';
}

function EqualizerBars({ playing = true, color = 'currentColor' }: { playing?: boolean; color?: string }) {
  return (
    <span className="inline-flex items-end gap-[2px] h-3 shrink-0" aria-hidden="true">
      {[0, 0.22, 0.44].map((delay, idx) => (
        <span
          key={idx}
          className={`w-[2.5px] h-full rounded-full ${playing ? 'ng-eq-bar' : 'opacity-70'}`}
          style={{
            backgroundColor: color,
            animationDelay: `${delay}s`,
            transform: playing ? undefined : idx === 1 ? 'scaleY(0.85)' : 'scaleY(0.45)',
          }}
        />
      ))}
    </span>
  );
}

type ActiveTray = 'none' | 'palette' | 'location' | 'gif';

interface NotesBarProps {
  onNavigateProfile: (username: string) => void;
  onReplyInMessages?: (username: string) => void;
  variant?: 'feed' | 'inbox';
  activeChronicleUserIds?: number[];
  onOpenChronicle?: (userId: number) => void;
}

export function NotesBar({
  onNavigateProfile,
  onReplyInMessages,
  variant = 'feed',
  activeChronicleUserIds = [],
  onOpenChronicle,
}: NotesBarProps) {
  const { user } = useAuth();
  const [notes, setNotes] = useState<CloudStatusNote[]>([]);
  const [activeContacts, setActiveContacts] = useState<ActiveContactItem[]>([]);
  const [composerOpen, setComposerOpen] = useState(false);
  const [songPickerOpen, setSongPickerOpen] = useState(false);
  const [openTrimmerOnPick, setOpenTrimmerOnPick] = useState(false);
  const [activeTray, setActiveTray] = useState<ActiveTray>('none');

  // Note draft state
  const [mood, setMood] = useState('');
  const [text, setText] = useState('');
  const [noteTheme, setNoteTheme] = useState<NoteTheme>('obsidian');
  const [noteStyle, setNoteStyle] = useState<NoteStyle>('bubble');
  const [audience, setAudience] = useState<NoteAudience>('friends');
  const [location, setLocation] = useState('');
  const [stickerId, setStickerId] = useState('');
  const [selectedSong, setSelectedSong] = useState<MusicTrack | null>(null);
  const [songLyrics, setSongLyrics] = useState('');

  // Pickers state
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState('');
  const [bubbleEditorOpen, setBubbleEditorOpen] = useState(false);
  const [customBubbleColor, setCustomBubbleColor] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [selectedNote, setSelectedNote] = useState<CloudStatusNote | null>(null);
  const [copiedLyrics, setCopiedLyrics] = useState(false);
  const [floatingReaction, setFloatingReaction] = useState<string | null>(null);
  const [noteReplyText, setNoteReplyText] = useState('');
  const [noteReplySending, setNoteReplySending] = useState(false);
  const [noteReplyStatus, setNoteReplyStatus] = useState('');
  const [noteReplyError, setNoteReplyError] = useState('');

  // Shared audio streaming player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bubbleInputRef = useRef<HTMLTextAreaElement | null>(null);
  const activeClipRef = useRef<{ startSec: number; endSec: number } | null>(null);
  const intentionalStopRef = useRef(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(30);
  const [muted, setMuted] = useState(false);
  const [audioError, setAudioError] = useState('');
  const activeLyricRef = useRef<HTMLParagraphElement | null>(null);
  const lyricsScrollRef = useRef<HTMLDivElement | null>(null);

  const isCloudReady = Boolean(user);
  const isInbox = variant === 'inbox';

  const stopAudio = () => {
    intentionalStopRef.current = true;
    activeClipRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    setPlayingId(null);
    setAudioCurrentTime(0);
    setAudioError('');
  };

  const toggleStream = (id: string, url: string, startAtSec?: number, clipLenSec?: number) => {
    const playableUrl = toPlayableAudioUrl(url);
    if (!playableUrl) return;
    setAudioError('');
    intentionalStopRef.current = false;

    const clipStart = Math.max(0, Number(startAtSec) || 0);
    const clipLen = Number(clipLenSec);
    activeClipRef.current =
      Number.isFinite(clipLen) && clipLen > 0
        ? { startSec: clipStart, endSec: clipStart + clipLen }
        : null;

    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.preload = 'auto';
      registerManagedAudio(audioRef.current);
      registerMediaStopCallback(() => {
        setPlayingId(null);
      });
      audioRef.current.addEventListener('timeupdate', () => {
        const el = audioRef.current;
        if (!el) return;
        const now = el.currentTime || 0;
        const clip = activeClipRef.current;
        if (clip && now >= clip.endSec - 0.12 && !el.paused) {
          try {
            el.currentTime = clip.startSec;
            setAudioCurrentTime(clip.startSec);
            return;
          } catch {
            // ignore seek glitch
          }
        }
        setAudioCurrentTime(now);
      });
      audioRef.current.addEventListener('loadedmetadata', () => {
        const dur = audioRef.current?.duration;
        if (dur && Number.isFinite(dur) && dur > 0) setAudioDuration(dur);
      });
      audioRef.current.addEventListener('ended', () => {
        const el = audioRef.current;
        const clip = activeClipRef.current;
        if (el && clip) {
          try {
            el.currentTime = clip.startSec;
            void el.play().catch(() => setPlayingId(null));
            return;
          } catch {
            // fall through
          }
        }
        setPlayingId(null);
        setAudioCurrentTime(0);
      });
      audioRef.current.addEventListener('error', () => {
        if (intentionalStopRef.current || !audioRef.current?.getAttribute('src')) return;
        setPlayingId(null);
        setAudioError('Could not play this audio track right now.');
      });
    }

    const audio = audioRef.current;
    audio.muted = muted;

    if (playingId === id && !audio.paused) {
      audio.pause();
      setPlayingId(null);
      return;
    }

    const resolvedTarget = new URL(playableUrl, window.location.origin).href;
    const isNewSource = audio.src !== resolvedTarget;
    if (isNewSource) {
      audio.src = playableUrl;
      setAudioCurrentTime(clipStart);
      setAudioDuration(30);
    }

    const applySeek = () => {
      if (clipStart <= 0 && !isNewSource) return;
      try {
        const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 30;
        const boundedStart = Math.min(clipStart, Math.max(0, dur - 1));
        audio.currentTime = boundedStart;
        setAudioCurrentTime(boundedStart);
      } catch {
        // ignore seek before metadata settles
      }
    };

    if (clipStart > 0 && isNewSource) {
      audio.addEventListener('loadedmetadata', applySeek, { once: true });
    }

    audio
      .play()
      .then(() => {
        applySeek();
        setPlayingId(id);
      })
      .catch((err: unknown) => {
        setPlayingId(null);
        const name = err instanceof DOMException ? err.name : '';
        if (name !== 'NotAllowedError') {
          setAudioError('Could not play this audio track right now.');
        }
      });
  };

  const seekPreview = (timeSec: number) => {
    setAudioCurrentTime(timeSec);
    if (audioRef.current) {
      try {
        audioRef.current.currentTime = timeSec;
        if (activeClipRef.current) {
          const len = Math.max(5, activeClipRef.current.endSec - activeClipRef.current.startSec);
          activeClipRef.current = { startSec: timeSec, endSec: timeSec + len };
        }
      } catch {
        // ignore if audio not ready
      }
    }
  };

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = muted;
    }
  }, [muted]);

  useEffect(() => () => stopAudio(), []);

  // Smooth ~60fps audio clock while playing so live lyrics never lag behind 250ms timeupdate ticks
  useEffect(() => {
    if (!playingId) return;
    let rafId = 0;
    const tick = () => {
      const el = audioRef.current;
      if (el && !el.paused) {
        const now = el.currentTime || 0;
        const clip = activeClipRef.current;
        if (clip && now >= clip.endSec - 0.08) {
          try {
            el.currentTime = clip.startSec;
            setAudioCurrentTime(clip.startSec);
          } catch {
            setAudioCurrentTime(now);
          }
        } else {
          setAudioCurrentTime(now);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [playingId]);

  useEffect(() => {
    if (!composerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [composerOpen]);

  const loadNotes = async () => {
    if (!user) {
      setNotes([]);
      setActiveContacts([]);
      return;
    }
    try {
      const res = await apiRequest<{
        notes: Array<{
          userId: number;
          text: string;
          moodEmoji: string;
          bubbleColor: string;
          musicTitle: string;
          musicArtist: string;
          musicUrl?: string;
          musicCoverUrl?: string;
          musicLyrics?: string;
          location?: string;
          stickerId?: string;
          noteStyle?: string;
          clipStartSec?: number;
          clipLengthSec?: number;
          audience: 'public' | 'inner_circle';
          updatedAt: number;
          username: string;
          displayName: string;
          avatarUrl: string;
          isOnline?: boolean;
          lastActiveAt?: number | null;
        }>;
        activeContacts?: ActiveContactItem[];
      }>('/api/notes');
      setNotes(
        res.notes.map((r) => ({
          id: String(r.userId),
          ownerUid: String(r.userId),
          userId: r.userId,
          username: r.username,
          displayName: r.displayName,
          avatarUrl: r.avatarUrl,
          mood: r.moodEmoji || '',
          text: r.text || '',
          songTitle: r.musicTitle || '',
          songArtist: r.musicArtist || '',
          songUrl: r.musicUrl || '',
          songCoverUrl: r.musicCoverUrl || '',
          songLyrics: r.musicLyrics || '',
          clipStartSec: r.clipStartSec || 0,
          clipLengthSec: r.clipLengthSec || 30,
          noteTheme: (r.bubbleColor as NoteTheme) || 'obsidian',
          location: r.location || '',
          stickerId: r.stickerId || '',
          audience: r.audience === 'inner_circle' ? 'inner_circle' : 'friends',
          noteStyle: (r.noteStyle as NoteStyle) || 'bubble',
          updatedAtMs: r.updatedAt || Date.now(),
          isOnline: Boolean(r.isOnline),
          lastActiveAt: r.lastActiveAt ?? null,
        }))
      );
      setActiveContacts(Array.isArray(res.activeContacts) ? res.activeContacts : []);
    } catch {
      // ignore if offline
    }
  };

  useEffect(() => {
    void loadNotes();
    const pollMs = isDataSaverEnabled() ? 45000 : 20000;
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadNotes();
    }, pollMs);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const myNote = useMemo(() => {
    if (!user) return null;
    return notes.find((n) => n.userId === user.id) ?? null;
  }, [notes, user]);

  const otherNotes = useMemo(() => {
    if (!user) return notes;
    return notes.filter((n) => n.userId !== user.id);
  }, [notes, user]);

  const openComposer = () => {
    setError('');
    setLocationNotice('');
    setActiveTray('none');
    setSongPickerOpen(false);
    setOpenTrimmerOnPick(false);
    setMood(myNote?.mood || '');
    setText(myNote?.text || '');
    setNoteTheme(myNote?.noteTheme || 'obsidian');
    setNoteStyle(myNote?.noteStyle || 'bubble');
    setAudience(myNote?.audience || 'friends');
    setLocation(myNote?.location || '');
    setStickerId(myNote?.stickerId || '');
    setSongLyrics(myNote?.songLyrics || '');
    if (myNote?.songUrl && myNote?.songTitle) {
      setSelectedSong({
        id: 'current',
        title: myNote.songTitle,
        artist: myNote.songArtist,
        coverUrl: myNote.songCoverUrl,
        previewUrl: myNote.songUrl,
        clipStartSec: myNote.clipStartSec || 0,
        clipLengthSec: myNote.clipLengthSec || 15,
      });
    } else {
      setSelectedSong(null);
    }
    setComposerOpen(true);
    window.setTimeout(() => bubbleInputRef.current?.focus(), 60);
  };

  const closeComposer = () => {
    stopAudio();
    setSongPickerOpen(false);
    setOpenTrimmerOnPick(false);
    setActiveTray('none');
    setComposerOpen(false);
  };

  const openNoteViewer = (note: CloudStatusNote) => {
    setSelectedNote(note);
    setAudioError('');
    setCopiedLyrics(false);
    setFloatingReaction(null);
    setNoteReplyText('');
    setNoteReplyStatus('');
    setNoteReplyError('');
    if (note.songUrl) {
      toggleStream(`note:${note.id}`, note.songUrl, note.clipStartSec || 0, note.clipLengthSec || 30);
    } else {
      stopAudio();
    }
  };

  const closeNoteViewer = () => {
    stopAudio();
    setSelectedNote(null);
  };

  const toggleTray = (next: ActiveTray) => {
    setActiveTray((curr) => (curr === next ? 'none' : next));
  };

  const handleUseCurrentLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationNotice('Location is unavailable on this browser. Pick or type a place below.');
      return;
    }
    setLocating(true);
    setLocationNotice('');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;
          const resp = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}&zoom=12`
          );
          if (resp.ok) {
            const data = (await resp.json()) as {
              address?: { suburb?: string; city?: string; town?: string; county?: string; country?: string };
            };
            const a = data.address || {};
            const area = a.suburb || a.city || a.town || a.county || '';
            const place = [area, a.country].filter(Boolean).join(', ');
            if (place) {
              setLocation(place.slice(0, 60));
              setLocationNotice(`Detected: ${place}`);
              setLocating(false);
              return;
            }
          }
          setLocation(`${latitude.toFixed(2)}, ${longitude.toFixed(2)}`.slice(0, 60));
          setLocationNotice('Added current coordinates.');
        } catch {
          setLocationNotice('Could not look up city name—type it below.');
        } finally {
          setLocating(false);
        }
      },
      () => {
        setLocating(false);
        setLocationNotice('Location permission denied. Type or tap a preset place below.');
      },
      { timeout: 7000 }
    );
  };

  const canShare = Boolean(text.trim() || selectedSong || stickerId);

  const handleSave = async () => {
    if (!user || !canShare) return;
    setSaving(true);
    setError('');
    try {
      await apiRequest('/api/notes', {
        method: 'PUT',
        body: {
          text:
            text.trim() ||
            selectedSong?.title ||
            (isGifUrl(stickerId) ? 'GIF' : findSticker(stickerId)?.label ?? ''),
          moodEmoji: mood,
          bubbleColor: customBubbleColor || noteTheme,
          musicTitle: selectedSong?.title || '',
          musicArtist: selectedSong?.artist || '',
          musicUrl: selectedSong?.previewUrl || '',
          musicCoverUrl: selectedSong?.coverUrl || '',
          musicLyrics: songLyrics.trim(),
          location: location.trim(),
          stickerId,
          noteStyle,
          clipStartSec: selectedSong?.clipStartSec || 0,
          clipLengthSec: selectedSong?.clipLengthSec || 30,
          audience: audience === 'inner_circle' || audience === 'close_friends' ? 'inner_circle' : 'public',
        },
      });
      await loadNotes();
      closeComposer();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not share your note.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setSaving(true);
    setError('');
    try {
      await apiRequest('/api/notes', { method: 'DELETE' });
      await loadNotes();
      setText('');
      setMood('');
      setSelectedSong(null);
      setSongLyrics('');
      setLocation('');
      setStickerId('');
      closeComposer();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove your note.');
    } finally {
      setSaving(false);
    }
  };

  const parsedViewerLyrics = useMemo(
    () => parseSyncedLyrics(selectedNote?.songLyrics || ''),
    [selectedNote?.songLyrics]
  );

  const activeLyricIndex = useMemo(() => {
    if (parsedViewerLyrics.lines.length === 0) return -1;
    return computeActiveLyricIndex(
      parsedViewerLyrics,
      audioCurrentTime,
      selectedNote?.clipStartSec || 0,
      selectedNote?.clipLengthSec || Math.min(30, audioDuration || 30)
    );
  }, [parsedViewerLyrics, audioCurrentTime, selectedNote?.clipStartSec, selectedNote?.clipLengthSec, audioDuration]);

  // Container-scoped centered scrolling (prevents clipping or pushing the modal avatar/header)
  useEffect(() => {
    const container = lyricsScrollRef.current;
    const activeEl = activeLyricRef.current;
    if (!container || !activeEl || activeLyricIndex < 0) return;
    const targetTop = activeEl.offsetTop - container.clientHeight / 2 + activeEl.clientHeight / 2;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });
  }, [activeLyricIndex, selectedNote?.id]);

  const handleCopyLyrics = () => {
    if (!selectedNote?.songLyrics) return;
    const plainText = parsedViewerLyrics.lines.map((l) => l.text).join('\n');
    void navigator.clipboard
      ?.writeText(plainText)
      .then(() => {
        setCopiedLyrics(true);
        window.setTimeout(() => setCopiedLyrics(false), 1800);
      })
      .catch(() => {});
  };

  const triggerReaction = (emoji: string) => {
    setFloatingReaction(emoji);
    window.setTimeout(() => setFloatingReaction(null), 950);
    if (selectedNote && selectedNote.userId !== user?.id) {
      const noteContext = selectedNote.songTitle
        ? ` (${selectedNote.songTitle})`
        : selectedNote.text
          ? ` ("${selectedNote.text.slice(0, 32)}")`
          : '';
      void apiRequest('/api/messages', {
        method: 'POST',
        body: {
          receiverId: selectedNote.userId,
          body: `${emoji} Reacted to your Note${noteContext}`,
        },
      })
        .then(() => {
          setNoteReplyStatus(`Sent ${emoji} reaction to @${selectedNote.username}`);
          setNoteReplyError('');
        })
        .catch(() => {});
    }
  };

  const handleSendNoteReply = async () => {
    if (!selectedNote || !user || selectedNote.userId === user.id) return;
    const trimmed = noteReplyText.trim();
    if (!trimmed || noteReplySending) return;
    setNoteReplySending(true);
    setNoteReplyError('');
    setNoteReplyStatus('');
    try {
      const noteLabel = selectedNote.songTitle
        ? `🎵 ${selectedNote.songTitle}`
        : selectedNote.text
          ? `"${selectedNote.text.slice(0, 42)}"`
          : 'your Note';
      await apiRequest('/api/messages', {
        method: 'POST',
        body: {
          receiverId: selectedNote.userId,
          body: `💬 Replied to your Note (${noteLabel}): ${trimmed}`,
        },
      });
      setNoteReplyText('');
      setNoteReplyStatus(`Reply sent to @${selectedNote.username}!`);
    } catch (err) {
      setNoteReplyError(err instanceof Error ? err.message : 'Could not send reply right now.');
    } finally {
      setNoteReplySending(false);
    }
  };

  const renderBubbleContent = (note: CloudStatusNote, isPlaying: boolean) => {
    const sticker = findSticker(note.stickerId);
    const noteGifUrl = isGifUrl(note.stickerId) ? note.stickerId : '';
    const hasSong = Boolean(note.songTitle);
    const parsedNoteLyrics = hasSong ? parseSyncedLyrics(note.songLyrics || '') : { isSynced: false, lines: [] };
    const liveLyric = hasSong && parsedNoteLyrics.lines.length > 0
      ? parsedNoteLyrics.lines[
          isPlaying
            ? computeActiveLyricIndex(
                parsedNoteLyrics,
                audioCurrentTime,
                note.clipStartSec || 0,
                note.clipLengthSec || 30
              )
            : 0
        ]?.text || ''
      : '';
    const customNoteText = note.text && note.text !== 'GIF' && note.text !== note.songTitle ? note.text : '';
    const middleLine = liveLyric || customNoteText;

    // Clean Song + GIF (or Song + Sticker/Text) dual-media stacked card
    if (hasSong && (noteGifUrl || sticker)) {
      return (
        <span className="flex flex-col items-stretch gap-1.5 w-full leading-tight">
          {/* 1. Compact spinning album art + song title & artist ticker */}
          <span className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-5 h-5 rounded-full overflow-hidden shrink-0 border border-white/25 bg-white/10 flex items-center justify-center ${
                isPlaying ? 'animate-spin' : ''
              }`}
              style={isPlaying ? { animationDuration: '5s' } : undefined}
            >
              {note.songCoverUrl ? (
                <img src={note.songCoverUrl} alt="" className="w-full h-full object-cover" />
              ) : (
                <Music className="w-2.5 h-2.5 text-[#7db3ff]" />
              )}
            </span>
            <span className="min-w-0 flex-1 text-left">
              <span className="flex items-center gap-1 min-w-0">
                {isPlaying && <EqualizerBars playing color="#7db3ff" />}
                <span className="truncate font-bold text-[10px] text-white block">
                  {note.songTitle}
                </span>
              </span>
              <span className="text-[8.5px] text-white/65 truncate block">
                {note.songArtist || 'Playing clip'}
              </span>
            </span>
          </span>

          {/* 2. Centered live lyric line or note text */}
          {middleLine && (
            <span className="text-[9.5px] text-center italic text-white/95 line-clamp-1 px-0.5 transition-all">
              {liveLyric ? `“${liveLyric}”` : `${note.mood ? `${note.mood} ` : ''}${customNoteText}`}
            </span>
          )}

          {/* 3. Crisp, properly scaled GIF thumbnail or sticker framed cleanly underneath */}
          {noteGifUrl ? (
            <span className="w-full h-[46px] rounded-lg overflow-hidden bg-black/40 border border-white/10 block shrink-0">
              <img
                src={noteGifUrl}
                alt="GIF"
                className="w-full h-full object-cover block"
                loading="lazy"
              />
            </span>
          ) : sticker ? (
            <span className="flex justify-center pt-0.5">
              <span className="text-sm leading-none ng-sticker-anim">{sticker.emoji}</span>
            </span>
          ) : null}
        </span>
      );
    }

    // Song-only card
    if (hasSong) {
      return (
        <span className="flex flex-col items-center gap-0.5 w-full leading-tight">
          <span className="inline-flex items-center gap-1 max-w-full">
            <span
              className={`w-4 h-4 rounded-full overflow-hidden shrink-0 border border-white/25 bg-white/10 flex items-center justify-center ${
                isPlaying ? 'animate-spin' : ''
              }`}
              style={isPlaying ? { animationDuration: '5s' } : undefined}
            >
              {note.songCoverUrl ? (
                <img src={note.songCoverUrl} alt="" className="w-full h-full object-cover" />
              ) : (
                <Music className="w-2.5 h-2.5 text-[#7db3ff]" />
              )}
            </span>
            <EqualizerBars playing={isPlaying} color="#7db3ff" />
            <span className="truncate font-semibold text-[10px]">{note.songTitle}</span>
          </span>
          <span className="text-[9px] opacity-75 truncate max-w-full">
            {note.songArtist || customNoteText}
          </span>
          {middleLine && (
            <span className="text-[9px] opacity-95 italic line-clamp-1 max-w-full">
              {liveLyric ? `“${liveLyric}”` : customNoteText}
            </span>
          )}
        </span>
      );
    }

    // GIF-only or Text-only note
    return (
      <span className="flex flex-col items-center gap-1 w-full">
        {noteGifUrl ? (
          <span className="w-full h-[46px] rounded-lg overflow-hidden bg-black/35 border border-white/10 block shrink-0">
            <img src={noteGifUrl} alt="GIF" className="w-full h-full object-cover block" loading="lazy" />
          </span>
        ) : (
          sticker && <span className="text-base leading-none ng-sticker-anim">{sticker.emoji}</span>
        )}
        {(!noteGifUrl || customNoteText) && (
          <span className="line-clamp-2 break-words text-[10.5px] leading-tight">
            {note.mood ? `${note.mood} ` : ''}
            {note.text}
          </span>
        )}
      </span>
    );
  };

  const activeThemeObj = NOTE_THEMES.find((t) => t.id === noteTheme) || NOTE_THEMES[0];
  const activeStickerObj = findSticker(stickerId);
  const activeGifUrl = isGifUrl(stickerId) ? stickerId : '';
  const activeViewerPlaying = selectedNote ? playingId === `note:${selectedNote.id}` : false;
  const activeViewerSticker = findSticker(selectedNote?.stickerId);
  const activeViewerGifUrl = isGifUrl(selectedNote?.stickerId) ? selectedNote!.stickerId : '';

  return (
    <>
      <section
        aria-label="24-hour status notes"
        className={
          isInbox
            ? 'px-4 pt-2 pb-1 overflow-x-auto no-scrollbar'
            : 'ng-surface border ng-border rounded-2xl px-3.5 py-3 overflow-x-auto no-scrollbar'
        }
      >
        <div className="flex items-end gap-3.5 min-w-max">
          {/* Your Note bubble */}
          {(() => {
            const myHasDualMedia = Boolean(myNote?.songTitle && isGifUrl(myNote?.stickerId));
            const myColWidth = myHasDualMedia || (myNote && isGifUrl(myNote.stickerId)) ? 'w-[130px]' : myNote?.songTitle ? 'w-[114px]' : 'w-[90px]';
            const myDotBg =
              myNote && findBubbleSwatch(customBubbleColor || loadSavedBubbleColor(user?.id))
                ? findBubbleSwatch(customBubbleColor || loadSavedBubbleColor(user?.id))!.dotColor
                : myNote
                  ? resolveNoteTheme(myNote).dotColor
                  : '#252b32';
            return (
          <div className={`flex flex-col items-center gap-1.5 ${myColWidth} shrink-0 group`}>
            <div className="flex flex-col items-center w-full">
              <button
                type="button"
                onClick={openComposer}
                className={`relative w-full max-w-[130px] px-2 py-2 rounded-[18px] text-[11px] leading-[1.2] font-medium text-center transition-transform group-hover:-translate-y-0.5 z-10 overflow-hidden ${
                  myHasDualMedia
                    ? 'backdrop-blur-md bg-[#121722]/90 border border-white/15 shadow-lg text-white'
                    : myNote
                      ? `${resolveNoteTheme(myNote).className} ${resolveNoteStyleClass(myNote.noteStyle)}`
                      : 'ng-note-bubble'
                }`}
                style={(() => {
                  if (myHasDualMedia) return undefined;
                  const sw = findBubbleSwatch(customBubbleColor || loadSavedBubbleColor(user?.id));
                  return myNote && sw ? { background: sw.bg, color: sw.textColor } : undefined;
                })()}
                title={
                  myNote
                    ? myNote.songTitle
                      ? `${myNote.songTitle} · ${myNote.songArtist}`
                      : `${myNote.mood} ${myNote.text}`
                    : 'Share a note, song, location, or Nano Clip'
                }
              >
                {myNote ? (
                  renderBubbleContent(myNote, playingId === `note:${myNote.id}`)
                ) : (
                  <span className="inline-flex items-center gap-1 opacity-85">
                    <Music className="w-3 h-3 shrink-0" />
                    <span>Note...</span>
                  </span>
                )}
              </button>

              {/* Thought-bubble tail dots cleanly stacked BETWEEN card and avatar (zero overlap) */}
              <div className="relative h-3 w-full flex flex-col items-center pointer-events-none" aria-hidden="true">
                <span
                  className="w-2.5 h-2.5 rounded-full -mt-1 mr-6"
                  style={{ backgroundColor: myHasDualMedia ? 'rgba(30,41,59,0.9)' : myDotBg }}
                />
                <span
                  className="w-1.5 h-1.5 rounded-full mt-0.5 mr-4"
                  style={{ backgroundColor: myHasDualMedia ? 'rgba(30,41,59,0.85)' : myDotBg }}
                />
              </div>

              <div className="relative">
                {(() => {
                  const selfHasStory = Boolean(user && activeChronicleUserIds.includes(user.id));
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        if (selfHasStory && onOpenChronicle && user) {
                          onOpenChronicle(user.id);
                        } else if (myNote?.songUrl) {
                          openNoteViewer(myNote);
                        } else {
                          openComposer();
                        }
                      }}
                      aria-label={
                        selfHasStory
                          ? 'View your Chronicle'
                          : myNote?.songUrl
                            ? 'Play your song note'
                            : 'Edit your note'
                      }
                      className="rounded-full focus:outline-none active:scale-95 transition-transform"
                    >
                      <Avatar
                        src={user?.avatarUrl || null}
                        name={user?.displayName || 'You'}
                        size="lg"
                        ring={selfHasStory}
                        ringColor="green"
                        className={`[&>div]:w-[64px] [&>div]:h-[64px] ${
                          !selfHasStory && myNote?.audience === 'close_friends'
                            ? 'ring-2 ring-emerald-500 ring-offset-2 ring-offset-[var(--ng-bg)]'
                            : !selfHasStory
                              ? '[&>div]:border-0'
                              : ''
                        }`}
                      />
                    </button>
                  );
                })()}
                {myNote?.songUrl ? (
                  <button
                    type="button"
                    onClick={() =>
                      toggleStream(
                        `note:${myNote.id}`,
                        myNote.songUrl,
                        myNote.clipStartSec || 0,
                        myNote.clipLengthSec || 30
                      )
                    }
                    aria-label={playingId === `note:${myNote.id}` ? 'Pause your song' : 'Play your song'}
                    className="absolute bottom-0 left-0 w-6 h-6 rounded-full flex items-center justify-center border-2 shadow-md"
                    style={{
                      backgroundColor: 'var(--ng-brand-blue)',
                      borderColor: 'var(--ng-bg)',
                      color: '#ffffff',
                    }}
                  >
                    {playingId === `note:${myNote.id}` ? (
                      <Pause className="w-3 h-3" />
                    ) : (
                      <Play className="w-3 h-3 ml-[1px]" />
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={openComposer}
                    aria-label="Add note or song"
                    className="absolute bottom-0 left-0 w-5 h-5 rounded-full flex items-center justify-center border-2"
                    style={{
                      backgroundColor: 'var(--ng-surface-alt)',
                      borderColor: 'var(--ng-bg)',
                      color: 'var(--ng-text)',
                    }}
                  >
                    <MessageSquarePlus className="w-2.5 h-2.5" />
                  </button>
                )}
                {isCloudReady && user?.showActivity !== false && (
                  <PresenceCornerBadge isOnline={true} size="md" />
                )}
              </div>
            </div>
            <div className="flex flex-col items-center leading-tight max-w-full">
              <span className="text-[11px] font-medium truncate max-w-full">Your note</span>
              <span className="text-[10px] ng-muted truncate max-w-full inline-flex items-center gap-0.5">
                {myNote?.location ? (
                  <>
                    <MapPin className="w-2.5 h-2.5 shrink-0" />
                    <span className="truncate">{myNote.location.split(',')[0]}</span>
                  </>
                ) : myNote?.songTitle ? (
                  'Tap to play'
                ) : myNote ? (
                  'Tap to edit'
                ) : isCloudReady ? (
                  'Location off'
                ) : (
                  'Cloud off'
                )}
              </span>
            </div>
          </div>
            );
          })()}

          {/* Other live notes */}
          {otherNotes.map((note) => {
            const theme = resolveNoteTheme(note);
            const isPlaying = playingId === `note:${note.id}`;
            const hasDualMedia = Boolean(note.songTitle && isGifUrl(note.stickerId));
            const colWidth = hasDualMedia || isGifUrl(note.stickerId) ? 'w-[130px]' : note.songTitle ? 'w-[114px]' : 'w-[90px]';
            return (
              <div
                key={note.id}
                className={`flex flex-col items-center gap-1.5 ${colWidth} shrink-0 group`}
              >
                <div className="flex flex-col items-center w-full">
                  <button
                    type="button"
                    onClick={() => openNoteViewer(note)}
                    className={`relative w-full max-w-[130px] px-2 py-2 rounded-[18px] text-[11px] leading-[1.2] font-medium text-center transition-transform group-hover:-translate-y-0.5 z-10 overflow-hidden ${
                      hasDualMedia
                        ? 'backdrop-blur-md bg-[#121722]/90 border border-white/15 shadow-lg text-white'
                        : `${theme.className} ${resolveNoteStyleClass(note.noteStyle)}`
                    }`}
                    title={
                      note.songTitle
                        ? `${note.songTitle} · ${note.songArtist}`
                        : `${note.mood} ${note.text}`
                    }
                  >
                    {renderBubbleContent(note, isPlaying)}
                  </button>

                  {/* Thought-bubble tail dots cleanly stacked BETWEEN card and avatar (zero overlap) */}
                  <div className="relative h-3 w-full flex flex-col items-center pointer-events-none" aria-hidden="true">
                    <span
                      className="w-2.5 h-2.5 rounded-full -mt-1 mr-6"
                      style={{ backgroundColor: hasDualMedia ? 'rgba(30,41,59,0.9)' : theme.dotColor }}
                    />
                    <span
                      className="w-1.5 h-1.5 rounded-full mt-0.5 mr-4"
                      style={{ backgroundColor: hasDualMedia ? 'rgba(30,41,59,0.85)' : theme.dotColor }}
                    />
                  </div>

                  <div className="relative">
                    {(() => {
                      const peerHasStory = activeChronicleUserIds.includes(note.userId);
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            if (peerHasStory && onOpenChronicle) {
                              onOpenChronicle(note.userId);
                            } else {
                              openNoteViewer(note);
                            }
                          }}
                          aria-label={
                            peerHasStory
                              ? `View ${note.displayName}'s Chronicle`
                              : `Open ${note.displayName}'s note`
                          }
                          className="rounded-full focus:outline-none active:scale-95 transition-transform"
                        >
                          <Avatar
                            src={note.avatarUrl || null}
                            name={note.displayName}
                            size="lg"
                            ring={peerHasStory}
                            ringColor="green"
                            className={`[&>div]:w-[64px] [&>div]:h-[64px] ${
                              !peerHasStory && note.audience === 'close_friends'
                                ? 'ring-2 ring-emerald-500 ring-offset-2 ring-offset-[var(--ng-bg)]'
                                : !peerHasStory
                                  ? '[&>div]:border-0'
                                  : ''
                            }`}
                          />
                        </button>
                      );
                    })()}
                    {note.songUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          toggleStream(
                            `note:${note.id}`,
                            note.songUrl,
                            note.clipStartSec || 0,
                            note.clipLengthSec || 30
                          )
                        }
                        aria-label={isPlaying ? `Pause ${note.songTitle}` : `Play ${note.songTitle}`}
                        className="absolute bottom-0 left-0 w-6 h-6 rounded-full flex items-center justify-center border-2 shadow-md"
                        style={{
                          backgroundColor: isPlaying ? '#ec4899' : 'var(--ng-brand-blue)',
                          borderColor: 'var(--ng-bg)',
                          color: '#ffffff',
                        }}
                      >
                        {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3 ml-[1px]" />}
                      </button>
                    )}
                    <PresenceCornerBadge
                      isOnline={note.isOnline}
                      lastActiveAt={note.lastActiveAt}
                      isBot={['nano_ai', 'nanobot', 'nanogram_official'].includes(note.username.toLowerCase())}
                      size="md"
                    />
                  </div>
                </div>
                <div className="flex flex-col items-center leading-tight max-w-full">
                  <span className="text-[11px] font-medium truncate max-w-full">
                    {note.displayName.split(' ')[0] || note.username}
                  </span>
                  <span className="text-[10px] ng-muted truncate max-w-full inline-flex items-center gap-0.5">
                    {note.location ? (
                      <>
                        <MapPin className="w-2.5 h-2.5 shrink-0" />
                        <span className="truncate">{note.location.split(',')[0]}</span>
                      </>
                    ) : (
                      `@${note.username}`
                    )}
                  </span>
                </div>
              </div>
            );
          })}

          {/* Recently active / online friends without a current note */}
          {activeContacts.map((contact) => {
            const isBot = ['nano_ai', 'nanobot', 'nanogram_official'].includes(contact.username.toLowerCase());
            return (
              <div
                key={`active-${contact.id}`}
                className="flex flex-col items-center gap-1.5 w-[76px] shrink-0 group"
              >
                <div className="relative pt-11 flex flex-col items-center">
                  <button
                    type="button"
                    onClick={() =>
                      onReplyInMessages
                        ? onReplyInMessages(contact.username)
                        : onNavigateProfile(contact.username)
                    }
                    aria-label={`Chat with ${contact.displayName}`}
                    className="relative rounded-full focus:outline-none transition-transform group-hover:-translate-y-0.5"
                  >
                    <Avatar
                      src={contact.avatarUrl || null}
                      name={contact.displayName}
                      size="lg"
                      className="[&>div]:w-[64px] [&>div]:h-[64px] [&>div]:border-0"
                    />
                    <PresenceCornerBadge
                      isOnline={contact.isOnline}
                      lastActiveAt={contact.lastActiveAt}
                      isBot={isBot}
                      size="md"
                    />
                  </button>
                </div>
                <div className="flex flex-col items-center leading-tight max-w-full">
                  <span className="text-[11px] font-medium truncate max-w-full">
                    {contact.displayName.split(' ')[0] || contact.username}
                  </span>
                  <span className="text-[10px] ng-muted truncate max-w-full">
                    @{contact.username}
                  </span>
                </div>
              </div>
            );
          })}

          {!isCloudReady && (
            <span className="mb-5 flex items-center gap-2 px-3.5 py-2 rounded-full ng-surface-alt border ng-border text-xs font-medium ng-muted whitespace-nowrap">
              <Cloud className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ng-brand-blue)' }} />
              <span>Log in to share live Notes</span>
            </span>
          )}
        </div>
      </section>

      {/* FULL-SCREEN INSTAGRAM-STYLE NOTE COMPOSER */}
      {composerOpen && (
        <div
          className="fixed inset-0 z-[70] flex flex-col text-white"
          style={{ backgroundColor: '#090b0f' }}
          role="dialog"
          aria-modal="true"
          aria-label="Create a Note"
        >
          {/* Top Bar */}
          <div className="flex items-center justify-between px-5 pt-5 pb-2 shrink-0">
            <button
              type="button"
              onClick={closeComposer}
              aria-label="Close note creator"
              className="w-10 h-10 -ml-2 rounded-full flex items-center justify-center text-white/90 hover:bg-white/10 transition-colors"
            >
              <X className="w-7 h-7 stroke-[1.8]" />
            </button>

            <div className="flex items-center gap-2">
              {myNote && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleDelete()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              )}
            </div>
          </div>

          {!isCloudReady ? (
            <div className="flex-1 flex flex-col items-center justify-center px-6 text-center gap-4">
              <div className="w-16 h-16 rounded-full bg-white/8 border border-white/10 flex items-center justify-center">
                <Cloud className="w-8 h-8 text-[#5b9bff]" />
              </div>
              <div className="space-y-1.5 max-w-xs">
                <h2 className="font-display text-xl font-bold">Sign in for Notes</h2>
                <p className="text-sm text-white/65 leading-relaxed">
                  Share live 24-hour thoughts, mood bubbles, and song titles stored permanently on Nanogram Cloud SQL.
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Centerpiece Stage */}
              <div className="flex-1 overflow-y-auto flex flex-col items-center justify-center px-5 pb-6">
                <div className="flex flex-col items-center w-full max-w-sm">
                  {/* Live Editable Thought Bubble */}
                  <div className="relative mb-1 z-10 flex flex-col items-center">
                    <div
                      className={`relative min-w-[168px] max-w-[238px] px-4 py-3.5 rounded-[28px] transition-all duration-200 ${activeThemeObj.className} ${resolveNoteStyleClass(noteStyle)}`}
                    >
                      {/* Top-right white X remove button when a song is attached (matches Screenshot 2) */}
                      {selectedSong && (
                        <button
                          type="button"
                          onClick={() => {
                            stopAudio();
                            setSelectedSong(null);
                            setSongLyrics('');
                          }}
                          aria-label="Remove attached song"
                          className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-white text-[#111317] flex items-center justify-center shadow-lg hover:scale-105 transition-transform z-20"
                        >
                          <X className="w-3.5 h-3.5 stroke-[2.8]" />
                        </button>
                      )}

                      {activeGifUrl ? (
                        <div className="relative flex justify-center mb-1.5">
                          <img
                            src={activeGifUrl}
                            alt="Selected GIF"
                            className="max-h-24 max-w-[170px] rounded-xl object-cover shadow-md"
                          />
                          <button
                            type="button"
                            onClick={() => setStickerId('')}
                            aria-label="Remove GIF"
                            className="absolute -top-1.5 right-1 w-5 h-5 rounded-full bg-black/75 text-white flex items-center justify-center hover:bg-black"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : activeStickerObj ? (
                        <div className="flex justify-center mb-1">
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold text-white shadow-sm"
                            style={{ background: activeStickerObj.bg }}
                          >
                            <span className="ng-sticker-anim text-sm leading-none">{activeStickerObj.emoji}</span>
                            <span>{activeStickerObj.label}</span>
                          </span>
                        </div>
                      ) : null}

                      {selectedSong && (
                        <div className="flex flex-col items-center mb-1.5 w-full">
                          <button
                            type="button"
                            onClick={() =>
                              toggleStream(
                                `preview:${selectedSong.id}`,
                                selectedSong.previewUrl,
                                selectedSong.clipStartSec || 0,
                                selectedSong.clipLengthSec || 15
                              )
                            }
                            aria-label="Preview selected song"
                            className="flex items-center justify-center gap-1.5 max-w-full hover:opacity-90 transition-opacity"
                          >
                            {playingId === `preview:${selectedSong.id}` ? (
                              <CircleStop className="w-5 h-5 text-white shrink-0" />
                            ) : (
                              <CirclePlay className="w-5 h-5 text-white shrink-0" />
                            )}
                            <span className="text-[16px] font-bold tracking-tight truncate text-white">
                              {selectedSong.title}
                            </span>
                          </button>
                          <span className="text-[13px] text-white/65 truncate max-w-full mt-0.5">
                            {selectedSong.artist}
                          </span>
                        </div>
                      )}

                      <div className="flex items-start justify-center gap-1">
                        {mood && (
                          <span className="text-lg leading-[1.35] shrink-0" aria-hidden="true">
                            {mood}
                          </span>
                        )}
                        <textarea
                          ref={bubbleInputRef}
                          rows={selectedSong ? 1 : 2}
                          maxLength={60}
                          value={text}
                          onChange={(e) => setText(e.target.value)}
                          placeholder={selectedSong ? 'Note...' : 'New day, new note...'}
                          aria-label="Note text"
                          className={`w-full min-w-[120px] bg-transparent text-center font-medium leading-[1.28] placeholder:text-white/55 text-white outline-none resize-none overflow-hidden ${
                            selectedSong ? 'text-[16px]' : 'text-[19px]'
                          }`}
                        />
                      </div>

                      {firstLyricSnippet(songLyrics) && !selectedSong && (
                        <p className="text-[10.5px] italic text-white/80 text-center mt-1 line-clamp-1">
                          “{firstLyricSnippet(songLyrics)}”
                        </p>
                      )}

                      {/* Thought-bubble trailing dots */}
                      <span
                        aria-hidden="true"
                        className="absolute -bottom-2.5 left-9 w-4 h-4 rounded-full transition-colors"
                        style={{ backgroundColor: activeThemeObj.dotColor }}
                      />
                      <span
                        aria-hidden="true"
                        className="absolute -bottom-5 left-12 w-2.5 h-2.5 rounded-full transition-colors"
                        style={{ backgroundColor: activeThemeObj.dotColor }}
                      />
                    </div>
                  </div>

                  {/* Large Avatar with overlapping Palette button */}
                  <div className="relative mt-2">
                    <div
                      className={`rounded-full p-[3px] transition-all ${
                        audience === 'close_friends' ? 'ring-2 ring-emerald-500 ring-offset-4 ring-offset-[#090b0f]' : ''
                      }`}
                    >
                      <Avatar
                        src={user?.avatarUrl || null}
                        name={user?.displayName || 'You'}
                        size="lg"
                        className="[&>div]:w-[112px] [&>div]:h-[112px] [&>div]:border-0 shadow-2xl"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setActiveTray('none');
                        setBubbleEditorOpen(true);
                      }}
                      aria-label="Open Bubble Editor"
                      title="Open Bubble Editor & Nano Clips"
                      className="absolute bottom-1 right-1 w-9 h-9 rounded-full flex items-center justify-center border-[3px] border-[#090b0f] shadow-lg transition-transform hover:scale-105 bg-[#1c2128] text-pink-400"
                    >
                      <Palette className="w-4 h-4" />
                    </button>
                  </div>

                  {/* 3 Action Pill Buttons: Music (Pink), Location (Purple), GIF (Green) */}
                  <div className="flex items-center justify-center gap-3 mt-6">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTray('none');
                        setOpenTrimmerOnPick(false);
                        setSongPickerOpen(true);
                      }}
                      aria-label="Add song and lyrics"
                      className={`w-12 h-10 rounded-xl border flex items-center justify-center transition-all ${
                        songPickerOpen || selectedSong
                          ? 'bg-pink-500/20 border-pink-400/60 scale-105'
                          : 'bg-[#12161c] border-white/10 hover:border-white/25'
                      }`}
                    >
                      <Music className="w-5 h-5 text-[#ff2d78]" />
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleTray('location')}
                      aria-label="Add location"
                      className={`w-12 h-10 rounded-xl border flex items-center justify-center transition-all ${
                        activeTray === 'location' || location
                          ? 'bg-purple-500/20 border-purple-400/60 scale-105'
                          : 'bg-[#12161c] border-white/10 hover:border-white/25'
                      }`}
                    >
                      <MapPin className="w-5 h-5 text-[#9d6bff]" />
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleTray('gif')}
                      aria-label="Add animated GIF sticker"
                      className={`w-12 h-10 rounded-xl border flex items-center justify-center transition-all ${
                        activeTray === 'gif' || stickerId
                          ? 'bg-emerald-500/20 border-emerald-400/60 scale-105'
                          : 'bg-[#12161c] border-white/10 hover:border-white/25'
                      }`}
                    >
                      <span className="px-1 py-[1px] rounded border-[1.5px] border-[#22c55e] text-[9px] font-black tracking-tight text-[#22c55e] leading-none">
                        GIF
                      </span>
                    </button>
                  </div>

                  {/* Subtle active attachment pills & character counter */}
                  <div className="flex flex-wrap items-center justify-center gap-1.5 mt-4 min-h-[24px]">
                    {selectedSong && (
                      <span className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full bg-pink-500/15 border border-pink-400/30 text-[11px] font-medium text-pink-100">
                        <Music className="w-3 h-3 text-pink-400 shrink-0" />
                        <span className="max-w-[120px] truncate">{selectedSong.title}</span>
                        <span className="text-[10px] text-pink-200/75 font-mono-num">
                          {formatAudioTime(selectedSong.clipStartSec || 0)}–
                          {formatAudioTime((selectedSong.clipStartSec || 0) + (selectedSong.clipLengthSec || 15))}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTray('none');
                            setOpenTrimmerOnPick(true);
                            setSongPickerOpen(true);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-[10px] font-semibold"
                        >
                          <Scissors className="w-2.5 h-2.5" />
                          <span>Trim</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            stopAudio();
                            setSelectedSong(null);
                          }}
                          aria-label="Remove song"
                          className="p-0.5 rounded-full hover:bg-white/15"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    )}
                    {location && (
                      <span className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full bg-purple-500/15 border border-purple-400/30 text-[11px] font-medium text-purple-100">
                        <MapPin className="w-3 h-3 text-purple-400" />
                        <span className="max-w-[140px] truncate">{location}</span>
                        <button
                          type="button"
                          onClick={() => setLocation('')}
                          aria-label="Remove location"
                          className="p-0.5 rounded-full hover:bg-white/15"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    )}
                    {activeGifUrl ? (
                      <span className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-[11px] font-medium text-emerald-100">
                        <img src={activeGifUrl} alt="GIF" className="w-4 h-4 rounded object-cover" />
                        <span>GIF</span>
                        <button
                          type="button"
                          onClick={() => setStickerId('')}
                          aria-label="Remove GIF"
                          className="p-0.5 rounded-full hover:bg-white/15"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ) : activeStickerObj ? (
                      <span className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-[11px] font-medium text-emerald-100">
                        <span>{activeStickerObj.emoji}</span>
                        <span>{activeStickerObj.label}</span>
                        <button
                          type="button"
                          onClick={() => setStickerId('')}
                          aria-label="Remove sticker"
                          className="p-0.5 rounded-full hover:bg-white/15"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ) : null}
                    {text.length > 0 && (
                      <span className="text-[11px] text-white/40 font-mono-num px-1.5">
                        {text.length}/60
                      </span>
                    )}
                  </div>

                  {/* Interactive Drawer Tray */}
                  {activeTray === 'gif' && (
                    <div className="w-full mt-4">
                      <GiphyPickerSheet
                        selectedUrl={activeGifUrl}
                        onSelect={(url) => {
                          setStickerId(url);
                          setActiveTray('none');
                        }}
                        onClear={() => setStickerId('')}
                        onClose={() => setActiveTray('none')}
                      />
                    </div>
                  )}

                  {activeTray !== 'none' && activeTray !== 'gif' && (
                    <div className="w-full mt-4 rounded-3xl bg-[#13171e] border border-white/10 p-4 space-y-3 shadow-2xl">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-white/75">
                          {activeTray === 'palette' && 'Theme, Mood & Style'}
                          {activeTray === 'location' && 'Add Location'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveTray('none')}
                          aria-label="Close panel"
                          className="w-7 h-7 rounded-full bg-white/8 flex items-center justify-center text-white/70 hover:text-white"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* PALETTE TRAY: Bubble Color, Style & Mood */}
                      {activeTray === 'palette' && (
                        <div className="space-y-3.5">
                          <div className="space-y-1.5">
                            <span className="text-[11px] text-white/55 font-medium">Bubble color</span>
                            <div className="flex items-center gap-2.5">
                              {NOTE_THEMES.map((theme) => (
                                <button
                                  key={theme.id}
                                  type="button"
                                  onClick={() => setNoteTheme(theme.id)}
                                  title={theme.label}
                                  aria-label={`${theme.label} color`}
                                  className={`w-9 h-9 rounded-full border-2 transition-transform ${
                                    noteTheme === theme.id ? 'scale-110 border-white' : 'border-white/15 opacity-80'
                                  }`}
                                  style={{ background: theme.swatch }}
                                />
                              ))}
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <span className="text-[11px] text-white/55 font-medium">Bubble effect</span>
                            <div className="grid grid-cols-3 gap-1.5">
                              {NOTE_STYLES.map((st) => (
                                <button
                                  key={st.id}
                                  type="button"
                                  onClick={() => setNoteStyle(st.id)}
                                  className={`py-2 rounded-xl text-xs font-semibold border transition-colors ${
                                    noteStyle === st.id
                                      ? 'bg-[#5b9bff] border-[#5b9bff] text-white'
                                      : 'bg-white/5 border-white/10 text-white/70'
                                  }`}
                                >
                                  {st.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] text-white/55 font-medium">Mood emoji</span>
                              {mood && (
                                <button
                                  type="button"
                                  onClick={() => setMood('')}
                                  className="text-[11px] text-white/55 hover:text-white"
                                >
                                  Clear
                                </button>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {MOOD_PRESETS.map((emoji) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() => setMood((m) => (m === emoji ? '' : emoji))}
                                  className={`w-9 h-9 rounded-xl border text-base flex items-center justify-center ${
                                    mood === emoji
                                      ? 'bg-white/15 border-[#5b9bff]'
                                      : 'bg-white/5 border-white/10'
                                  }`}
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}


                      {/* LOCATION TRAY */}
                      {activeTray === 'location' && (
                        <div className="space-y-2.5">
                          <div className="flex gap-2">
                            <input
                              type="text"
                              maxLength={60}
                              value={location}
                              onChange={(e) => setLocation(e.target.value)}
                              placeholder="Type a city, spot, or status..."
                              className="flex-1 px-3.5 py-2 rounded-xl bg-white/8 border border-white/10 text-xs text-white placeholder:text-white/45 outline-none"
                            />
                            <button
                              type="button"
                              disabled={locating}
                              onClick={handleUseCurrentLocation}
                              className="px-3 py-2 rounded-xl bg-[#9d6bff] text-white text-xs font-semibold shrink-0 disabled:opacity-50"
                            >
                              {locating ? <Loader2 className="w-4 h-4 animate-spin" /> : 'GPS'}
                            </button>
                          </div>

                          {locationNotice && (
                            <p className="text-[11px] text-purple-200">{locationNotice}</p>
                          )}

                          <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                            {LOCATION_PRESETS.map((place) => (
                              <button
                                key={place}
                                type="button"
                                onClick={() => setLocation(place)}
                                className={`px-3 py-1.5 rounded-full text-[11px] font-medium border transition-colors ${
                                  location === place
                                    ? 'bg-purple-500/25 border-purple-400 text-white'
                                    : 'bg-white/5 border-white/10 text-white/75 hover:bg-white/10'
                                }`}
                              >
                                {place}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                    </div>
                  )}

                  {(error || audioError) && (
                    <p className="mt-3 text-xs px-3.5 py-2 rounded-xl bg-rose-500/20 border border-rose-400/35 text-rose-200 text-center">
                      {error || audioError}
                    </p>
                  )}
                </div>
              </div>

              {/* Bottom Bar: Audience Selector + Share Pill */}
              <div className="flex items-center justify-between px-5 py-4 border-t border-white/5 shrink-0 bg-[#090b0f]">
                <button
                  type="button"
                  onClick={() =>
                    setAudience((prev) => (prev === 'friends' ? 'close_friends' : 'friends'))
                  }
                  className="inline-flex items-center gap-2 text-sm font-medium text-white/90 hover:text-white transition-colors"
                >
                  {audience === 'close_friends' || audience === 'inner_circle' ? (
                    <>
                      <span className="w-5 h-5 rounded-full bg-emerald-500 flex items-center justify-center">
                        <Star className="w-3 h-3 text-white fill-white" />
                      </span>
                      <span>Inner Circle</span>
                    </>
                  ) : (
                    <>
                      <Users className="w-4 h-4 text-white/85" />
                      <span>Share with friends</span>
                    </>
                  )}
                  <ChevronRight className="w-4 h-4 text-white/55" />
                </button>

                <button
                  type="button"
                  disabled={!canShare || saving}
                  onClick={() => void handleSave()}
                  className={`px-6 py-2.5 rounded-full text-sm font-semibold transition-all min-w-[92px] ${
                    canShare && !saving
                      ? 'bg-[#4f6ef7] hover:bg-[#6180ff] text-white shadow-lg shadow-blue-600/30'
                      : 'bg-[#26304d] text-white/45 cursor-not-allowed'
                  }`}
                >
                  {saving ? 'Sharing...' : 'Share'}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Full Add Song & Clip Trimmer Bottom Sheet */}
      <SongPickerSheet
        open={composerOpen && songPickerOpen}
        initialSong={selectedSong}
        initialLyrics={songLyrics}
        initialOpenTrimmer={openTrimmerOnPick}
        playingId={playingId}
        audioCurrentTime={audioCurrentTime}
        audioDuration={audioDuration}
        onClose={() => {
          setOpenTrimmerOnPick(false);
          setSongPickerOpen(false);
        }}
        onToggleStream={toggleStream}
        onStopAudio={stopAudio}
        onSeekPreview={seekPreview}
        onConfirmSong={(track, lyrics) => {
          setSelectedSong(track);
          setSongLyrics(lyrics);
          setOpenTrimmerOnPick(false);
          setSongPickerOpen(false);
          window.setTimeout(() => bubbleInputRef.current?.focus(), 80);
        }}
      />

      {/* Full-Screen Bubble Editor (30 Color Swatches + Nano Clips Picker) */}
      {composerOpen && bubbleEditorOpen && (
        <NanoBubbleEditor
          avatarUrl={user?.avatarUrl || null}
          displayName={user?.displayName || 'You'}
          noteText={text}
          initialColor={customBubbleColor || loadSavedBubbleColor(user?.id)}
          initialClipId={stickerId}
          onClose={() => setBubbleEditorOpen(false)}
          onApply={(color, clipId) => {
            setCustomBubbleColor(color);
            if (user?.id) persistSavedBubbleColor(user.id, color);
            setStickerId(clipId);
            setBubbleEditorOpen(false);
          }}
        />
      )}

      {/* Now-Playing Note & Synced Lyrics Viewer Modal */}
      {selectedNote && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={closeNoteViewer}
        >
          <div
            className="relative w-full max-w-sm ng-surface border ng-border rounded-3xl p-5 space-y-4 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {floatingReaction && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 bottom-20 text-5xl animate-float-reaction z-20"
              >
                {floatingReaction}
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  const username = selectedNote.username;
                  closeNoteViewer();
                  onNavigateProfile(username);
                }}
                className="flex items-center gap-2.5 min-w-0 text-left"
              >
                <Avatar src={selectedNote.avatarUrl || null} name={selectedNote.displayName} size="sm" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold truncate">{selectedNote.displayName}</span>
                    {(selectedNote.audience === 'close_friends' || selectedNote.audience === 'inner_circle') && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[9px] font-bold">
                        <Star className="w-2.5 h-2.5 fill-current" />
                        Circle
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] ng-muted truncate">
                    @{selectedNote.username}
                    {selectedNote.location ? ` · ${selectedNote.location}` : ''}
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={closeNoteViewer}
                aria-label="Close note player"
                className="w-8 h-8 rounded-full ng-surface-alt flex items-center justify-center ng-muted hover:opacity-80"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Thought Text + Sticker/GIF Bubble */}
            {(selectedNote.text || activeViewerSticker || activeViewerGifUrl) && (
              <div
                className={`px-4 py-3 rounded-2xl text-sm font-medium text-center space-y-2 ${resolveNoteTheme(selectedNote).className} ${resolveNoteStyleClass(selectedNote.noteStyle)}`}
              >
                {activeViewerGifUrl ? (
                  <div className="flex justify-center">
                    <img
                      src={activeViewerGifUrl}
                      alt="Note GIF"
                      className="max-h-48 rounded-xl object-cover shadow-md"
                    />
                  </div>
                ) : activeViewerSticker ? (
                  <div className="flex justify-center">
                    <span
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold text-white"
                      style={{ background: activeViewerSticker.bg }}
                    >
                      <span className="ng-sticker-anim text-sm">{activeViewerSticker.emoji}</span>
                      <span>{activeViewerSticker.label}</span>
                    </span>
                  </div>
                ) : null}
                {selectedNote.text && (!activeViewerGifUrl || selectedNote.text !== 'GIF') && (
                  <div>
                    {selectedNote.mood ? `${selectedNote.mood} ` : ''}
                    {selectedNote.text}
                  </div>
                )}
              </div>
            )}

            {selectedNote.location && (
              <div className="flex justify-center">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-500/15 border border-purple-400/25 text-[11px] font-medium text-purple-300">
                  <MapPin className="w-3 h-3" />
                  <span>{selectedNote.location}</span>
                </span>
              </div>
            )}

            {/* Embedded Song Streamer */}
            {selectedNote.songUrl && (
              <div className="p-3.5 rounded-2xl ng-surface-alt border ng-border space-y-3">
                <div className="flex items-center gap-3">
                  {selectedNote.songCoverUrl ? (
                    <img
                      src={selectedNote.songCoverUrl}
                      alt={selectedNote.songTitle}
                      className={`w-14 h-14 rounded-xl object-cover shrink-0 shadow-md ${
                        activeViewerPlaying ? 'ring-2 ring-blue-500/70' : ''
                      }`}
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                      <Music className="w-6 h-6" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 text-sm font-bold">
                      <EqualizerBars playing={activeViewerPlaying} color="var(--ng-brand-blue)" />
                      <span className="truncate">{selectedNote.songTitle || 'Shared song'}</span>
                    </div>
                    <div className="text-xs ng-muted truncate flex items-center gap-1.5">
                      <span className="truncate">{selectedNote.songArtist || 'Playing preview'}</span>
                      {((selectedNote.clipStartSec || 0) > 0 || (selectedNote.clipLengthSec || 30) < 30) && (
                        <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-mono-num shrink-0">
                          {formatAudioTime(selectedNote.clipStartSec || 0)}–
                          {formatAudioTime((selectedNote.clipStartSec || 0) + (selectedNote.clipLengthSec || 15))}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                    className="w-8 h-8 rounded-full ng-surface border ng-border flex items-center justify-center ng-muted shrink-0"
                  >
                    {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                </div>

                {/* Scrubbable progress bar */}
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      toggleStream(
                        `note:${selectedNote.id}`,
                        selectedNote.songUrl,
                        selectedNote.clipStartSec || 0,
                        selectedNote.clipLengthSec || 30
                      )
                    }
                    aria-label={activeViewerPlaying ? 'Pause song' : 'Play song'}
                    className="w-10 h-10 rounded-full ng-btn-primary flex items-center justify-center shrink-0 shadow-md"
                  >
                    {activeViewerPlaying ? (
                      <Pause className="w-4 h-4" />
                    ) : (
                      <Play className="w-4 h-4 ml-[1px]" />
                    )}
                  </button>
                  <div className="flex-1 space-y-1">
                    <input
                      type="range"
                      min={0}
                      max={Math.max(1, audioDuration)}
                      step={0.1}
                      value={Math.min(audioCurrentTime, audioDuration)}
                      onChange={(e) => {
                        const nextTime = Number(e.target.value);
                        setAudioCurrentTime(nextTime);
                        if (audioRef.current) {
                          audioRef.current.currentTime = nextTime;
                        }
                      }}
                      aria-label="Seek song position"
                      className="w-full accent-blue-500 h-1.5 cursor-pointer"
                    />
                    <div className="flex justify-between text-[10px] ng-muted font-mono-num">
                      <span>{formatAudioTime(audioCurrentTime)}</span>
                      <span>{formatAudioTime(audioDuration)}</span>
                    </div>
                  </div>
                </div>

                {audioError && (
                  <p className="text-[11px] text-center" style={{ color: 'var(--ng-danger)' }}>
                    {audioError}
                  </p>
                )}
              </div>
            )}

            {/* Synced Live Lyrics Slideshow (centered viewport, never clips or overlaps avatar/header) */}
            {parsedViewerLyrics.lines.length > 0 && (
              <div className="rounded-2xl ng-surface-alt border ng-border p-3 space-y-2 overflow-hidden">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider ng-muted inline-flex items-center gap-1.5">
                    <EqualizerBars playing={activeViewerPlaying} color="var(--ng-brand-blue)" />
                    {parsedViewerLyrics.isSynced ? 'Synced Live Lyrics' : 'Lyrics Slideshow'}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyLyrics}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold ng-muted hover:opacity-100"
                  >
                    {copiedLyrics ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedLyrics ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                <div className="relative">
                  <div
                    ref={lyricsScrollRef}
                    className="relative h-36 overflow-y-auto no-scrollbar px-2 py-12 space-y-2.5 text-center scroll-smooth"
                  >
                    {parsedViewerLyrics.lines.map((line, index) => {
                      const isActive = index === activeLyricIndex;
                      const isNear = Math.abs(index - activeLyricIndex) === 1;
                      return (
                        <p
                          key={`${index}-${line.text.slice(0, 12)}`}
                          ref={isActive ? activeLyricRef : undefined}
                          onClick={() => {
                            const clipStart = selectedNote.clipStartSec || 0;
                            const clipLen = selectedNote.clipLengthSec || Math.min(30, audioDuration || 30);
                            const clipEnd = clipStart + Math.max(5, clipLen);
                            const hasTimestampsInClip =
                              parsedViewerLyrics.isSynced &&
                              parsedViewerLyrics.lines.some(
                                (l) => l.timeSec >= Math.max(0, clipStart - 2) && l.timeSec <= clipEnd + 2
                              );
                            const targetSec = hasTimestampsInClip && line.timeSec >= 0
                              ? line.timeSec
                              : clipStart + (index / Math.max(1, parsedViewerLyrics.lines.length)) * clipLen;
                            seekPreview(targetSec);
                          }}
                          className={`transition-all duration-300 leading-snug cursor-pointer px-2 rounded-lg ${
                            isActive
                              ? 'text-[14.5px] font-bold scale-[1.03] opacity-100'
                              : isNear
                                ? 'text-[12px] font-medium opacity-55'
                                : 'text-[11px] opacity-30'
                          }`}
                          style={isActive ? { color: '#7db3ff' } : undefined}
                        >
                          {line.text}
                        </p>
                      );
                    })}
                  </div>
                  {/* Soft fade masks so lines enter/exit smoothly without clipping behind header */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-8 bg-gradient-to-b from-[var(--ng-surface-alt)] to-transparent"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[var(--ng-surface-alt)] to-transparent"
                  />
                </div>
              </div>
            )}

            {/* Quick Reactions Row */}
            <div className="flex items-center justify-center gap-2">
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => triggerReaction(emoji)}
                  className="w-9 h-9 rounded-full ng-surface-alt border ng-border text-base hover:scale-110 transition-transform"
                  aria-label={`React with ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>

            {/* Inline DM Reply Bar */}
            {selectedNote.userId !== user?.id && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendNoteReply();
                }}
                className="space-y-1.5"
              >
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={noteReplyText}
                    onChange={(e) => setNoteReplyText(e.target.value)}
                    placeholder={`Reply to @${selectedNote.username}…`}
                    maxLength={500}
                    className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!noteReplyText.trim() || noteReplySending}
                    aria-label="Send reply to note"
                    className="px-3.5 py-2.5 rounded-xl ng-btn-primary text-xs font-semibold inline-flex items-center gap-1 shrink-0 disabled:opacity-45"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{noteReplySending ? 'Sending…' : 'Send'}</span>
                  </button>
                </div>
                {noteReplyStatus && (
                  <p className="text-[11px] text-emerald-400 text-center">{noteReplyStatus}</p>
                )}
                {noteReplyError && (
                  <p className="text-[11px] text-rose-400 text-center">{noteReplyError}</p>
                )}
              </form>
            )}

            <div className="grid grid-cols-2 gap-2">
              {selectedNote.userId !== user?.id && onReplyInMessages ? (
                <button
                  type="button"
                  onClick={() => {
                    const uname = selectedNote.username;
                    closeNoteViewer();
                    onReplyInMessages(uname);
                  }}
                  className="px-4 py-2.5 rounded-xl ng-surface-alt border ng-border text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[40px]"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Open chat</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const uname = selectedNote.username;
                    closeNoteViewer();
                    onNavigateProfile(uname);
                  }}
                  className="px-4 py-2.5 rounded-xl ng-btn-primary text-xs font-semibold min-h-[40px]"
                >
                  View profile
                </button>
              )}
              <button
                type="button"
                onClick={closeNoteViewer}
                className="px-4 py-2.5 rounded-xl border ng-border text-xs font-semibold min-h-[40px]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
