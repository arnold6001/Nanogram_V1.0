import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Cloud,
  Disc3,
  MessageCircle,
  MessageSquarePlus,
  Music,
  Pause,
  Play,
  Search,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { useAuth } from '../context/AuthContext';
import { useFirebase } from '../context/FirebaseContext';
import { apiRequest } from '../lib/api';
import {
  deleteMyStatusNote,
  listenToStatusNotes,
  saveMyStatusNote,
  type CloudStatusNote,
  type NoteTheme,
} from '../lib/firebase';

const MOOD_PRESETS = ['✨', '🎵', '☕', '🔥', '💭', '🌙', '📍', '💪', '🎉', '😌'];

const HIGHLIGHT_MOODS = new Set(['🎵', '🔥', '🎉', '✨']);

const NOTE_THEMES: Array<{ id: NoteTheme; label: string; className: string; dotColor: string; swatch: string }> = [
  { id: 'obsidian', label: 'Obsidian', className: 'ng-note-bubble', dotColor: '#252b32', swatch: '#252b32' },
  { id: 'magenta', label: 'Magenta', className: 'ng-note-highlight', dotColor: '#c015c9', swatch: 'linear-gradient(135deg, #e017d6, #c015c9)' },
  { id: 'ocean', label: 'Ocean', className: 'ng-note-ocean', dotColor: '#0ea5e9', swatch: 'linear-gradient(135deg, #2563eb, #0ea5e9)' },
  { id: 'sunset', label: 'Sunset', className: 'ng-note-sunset', dotColor: '#ec4899', swatch: 'linear-gradient(135deg, #f97316, #ec4899)' },
  { id: 'emerald', label: 'Emerald', className: 'ng-note-emerald', dotColor: '#10b981', swatch: 'linear-gradient(135deg, #059669, #10b981)' },
];

interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  coverUrl: string;
  previewUrl: string;
  durationSec?: number;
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

interface NotesBarProps {
  onNavigateProfile: (username: string) => void;
  onReplyInMessages?: (username: string) => void;
  variant?: 'feed' | 'inbox';
}

export function NotesBar({ onNavigateProfile, onReplyInMessages, variant = 'feed' }: NotesBarProps) {
  const { user } = useAuth();
  const { firebaseUser, connectGoogle } = useFirebase();
  const [notes, setNotes] = useState<CloudStatusNote[]>([]);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerTab, setComposerTab] = useState<'note' | 'music' | 'lyrics'>('note');
  const [mood, setMood] = useState('✨');
  const [text, setText] = useState('');
  const [noteTheme, setNoteTheme] = useState<NoteTheme>('obsidian');
  const [selectedSong, setSelectedSong] = useState<MusicTrack | null>(null);
  const [customSongUrl, setCustomSongUrl] = useState('');
  const [customSongTitle, setCustomSongTitle] = useState('');
  const [customSongArtist, setCustomSongArtist] = useState('');
  const [songLyrics, setSongLyrics] = useState('');

  // Music search state
  const [songQuery, setSongQuery] = useState('');
  const [songResults, setSongResults] = useState<MusicTrack[]>([]);
  const [searchingSongs, setSearchingSongs] = useState(false);
  const [songSearchError, setSongSearchError] = useState('');
  const [fetchingLyrics, setFetchingLyrics] = useState(false);
  const [lyricsNotice, setLyricsNotice] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [selectedNote, setSelectedNote] = useState<CloudStatusNote | null>(null);

  // Shared audio streaming player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(30);
  const [muted, setMuted] = useState(false);
  const [audioError, setAudioError] = useState('');
  const activeLyricRef = useRef<HTMLParagraphElement | null>(null);

  const isCloudReady = Boolean(firebaseUser?.emailVerified);
  const isInbox = variant === 'inbox';

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
    }
    setPlayingId(null);
    setAudioCurrentTime(0);
    setAudioError('');
  };

  const toggleStream = (id: string, url: string) => {
    if (!url) return;
    setAudioError('');
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.preload = 'metadata';
      audioRef.current.addEventListener('timeupdate', () => {
        setAudioCurrentTime(audioRef.current?.currentTime || 0);
      });
      audioRef.current.addEventListener('loadedmetadata', () => {
        const dur = audioRef.current?.duration;
        if (dur && Number.isFinite(dur)) setAudioDuration(dur);
      });
      audioRef.current.addEventListener('ended', () => {
        setPlayingId(null);
        setAudioCurrentTime(0);
      });
      audioRef.current.addEventListener('error', () => {
        setPlayingId(null);
        setAudioError('Could not stream this audio preview right now.');
      });
    }

    const audio = audioRef.current;
    audio.muted = muted;

    if (playingId === id && !audio.paused) {
      audio.pause();
      setPlayingId(null);
      return;
    }

    if (audio.src !== url) {
      audio.src = url;
      setAudioCurrentTime(0);
      setAudioDuration(30);
    }

    audio
      .play()
      .then(() => setPlayingId(id))
      .catch(() => {
        setPlayingId(null);
        setAudioError('Tap play again to start audio streaming.');
      });
  };

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = muted;
    }
  }, [muted]);

  useEffect(() => () => stopAudio(), []);

  useEffect(() => {
    if (!isCloudReady) {
      setNotes([]);
      return;
    }
    const unsubscribe = listenToStatusNotes(
      (nextNotes) => setNotes(nextNotes),
      () => {
        // Keep UI calm when offline or before rules deploy finishes
      }
    );
    return unsubscribe;
  }, [isCloudReady]);

  const myNote = useMemo(() => {
    if (!firebaseUser) return null;
    return notes.find((n) => n.ownerUid === firebaseUser.uid) ?? null;
  }, [notes, firebaseUser]);

  const otherNotes = useMemo(() => {
    if (!firebaseUser) return notes;
    return notes.filter((n) => n.ownerUid !== firebaseUser.uid);
  }, [notes, firebaseUser]);

  const openComposer = () => {
    setError('');
    setLyricsNotice('');
    setSongSearchError('');
    setComposerTab('note');
    setMood(myNote?.mood || '✨');
    setText(myNote?.text || '');
    setNoteTheme(myNote?.noteTheme || 'obsidian');
    setSongLyrics(myNote?.songLyrics || '');
    if (myNote?.songUrl && myNote?.songTitle) {
      setSelectedSong({
        id: 'current',
        title: myNote.songTitle,
        artist: myNote.songArtist,
        coverUrl: myNote.songCoverUrl,
        previewUrl: myNote.songUrl,
      });
      setCustomSongUrl('');
      setCustomSongTitle('');
      setCustomSongArtist('');
    } else {
      setSelectedSong(null);
      setCustomSongUrl('');
      setCustomSongTitle('');
      setCustomSongArtist('');
    }
    setComposerOpen(true);
  };

  const closeComposer = () => {
    stopAudio();
    setComposerOpen(false);
  };

  const openNoteViewer = (note: CloudStatusNote) => {
    setSelectedNote(note);
    setAudioError('');
    if (note.songUrl) {
      // Auto-start stream when user explicitly taps the note card
      toggleStream(`note:${note.id}`, note.songUrl);
    } else {
      stopAudio();
    }
  };

  const closeNoteViewer = () => {
    stopAudio();
    setSelectedNote(null);
  };

  const handleSongSearch = async (e?: FormEvent) => {
    e?.preventDefault();
    const q = songQuery.trim();
    if (q.length < 2) {
      setSongSearchError('Enter at least 2 characters to search songs.');
      return;
    }
    setSearchingSongs(true);
    setSongSearchError('');
    try {
      const res = await apiRequest<{ tracks: MusicTrack[] }>(
        `/api/music/search?q=${encodeURIComponent(q)}`
      );
      setSongResults(res.tracks);
      if (res.tracks.length === 0) {
        setSongSearchError('No matching songs found. Try another artist or title.');
      }
    } catch (err) {
      setSongSearchError(err instanceof Error ? err.message : 'Song search failed.');
    } finally {
      setSearchingSongs(false);
    }
  };

  const handleFetchLyrics = async () => {
    const title = selectedSong?.title || customSongTitle.trim();
    const artist = selectedSong?.artist || customSongArtist.trim();
    if (!title) {
      setLyricsNotice('Pick a song first or enter a song title to fetch lyrics.');
      return;
    }
    setFetchingLyrics(true);
    setLyricsNotice('');
    try {
      const res = await apiRequest<{ found: boolean; plainLyrics: string; syncedLyrics: string }>(
        `/api/music/lyrics?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`
      );
      const nextLyrics = res.syncedLyrics || res.plainLyrics;
      if (res.found && nextLyrics) {
        setSongLyrics(nextLyrics);
        setLyricsNotice(
          res.syncedLyrics
            ? 'Synced lyrics loaded! They highlight automatically as the song plays.'
            : 'Lyrics loaded! Feel free to trim or edit your favorite lines.'
        );
      } else {
        setLyricsNotice('Lyrics were not found automatically—type or paste your favorite lines below.');
      }
    } catch {
      setLyricsNotice('Could not reach lyrics service—paste your favorite lines below.');
    } finally {
      setFetchingLyrics(false);
    }
  };

  const applyCustomSong = () => {
    const url = customSongUrl.trim();
    const title = customSongTitle.trim();
    if (!url.startsWith('https://') || !title) {
      setSongSearchError('Enter an HTTPS audio URL (.mp3/.m4a) and a song title.');
      return;
    }
    setSongSearchError('');
    setSelectedSong({
      id: `custom-${Date.now()}`,
      title: title.slice(0, 80),
      artist: (customSongArtist.trim() || 'Custom track').slice(0, 60),
      coverUrl: '',
      previewUrl: url,
    });
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const trimmed = text.trim();
    if (!trimmed && !selectedSong) {
      setError('Write a short thought or attach a song before sharing.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await saveMyStatusNote(user, {
        mood,
        text: trimmed || selectedSong?.title || '',
        songTitle: selectedSong?.title || '',
        songArtist: selectedSong?.artist || '',
        songUrl: selectedSong?.previewUrl || '',
        songCoverUrl: selectedSong?.coverUrl || '',
        songLyrics: songLyrics.trim(),
        noteTheme,
      });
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
      await deleteMyStatusNote();
      setText('');
      setSelectedSong(null);
      setSongLyrics('');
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
    if (!parsedViewerLyrics.isSynced || parsedViewerLyrics.lines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < parsedViewerLyrics.lines.length; i++) {
      if (parsedViewerLyrics.lines[i].timeSec <= audioCurrentTime + 0.25) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [parsedViewerLyrics, audioCurrentTime]);

  useEffect(() => {
    if (activeLyricRef.current) {
      activeLyricRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeLyricIndex]);

  const renderBubbleContent = (note: CloudStatusNote, isPlaying: boolean) => {
    if (note.songTitle) {
      const lyricSnippet = firstLyricSnippet(note.songLyrics);
      return (
        <span className="flex flex-col items-center gap-0.5 leading-tight">
          <span className="inline-flex items-center gap-1 max-w-full">
            <EqualizerBars playing={isPlaying} />
            <span className="truncate font-semibold text-[10.5px]">{note.songTitle}</span>
          </span>
          <span className="text-[9.5px] opacity-80 truncate max-w-full">
            {note.songArtist || note.text}
          </span>
          {lyricSnippet && (
            <span className="text-[9px] opacity-90 italic line-clamp-1 max-w-full">
              “{lyricSnippet}”
            </span>
          )}
        </span>
      );
    }
    return (
      <span className="line-clamp-3 break-words">
        {note.mood ? `${note.mood} ` : ''}
        {note.text}
      </span>
    );
  };

  const activeViewerPlaying = selectedNote ? playingId === `note:${selectedNote.id}` : false;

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
        <div className="flex items-end gap-4 min-w-max">
          {/* Your Note bubble */}
          <div className="flex flex-col items-center gap-1.5 w-[86px] shrink-0 group">
            <div className="relative pt-11 flex flex-col items-center">
              <button
                type="button"
                onClick={openComposer}
                className={`absolute top-0 left-1/2 -translate-x-1/2 w-[86px] px-2 py-2 rounded-[18px] text-[11px] leading-[1.2] font-medium text-center transition-transform group-hover:-translate-y-0.5 z-10 ${
                  myNote ? resolveNoteTheme(myNote).className : 'ng-note-bubble'
                }`}
                title={
                  myNote
                    ? myNote.songTitle
                      ? `${myNote.songTitle} · ${myNote.songArtist}`
                      : `${myNote.mood} ${myNote.text}`
                    : 'Share a note, song, or lyrics'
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
                <span
                  aria-hidden="true"
                  className="absolute -bottom-1 left-4 w-2.5 h-2.5 rounded-full"
                  style={{
                    backgroundColor: myNote ? resolveNoteTheme(myNote).dotColor : '#252b32',
                  }}
                />
                <span
                  aria-hidden="true"
                  className="absolute -bottom-2.5 left-5 w-1.5 h-1.5 rounded-full"
                  style={{
                    backgroundColor: myNote ? resolveNoteTheme(myNote).dotColor : '#252b32',
                  }}
                />
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => (myNote?.songUrl ? openNoteViewer(myNote) : openComposer())}
                  aria-label={myNote?.songUrl ? 'Play your song note' : 'Edit your note'}
                  className="rounded-full focus:outline-none"
                >
                  <Avatar
                    src={user?.avatarUrl || null}
                    name={user?.displayName || 'You'}
                    size="lg"
                    className="[&>div]:w-[64px] [&>div]:h-[64px] [&>div]:border-0"
                  />
                </button>
                {myNote?.songUrl ? (
                  <button
                    type="button"
                    onClick={() => toggleStream(`note:${myNote.id}`, myNote.songUrl)}
                    aria-label={playingId === `note:${myNote.id}` ? 'Pause your song' : 'Play your song'}
                    className="absolute bottom-0 right-0 w-6 h-6 rounded-full flex items-center justify-center border-2 shadow-md"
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
                    className="absolute bottom-0 right-0 w-5 h-5 rounded-full flex items-center justify-center border-2"
                    style={{
                      backgroundColor: 'var(--ng-surface-alt)',
                      borderColor: 'var(--ng-bg)',
                      color: 'var(--ng-text)',
                    }}
                  >
                    <MessageSquarePlus className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="flex flex-col items-center leading-tight max-w-full">
              <span className="text-[11px] font-medium truncate max-w-full">Your note</span>
              <span className="text-[10px] ng-muted truncate max-w-full">
                {myNote?.songTitle
                  ? 'Tap to play'
                  : myNote
                    ? 'Tap to edit'
                    : isCloudReady
                      ? 'Add song'
                      : 'Cloud off'}
              </span>
            </div>
          </div>

          {/* Other live notes */}
          {otherNotes.map((note) => {
            const theme = resolveNoteTheme(note);
            const isPlaying = playingId === `note:${note.id}`;
            return (
              <div
                key={note.id}
                className="flex flex-col items-center gap-1.5 w-[86px] shrink-0 group"
              >
                <div className="relative pt-11 flex flex-col items-center">
                  <button
                    type="button"
                    onClick={() => openNoteViewer(note)}
                    className={`absolute top-0 left-1/2 -translate-x-1/2 w-[86px] px-2 py-2 rounded-[18px] text-[11px] leading-[1.2] font-medium text-center transition-transform group-hover:-translate-y-0.5 z-10 ${theme.className}`}
                    title={
                      note.songTitle
                        ? `${note.songTitle} · ${note.songArtist}`
                        : `${note.mood} ${note.text}`
                    }
                  >
                    {renderBubbleContent(note, isPlaying)}
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-1 left-4 w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: theme.dotColor }}
                    />
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-2.5 left-5 w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: theme.dotColor }}
                    />
                  </button>

                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => openNoteViewer(note)}
                      aria-label={`Open ${note.displayName}'s note`}
                      className="rounded-full focus:outline-none"
                    >
                      <Avatar
                        src={note.avatarUrl || null}
                        name={note.displayName}
                        size="lg"
                        className="[&>div]:w-[64px] [&>div]:h-[64px] [&>div]:border-0"
                      />
                    </button>
                    {note.songUrl ? (
                      <button
                        type="button"
                        onClick={() => toggleStream(`note:${note.id}`, note.songUrl)}
                        aria-label={isPlaying ? `Pause ${note.songTitle}` : `Play ${note.songTitle}`}
                        className="absolute bottom-0 right-0 w-6 h-6 rounded-full flex items-center justify-center border-2 shadow-md"
                        style={{
                          backgroundColor: isPlaying ? '#ec4899' : 'var(--ng-brand-blue)',
                          borderColor: 'var(--ng-bg)',
                          color: '#ffffff',
                        }}
                      >
                        {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3 ml-[1px]" />}
                      </button>
                    ) : (
                      <span
                        aria-hidden="true"
                        className="ng-online-dot absolute bottom-0 right-0 w-4 h-4 rounded-full"
                      />
                    )}
                  </div>
                </div>
                <div className="flex flex-col items-center leading-tight max-w-full">
                  <span className="text-[11px] font-medium truncate max-w-full">
                    {note.displayName.split(' ')[0] || note.username}
                  </span>
                  <span className="text-[10px] ng-muted truncate max-w-full">
                    @{note.username}
                  </span>
                </div>
              </div>
            );
          })}

          {!isCloudReady && (
            <button
              type="button"
              onClick={() => void connectGoogle()}
              className="mb-5 flex items-center gap-2 px-3.5 py-2 rounded-full ng-surface-alt border ng-border text-xs font-medium ng-muted hover:opacity-90 min-h-[40px] whitespace-nowrap"
            >
              <Cloud className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ng-brand-blue)' }} />
              <span>Connect Google for live Notes & Songs</span>
            </button>
          )}
        </div>
      </section>

      {/* Compose / Edit My Note + Song + Lyrics Modal */}
      {composerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={closeComposer}
        >
          <div
            className="w-full max-w-md max-h-[90vh] overflow-y-auto ng-surface border ng-border rounded-3xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold">
                  {myNote ? 'Update your 24h Note' : 'Share a Note with Music'}
                </h3>
                <p className="text-[11px] ng-muted">
                  Add a thought, streamable song preview, synced lyrics, and bubble theme.
                </p>
              </div>
              <button
                type="button"
                onClick={closeComposer}
                aria-label="Close note editor"
                className="w-9 h-9 rounded-full ng-muted flex items-center justify-center hover:opacity-80"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!isCloudReady ? (
              <div className="space-y-3 text-center py-4">
                <Cloud className="w-8 h-8 mx-auto" style={{ color: 'var(--ng-brand-blue)' }} />
                <p className="text-xs ng-muted">
                  Notes, songs, and lyrics sync live via Firebase Cloud Firestore. Connect your Google account to share a Note.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    void connectGoogle().then((ok) => {
                      if (ok) setError('');
                    });
                  }}
                  className="w-full px-4 py-2.5 rounded-xl text-xs font-semibold ng-btn-primary min-h-[42px]"
                >
                  Connect Google
                </button>
              </div>
            ) : (
              <form onSubmit={handleSave} className="space-y-4">
                {/* Live Mini Preview */}
                <div className="flex justify-center py-1">
                  <div
                    className={`px-4 py-2.5 rounded-[20px] max-w-[230px] text-xs font-medium text-center ${
                      NOTE_THEMES.find((t) => t.id === noteTheme)?.className || 'ng-note-bubble'
                    }`}
                  >
                    {selectedSong ? (
                      <div className="flex flex-col items-center gap-0.5">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <EqualizerBars playing={playingId === `preview:${selectedSong.id}`} />
                          <span className="truncate max-w-[170px]">{selectedSong.title}</span>
                        </span>
                        <span className="text-[10.5px] opacity-85 truncate max-w-[170px]">
                          {selectedSong.artist}
                        </span>
                        {firstLyricSnippet(songLyrics) && (
                          <span className="text-[10px] italic opacity-90 line-clamp-1 max-w-[180px]">
                            “{firstLyricSnippet(songLyrics)}”
                          </span>
                        )}
                      </div>
                    ) : (
                      <span>
                        {mood ? `${mood} ` : ''}
                        {text.trim() || 'Your note preview...'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Section Tabs */}
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl ng-surface-alt border ng-border">
                  {(
                    [
                      { id: 'note', label: 'Thought', icon: Sparkles },
                      { id: 'music', label: selectedSong ? 'Song ✓' : 'Song', icon: Music },
                      { id: 'lyrics', label: songLyrics.trim() ? 'Lyrics ✓' : 'Lyrics', icon: Disc3 },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = composerTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setComposerTab(item.id)}
                        className={`flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                          active ? 'ng-btn-primary' : 'ng-muted hover:opacity-90'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Tab 1: Note Thought + Mood + Theme */}
                {composerTab === 'note' && (
                  <div className="space-y-3.5">
                    <div className="flex flex-wrap gap-1.5">
                      {MOOD_PRESETS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => setMood(emoji)}
                          className="w-9 h-9 rounded-xl border text-base flex items-center justify-center transition-colors"
                          style={{
                            borderColor: mood === emoji ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                            backgroundColor: mood === emoji ? 'var(--ng-surface-alt)' : 'transparent',
                          }}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-1">
                      <input
                        type="text"
                        value={text}
                        onChange={(e) => setText(e.target.value)}
                        maxLength={60}
                        placeholder="What's on your mind? (optional if a song is attached)"
                        className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
                        style={{ color: 'var(--ng-text)' }}
                        autoFocus
                      />
                      <div className="flex justify-between text-[11px] ng-muted px-1">
                        <span>Synced live for 24 hours</span>
                        <span className="font-mono-num">{text.length}/60</span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-[11px] font-semibold ng-muted">Bubble color</span>
                      <div className="flex items-center gap-2">
                        {NOTE_THEMES.map((theme) => (
                          <button
                            key={theme.id}
                            type="button"
                            onClick={() => setNoteTheme(theme.id)}
                            aria-label={`${theme.label} theme`}
                            title={theme.label}
                            className={`w-8 h-8 rounded-full border-2 transition-transform ${
                              noteTheme === theme.id ? 'scale-110 border-white' : 'border-transparent opacity-80'
                            }`}
                            style={{ background: theme.swatch }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Tab 2: Real Song Search & Stream Preview */}
                {composerTab === 'music' && (
                  <div className="space-y-3">
                    {selectedSong && (
                      <div className="flex items-center gap-2.5 p-2.5 rounded-2xl ng-surface-alt border ng-border">
                        {selectedSong.coverUrl ? (
                          <img
                            src={selectedSong.coverUrl}
                            alt={selectedSong.title}
                            className="w-11 h-11 rounded-xl object-cover shrink-0"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                            <Music className="w-5 h-5" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold truncate">{selectedSong.title}</div>
                          <div className="text-[11px] ng-muted truncate">{selectedSong.artist}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            toggleStream(`preview:${selectedSong.id}`, selectedSong.previewUrl)
                          }
                          aria-label={playingId === `preview:${selectedSong.id}` ? 'Pause song preview' : 'Play song preview'}
                          className="w-8 h-8 rounded-full ng-btn-primary flex items-center justify-center shrink-0"
                        >
                          {playingId === `preview:${selectedSong.id}` ? (
                            <Pause className="w-3.5 h-3.5" />
                          ) : (
                            <Play className="w-3.5 h-3.5 ml-[1px]" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            stopAudio();
                            setSelectedSong(null);
                          }}
                          aria-label="Remove song"
                          className="w-8 h-8 rounded-full ng-muted flex items-center justify-center hover:opacity-80 shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <Search className="w-4 h-4 ng-muted absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={songQuery}
                          onChange={(e) => setSongQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleSongSearch();
                            }
                          }}
                          placeholder="Search song or artist (e.g. Djo, Burna Boy)"
                          className="w-full pl-9 pr-3 py-2 rounded-xl border ng-border ng-surface-alt text-xs outline-none min-h-[40px]"
                          style={{ color: 'var(--ng-text)' }}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleSongSearch()}
                        disabled={searchingSongs}
                        className="px-3.5 py-2 rounded-xl text-xs font-semibold ng-btn-primary min-h-[40px] disabled:opacity-50"
                      >
                        {searchingSongs ? '...' : 'Search'}
                      </button>
                    </div>

                    {songSearchError && (
                      <p className="text-[11px]" style={{ color: 'var(--ng-danger)' }}>
                        {songSearchError}
                      </p>
                    )}

                    {songResults.length > 0 && (
                      <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
                        {songResults.map((track) => {
                          const isSelected = selectedSong?.previewUrl === track.previewUrl;
                          const isPreviewPlaying = playingId === `preview:${track.id}`;
                          return (
                            <div
                              key={track.id}
                              className={`flex items-center gap-2.5 p-2 rounded-xl border transition-colors ${
                                isSelected ? 'border-blue-500 ng-surface-alt' : 'ng-border hover:bg-white/5'
                              }`}
                            >
                              {track.coverUrl ? (
                                <img
                                  src={track.coverUrl}
                                  alt={track.title}
                                  className="w-10 h-10 rounded-lg object-cover shrink-0"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
                                  <Music className="w-4 h-4" />
                                </div>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedSong(track);
                                  setLyricsNotice('');
                                }}
                                className="min-w-0 flex-1 text-left"
                              >
                                <div className="text-xs font-semibold truncate">{track.title}</div>
                                <div className="text-[11px] ng-muted truncate">{track.artist}</div>
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleStream(`preview:${track.id}`, track.previewUrl)}
                                aria-label={isPreviewPlaying ? `Pause ${track.title}` : `Preview ${track.title}`}
                                className="w-8 h-8 rounded-full ng-surface-alt border ng-border flex items-center justify-center shrink-0"
                              >
                                {isPreviewPlaying ? (
                                  <Pause className="w-3.5 h-3.5" />
                                ) : (
                                  <Play className="w-3.5 h-3.5 ml-[1px]" />
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Optional direct HTTPS audio stream link */}
                    <details className="text-[11px] ng-muted pt-1">
                      <summary className="cursor-pointer hover:opacity-90 font-medium">
                        Or paste a direct HTTPS audio link (.mp3 / .m4a)
                      </summary>
                      <div className="mt-2 space-y-2">
                        <input
                          type="url"
                          value={customSongUrl}
                          onChange={(e) => setCustomSongUrl(e.target.value)}
                          placeholder="https://example.com/song.mp3"
                          className="w-full px-3 py-2 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
                          style={{ color: 'var(--ng-text)' }}
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={customSongTitle}
                            onChange={(e) => setCustomSongTitle(e.target.value)}
                            maxLength={80}
                            placeholder="Song title"
                            className="px-3 py-2 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
                            style={{ color: 'var(--ng-text)' }}
                          />
                          <input
                            type="text"
                            value={customSongArtist}
                            onChange={(e) => setCustomSongArtist(e.target.value)}
                            maxLength={60}
                            placeholder="Artist name"
                            className="px-3 py-2 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
                            style={{ color: 'var(--ng-text)' }}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={applyCustomSong}
                          className="w-full py-2 rounded-xl border ng-border text-xs font-semibold hover:opacity-85"
                        >
                          Use audio link
                        </button>
                      </div>
                    </details>
                  </div>
                )}

                {/* Tab 3: Lyrics (auto-fetch or manual / LRC timed) */}
                {composerTab === 'lyrics' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] ng-muted">
                        Supports plain lyrics or timed <span className="font-mono-num">[00:12.00]</span> lines
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleFetchLyrics()}
                        disabled={fetchingLyrics || (!selectedSong && !customSongTitle.trim())}
                        className="px-3 py-1.5 rounded-full text-[11px] font-semibold ng-btn-primary disabled:opacity-45 shrink-0"
                      >
                        {fetchingLyrics ? 'Fetching...' : 'Fetch lyrics'}
                      </button>
                    </div>

                    {lyricsNotice && (
                      <p className="text-[11px] px-3 py-2 rounded-xl ng-surface-alt border ng-border ng-muted">
                        {lyricsNotice}
                      </p>
                    )}

                    <textarea
                      rows={5}
                      maxLength={1200}
                      value={songLyrics}
                      onChange={(e) => setSongLyrics(e.target.value)}
                      placeholder={
                        selectedSong
                          ? `Add favorite lyrics for ${selectedSong.title}...`
                          : 'Paste your favorite song lyrics or [00:05.00] synced lines...'
                      }
                      className="w-full px-3.5 py-2.5 rounded-2xl border ng-border ng-surface-alt text-xs leading-relaxed outline-none resize-none"
                      style={{ color: 'var(--ng-text)' }}
                    />
                    <div className="flex justify-between text-[11px] ng-muted px-1">
                      <span>First line previews on your bubble</span>
                      <span className="font-mono-num">{songLyrics.length}/1200</span>
                    </div>
                  </div>
                )}

                {(error || audioError) && (
                  <p
                    className="text-xs px-3 py-2 rounded-lg"
                    style={{ color: 'var(--ng-danger)', backgroundColor: 'var(--ng-danger-bg)' }}
                  >
                    {error || audioError}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  {myNote ? (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleDelete()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border ng-border text-xs font-semibold min-h-[40px]"
                      style={{ color: 'var(--ng-danger)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  ) : (
                    <span />
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={closeComposer}
                      className="px-3.5 py-2 rounded-xl border ng-border text-xs font-semibold min-h-[40px]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving || (!text.trim() && !selectedSong)}
                      className="px-4 py-2 rounded-xl text-xs font-semibold ng-btn-primary disabled:opacity-45 min-h-[40px]"
                    >
                      {saving ? 'Sharing...' : myNote ? 'Update' : 'Share Note'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Now-Playing Note & Synced Lyrics Viewer Modal */}
      {selectedNote && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={closeNoteViewer}
        >
          <div
            className="w-full max-w-sm ng-surface border ng-border rounded-3xl p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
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
                  <div className="text-sm font-bold truncate">{selectedNote.displayName}</div>
                  <div className="text-[11px] ng-muted truncate">@{selectedNote.username}</div>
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

            {/* Thought Text Bubble */}
            {selectedNote.text && (
              <div
                className={`px-4 py-2.5 rounded-2xl text-sm font-medium text-center ${
                  resolveNoteTheme(selectedNote).className
                }`}
              >
                {selectedNote.mood ? `${selectedNote.mood} ` : ''}
                {selectedNote.text}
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
                    <div className="text-xs ng-muted truncate">
                      {selectedNote.songArtist || 'Playing preview'}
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
                    onClick={() => toggleStream(`note:${selectedNote.id}`, selectedNote.songUrl)}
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

            {/* Synced or Plain Lyrics Panel */}
            {parsedViewerLyrics.lines.length > 0 && (
              <div className="rounded-2xl ng-surface-alt border ng-border p-3.5 max-h-44 overflow-y-auto space-y-1.5 text-center">
                <div className="text-[10px] font-semibold uppercase tracking-wider ng-muted mb-1">
                  {parsedViewerLyrics.isSynced ? 'Synced Lyrics' : 'Lyrics'}
                </div>
                {parsedViewerLyrics.lines.map((line, index) => {
                  const isActive = parsedViewerLyrics.isSynced && index === activeLyricIndex;
                  return (
                    <p
                      key={`${index}-${line.text.slice(0, 12)}`}
                      ref={isActive ? activeLyricRef : undefined}
                      onClick={() => {
                        if (parsedViewerLyrics.isSynced && audioRef.current && line.timeSec >= 0) {
                          audioRef.current.currentTime = line.timeSec;
                          setAudioCurrentTime(line.timeSec);
                        }
                      }}
                      className={`transition-all leading-relaxed ${
                        parsedViewerLyrics.isSynced ? 'cursor-pointer' : ''
                      } ${
                        isActive
                          ? 'text-sm font-bold scale-[1.03]'
                          : 'text-xs ng-muted'
                      }`}
                      style={isActive ? { color: 'var(--ng-text)' } : undefined}
                    >
                      {line.text}
                    </p>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              {selectedNote.ownerUid !== firebaseUser?.uid && onReplyInMessages ? (
                <button
                  type="button"
                  onClick={() => {
                    const uname = selectedNote.username;
                    closeNoteViewer();
                    onReplyInMessages(uname);
                  }}
                  className="px-4 py-2.5 rounded-xl ng-btn-primary text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[40px]"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Reply</span>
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
