import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Cloud, MessageSquarePlus, Trash2, X } from 'lucide-react';
import { Avatar } from './Avatar';
import { useAuth } from '../context/AuthContext';
import { useFirebase } from '../context/FirebaseContext';
import {
  deleteMyStatusNote,
  listenToStatusNotes,
  saveMyStatusNote,
  type CloudStatusNote,
} from '../lib/firebase';

const MOOD_PRESETS = ['✨', '🎵', '☕', '🔥', '💭', '🌙', '📍', '💪', '🎉', '😌'];

interface NotesBarProps {
  onNavigateProfile: (username: string) => void;
}

export function NotesBar({ onNavigateProfile }: NotesBarProps) {
  const { user } = useAuth();
  const { firebaseUser, connectGoogle } = useFirebase();
  const [notes, setNotes] = useState<CloudStatusNote[]>([]);
  const [composerOpen, setComposerOpen] = useState(false);
  const [mood, setMood] = useState('✨');
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [selectedNote, setSelectedNote] = useState<CloudStatusNote | null>(null);

  const isCloudReady = Boolean(firebaseUser?.emailVerified);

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
    setMood(myNote?.mood || '✨');
    setText(myNote?.text || '');
    setComposerOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const trimmed = text.trim();
    if (!trimmed) {
      setError('Write a short thought (up to 60 characters).');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await saveMyStatusNote(user, { mood, text: trimmed });
      setComposerOpen(false);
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
      setComposerOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove your note.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <section
        aria-label="24-hour status notes"
        className="ng-surface border ng-border rounded-2xl px-3.5 py-3 overflow-x-auto no-scrollbar"
      >
        <div className="flex items-start gap-3.5 min-w-max">
          {/* Your Note bubble */}
          <button
            type="button"
            onClick={openComposer}
            className="flex flex-col items-center gap-1.5 w-[72px] shrink-0 group focus:outline-none"
          >
            <div className="relative pt-5">
              <div
                className="absolute top-0 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-xl border ng-border text-[10px] leading-tight max-w-[78px] truncate shadow-sm transition-transform group-hover:-translate-y-0.5"
                style={{
                  backgroundColor: myNote ? 'var(--ng-accent)' : 'var(--ng-surface-alt)',
                  color: myNote ? 'var(--ng-accent-fg)' : 'var(--ng-text-muted)',
                }}
                title={myNote ? `${myNote.mood} ${myNote.text}` : 'Leave a 24h note'}
              >
                {myNote ? `${myNote.mood} ${myNote.text}` : 'Note...'}
              </div>
              <Avatar
                src={user?.avatarUrl || null}
                name={user?.displayName || 'You'}
                size="md"
              />
              {!myNote && (
                <span
                  className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full flex items-center justify-center border-2"
                  style={{
                    backgroundColor: 'var(--ng-brand-blue)',
                    borderColor: 'var(--ng-surface)',
                    color: '#ffffff',
                  }}
                >
                  <MessageSquarePlus className="w-2.5 h-2.5" />
                </span>
              )}
            </div>
            <span className="text-[11px] font-medium truncate w-full text-center ng-muted">
              Your note
            </span>
          </button>

          {/* Other live notes */}
          {otherNotes.map((note) => (
            <button
              key={note.id}
              type="button"
              onClick={() => setSelectedNote(note)}
              className="flex flex-col items-center gap-1.5 w-[72px] shrink-0 group focus:outline-none"
            >
              <div className="relative pt-5">
                <div
                  className="absolute top-0 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-xl border ng-border ng-surface-alt text-[10px] leading-tight max-w-[78px] truncate shadow-sm transition-transform group-hover:-translate-y-0.5"
                  style={{ color: 'var(--ng-text)' }}
                  title={`${note.mood} ${note.text}`}
                >
                  {note.mood ? `${note.mood} ` : ''}{note.text}
                </div>
                <Avatar src={note.avatarUrl || null} name={note.displayName} size="md" />
              </div>
              <span className="text-[11px] font-medium truncate w-full text-center">
                @{note.username}
              </span>
            </button>
          ))}

          {/* Gentle prompt if not connected to Cloud Firestore yet */}
          {!isCloudReady && (
            <button
              type="button"
              onClick={() => void connectGoogle()}
              className="self-center flex items-center gap-2 px-3.5 py-2 rounded-xl border ng-border ng-surface-alt text-xs font-medium ng-muted hover:opacity-90 min-h-[40px]"
            >
              <Cloud className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ng-brand-blue)' }} />
              <span>Connect Google for live 24h Notes</span>
            </button>
          )}
        </div>
      </section>

      {/* Compose / Edit My Note Modal */}
      {composerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setComposerOpen(false)}
        >
          <div
            className="w-full max-w-sm ng-surface border ng-border rounded-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold">
                  {myNote ? 'Update your 24h Note' : 'Share a 24h Note'}
                </h3>
                <p className="text-[11px] ng-muted">
                  Visible for 24 hours to connected Nanogram members.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                aria-label="Close note editor"
                className="w-9 h-9 rounded-xl ng-muted flex items-center justify-center hover:opacity-80"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!isCloudReady ? (
              <div className="space-y-3 text-center py-2">
                <Cloud className="w-8 h-8 mx-auto" style={{ color: 'var(--ng-brand-blue)' }} />
                <p className="text-xs ng-muted">
                  Notes sync live through Firebase Cloud Firestore. Connect your Google account to post and view Notes.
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
              <form onSubmit={handleSave} className="space-y-3.5">
                <div className="flex flex-wrap gap-1.5">
                  {MOOD_PRESETS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => setMood(emoji)}
                      className="w-9 h-9 rounded-xl border text-base flex items-center justify-center transition-colors"
                      style={{
                        borderColor: mood === emoji ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                        backgroundColor:
                          mood === emoji ? 'var(--ng-surface-alt)' : 'transparent',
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
                    placeholder="What's on your mind right now?"
                    className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
                    style={{ color: 'var(--ng-text)' }}
                    autoFocus
                  />
                  <div className="flex justify-between text-[11px] ng-muted px-1">
                    <span>Synced live to Cloud Firestore</span>
                    <span className="font-mono-num">{text.length}/60</span>
                  </div>
                </div>

                {error && (
                  <p
                    className="text-xs px-3 py-2 rounded-lg"
                    style={{ color: 'var(--ng-danger)', backgroundColor: 'var(--ng-danger-bg)' }}
                  >
                    {error}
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
                      onClick={() => setComposerOpen(false)}
                      className="px-3.5 py-2 rounded-xl border ng-border text-xs font-semibold min-h-[40px]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving || !text.trim()}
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

      {/* View another member's Note */}
      {selectedNote && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedNote(null)}
        >
          <div
            className="w-full max-w-xs ng-surface border ng-border rounded-2xl p-5 space-y-4 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-center">
              <Avatar src={selectedNote.avatarUrl || null} name={selectedNote.displayName} size="lg" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-bold">{selectedNote.displayName}</div>
              <div className="text-xs ng-muted">@{selectedNote.username}</div>
            </div>
            <div className="p-4 rounded-2xl ng-surface-alt border ng-border text-sm font-medium">
              {selectedNote.mood ? `${selectedNote.mood} ` : ''}
              {selectedNote.text}
            </div>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const username = selectedNote.username;
                  setSelectedNote(null);
                  onNavigateProfile(username);
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold ng-btn-primary min-h-[38px]"
              >
                View profile
              </button>
              <button
                type="button"
                onClick={() => setSelectedNote(null)}
                className="px-4 py-2 rounded-xl border ng-border text-xs font-semibold min-h-[38px]"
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
