import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  BellOff,
  Check,
  Clock,
  Link2,
  Mail,
  MailOpen,
  Phone,
  PhoneOff,
  Pin,
  PinOff,
  Tag,
  Trash2,
} from 'lucide-react';
import { buildPublicUrl } from '../lib/appUrl';
import type { ConversationItem } from '../types';

const LABEL_PRESETS = ['Priority', 'Friends', 'Squad', 'Work', 'Study', 'Family', 'VIP'];

interface ConversationActionsSheetProps {
  conversation: ConversationItem | null;
  busy?: boolean;
  onClose: () => void;
  onUpdatePrefs: (
    peerId: number,
    patch: {
      isPinned?: boolean;
      isMarkedUnread?: boolean;
      label?: string;
      muteMessages?: boolean;
      muteCalls?: boolean;
      reminderAt?: number | null;
      reminderNote?: string;
    },
    toastMessage?: string
  ) => Promise<void>;
  onDeleteConversation: (peerId: number) => Promise<void>;
  onCopyLink?: (message: string) => void;
}

type SheetView = 'menu' | 'reminder' | 'label' | 'delete';

function toDatetimeLocalValue(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatReminderLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (isToday) return `Today, ${time}`;
  const tomorrow = new Date(now.getTime() + 86_400_000);
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow, ${time}`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

export function ConversationActionsSheet({
  conversation,
  busy = false,
  onClose,
  onUpdatePrefs,
  onDeleteConversation,
  onCopyLink,
}: ConversationActionsSheetProps) {
  const [view, setView] = useState<SheetView>('menu');
  const [labelInput, setLabelInput] = useState('');
  const [reminderDateTime, setReminderDateTime] = useState('');
  const [reminderNote, setReminderNote] = useState('');

  useEffect(() => {
    if (!conversation) return;
    setView('menu');
    setLabelInput(conversation.label || '');
    setReminderNote(conversation.reminderNote || '');
    const defaultTs =
      conversation.reminderAt && conversation.reminderAt > Date.now()
        ? conversation.reminderAt
        : Date.now() + 3_600_000;
    setReminderDateTime(toDatetimeLocalValue(defaultTs));
  }, [conversation]);

  useEffect(() => {
    if (!conversation) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (view !== 'menu') {
          setView('menu');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [conversation, onClose, view]);

  if (!conversation) return null;

  const isUnread = conversation.unreadCount > 0 || Boolean(conversation.isMarkedUnread);
  const isPinned = Boolean(conversation.isPinned);
  const isMsgMuted = Boolean(conversation.muteMessages);
  const isCallsMuted = Boolean(conversation.muteCalls);
  const hasReminder = Boolean(conversation.reminderAt);
  const hasLabel = Boolean(conversation.label);

  const runAction = async (
    patch: Parameters<ConversationActionsSheetProps['onUpdatePrefs']>[1],
    toast: string
  ) => {
    if (busy) return;
    await onUpdatePrefs(conversation.peer.id, patch, toast);
    onClose();
  };

  const applyReminderPreset = async (targetTs: number) => {
    if (busy) return;
    await onUpdatePrefs(
      conversation.peer.id,
      { reminderAt: targetTs, reminderNote: reminderNote.trim() },
      `Reminder set for ${formatReminderLabel(targetTs)}`
    );
    onClose();
  };

  const handleSaveReminder = async () => {
    const parsedTs = new Date(reminderDateTime).getTime();
    if (!Number.isFinite(parsedTs) || parsedTs <= Date.now()) {
      return;
    }
    await applyReminderPreset(parsedTs);
  };

  const handleSaveLabel = async (value: string) => {
    const cleaned = value.trim().slice(0, 24);
    await onUpdatePrefs(
      conversation.peer.id,
      { label: cleaned },
      cleaned ? `Labeled "${cleaned}"` : 'Label removed'
    );
    onClose();
  };

  const handleDelete = async () => {
    if (busy) return;
    await onDeleteConversation(conversation.peer.id);
    onClose();
  };

  const tomorrow9am = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  })();

  return (
    <div
      className="fixed inset-0 z-[140] flex items-end justify-center bg-black/65 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Options for ${conversation.peer.displayName}`}
    >
      <div
        className="w-full max-w-md rounded-t-[28px] overflow-hidden shadow-2xl border-t border-white/10"
        style={{
          backgroundColor: 'var(--ng-surface, #1c1d21)',
          color: 'var(--ng-text, #f5f5f5)',
          paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle */}
        <div className="flex justify-center pt-3 pb-2">
          <span className="w-10 h-1 rounded-full bg-white/25" />
        </div>

        {/* Header */}
        <div className="px-5 pt-2 pb-4 border-b border-white/10 flex items-center gap-3">
          {view !== 'menu' && (
            <button
              type="button"
              onClick={() => setView('menu')}
              className="p-1 -ml-1 rounded-full hover:bg-white/10 transition-colors"
              aria-label="Back to options"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-bold tracking-tight truncate">
              {view === 'menu'
                ? conversation.peer.displayName
                : view === 'reminder'
                  ? 'Set reminder'
                  : view === 'label'
                    ? 'Add label'
                    : 'Delete chat'}
            </h2>
            {view === 'menu' && (hasLabel || hasReminder || isMsgMuted || isCallsMuted) && (
              <p className="text-[12px] ng-muted mt-0.5 truncate">
                {[
                  hasLabel ? conversation.label : '',
                  hasReminder && conversation.reminderAt
                    ? `Reminder ${formatReminderLabel(conversation.reminderAt)}`
                    : '',
                  isMsgMuted ? 'Messages muted' : '',
                  isCallsMuted ? 'Calls muted' : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
          </div>
        </div>

        {view === 'menu' && (
          <div className="py-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => setView('reminder')}
              className="w-full px-5 py-3.5 text-left text-[15px] font-medium flex items-center justify-between hover:bg-white/[0.06] active:bg-white/10 transition-colors disabled:opacity-50"
            >
              <span>{hasReminder ? 'Edit reminder' : 'Set reminder'}</span>
              <span className="inline-flex items-center gap-1.5 text-[12px] ng-muted">
                {hasReminder && conversation.reminderAt
                  ? formatReminderLabel(conversation.reminderAt)
                  : null}
                <Clock className="w-4 h-4 opacity-70" />
              </span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const url = buildPublicUrl(`/messages?peer=${conversation.peer.id}`);
                try {
                  await navigator.clipboard.writeText(url);
                  onCopyLink?.('Chat link copied');
                } catch {
                  onCopyLink?.('Could not copy chat link');
                }
                onClose();
              }}
              className="w-full px-5 py-3.5 text-left text-[15px] font-medium flex items-center justify-between hover:bg-white/[0.06] active:bg-white/10 transition-colors disabled:opacity-50"
            >
              <span>Copy chat link</span>
              <Link2 className="w-4 h-4 ng-muted opacity-70" />
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(
                  { isMarkedUnread: !isUnread },
                  isUnread ? 'Marked as read' : 'Marked as unread'
                )
              }
              className="w-full px-5 py-3.5 text-left text-[15px] font-medium flex items-center justify-between hover:bg-white/[0.06] active:bg-white/10 transition-colors disabled:opacity-50"
            >
              <span>{isUnread ? 'Mark as read' : 'Mark as unread'}</span>
              {isUnread ? (
                <MailOpen className="w-4 h-4 ng-muted opacity-70" />
              ) : (
                <Mail className="w-4 h-4 ng-muted opacity-70" />
              )}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(
                  { isPinned: !isPinned },
                  isPinned ? 'Unpinned conversation' : 'Pinned conversation'
                )
              }
              className="w-full px-5 py-3.5 text-left text-[15px] font-medium flex items-center justify-between hover:bg-white/[0.06] active:bg-white/10 transition-colors disabled:opacity-50"
            >
              <span>{isPinned ? 'Unpin' : 'Pin'}</span>
              {isPinned ? (
                <PinOff className="w-4 h-4 ng-muted opacity-70" />
              ) : (
                <Pin className="w-4 h-4 ng-muted opacity-70" />
              )}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => setView('label')}
              className="w-full px-5 py-3.5 text-left text-[15px] font-medium flex items-center justify-between hover:bg-white/[0.06] active:bg-white/10 transition-colors disabled:opacity-50"
            >
              <span>{hasLabel ? 'Edit label' : 'Add label'}</span>
              <span className="inline-flex items-center gap-1.5 text-[12px] ng-muted">
                {hasLabel ? conversation.label : null}
                <Tag className="w-4 h-4 opacity-70" />
              </span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => setView('delete')}
              className="w-full px-5 py-3.5 text-left text-[15px] font-medium flex items-center justify-between text-rose-400 hover:bg-white/[0.06] active:bg-white/10 transition-colors disabled:opacity-50"
            >
              <span>Delete</span>
              <Trash2 className="w-4 h-4 opacity-80" />
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(
                  { muteMessages: !isMsgMuted },
                  isMsgMuted ? 'Messages unmuted' : 'Messages muted'
                )
              }
              className="w-full px-5 py-3.5 text-left text-[15px] font-medium flex items-center justify-between hover:bg-white/[0.06] active:bg-white/10 transition-colors disabled:opacity-50"
            >
              <span>{isMsgMuted ? 'Unmute messages' : 'Mute messages'}</span>
              {isMsgMuted ? (
                <Bell className="w-4 h-4 ng-muted opacity-70" />
              ) : (
                <BellOff className="w-4 h-4 ng-muted opacity-70" />
              )}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(
                  { muteCalls: !isCallsMuted },
                  isCallsMuted ? 'Calls unmuted' : 'Calls muted'
                )
              }
              className="w-full px-5 py-3.5 text-left text-[15px] font-medium flex items-center justify-between hover:bg-white/[0.06] active:bg-white/10 transition-colors disabled:opacity-50"
            >
              <span>{isCallsMuted ? 'Unmute calls' : 'Mute calls'}</span>
              {isCallsMuted ? (
                <Phone className="w-4 h-4 ng-muted opacity-70" />
              ) : (
                <PhoneOff className="w-4 h-4 ng-muted opacity-70" />
              )}
            </button>
          </div>
        )}

        {view === 'reminder' && (
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void applyReminderPreset(Date.now() + 3_600_000)}
                className="py-2.5 px-2 rounded-xl border border-white/15 bg-white/[0.05] hover:bg-white/10 text-xs font-semibold transition-colors"
              >
                In 1 hour
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void applyReminderPreset(Date.now() + 3 * 3_600_000)}
                className="py-2.5 px-2 rounded-xl border border-white/15 bg-white/[0.05] hover:bg-white/10 text-xs font-semibold transition-colors"
              >
                In 3 hours
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void applyReminderPreset(tomorrow9am)}
                className="py-2.5 px-2 rounded-xl border border-white/15 bg-white/[0.05] hover:bg-white/10 text-xs font-semibold transition-colors"
              >
                Tomorrow 9 AM
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold ng-muted block">Custom date &amp; time</label>
              <input
                type="datetime-local"
                value={reminderDateTime}
                onChange={(e) => setReminderDateTime(e.target.value)}
                min={toDatetimeLocalValue(Date.now() + 60_000)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-black/30 border border-white/15 text-sm outline-none focus:border-[#0095f6]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold ng-muted block">Note (optional)</label>
              <input
                type="text"
                value={reminderNote}
                onChange={(e) => setReminderNote(e.target.value)}
                maxLength={120}
                placeholder="e.g. Reply about weekend plans"
                className="w-full px-3.5 py-2.5 rounded-xl bg-black/30 border border-white/15 text-sm outline-none focus:border-[#0095f6]"
              />
            </div>

            <div className="flex items-center gap-2 pt-1">
              {hasReminder && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction({ reminderAt: null, reminderNote: '' }, 'Reminder cleared')
                  }
                  className="px-4 py-2.5 rounded-xl border border-white/15 text-sm font-semibold text-rose-400 hover:bg-white/5 transition-colors"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                disabled={
                  busy ||
                  !reminderDateTime ||
                  !Number.isFinite(new Date(reminderDateTime).getTime()) ||
                  new Date(reminderDateTime).getTime() <= Date.now()
                }
                onClick={() => void handleSaveReminder()}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white transition-opacity disabled:opacity-40"
                style={{ backgroundColor: 'var(--ng-brand-blue, #0095f6)' }}
              >
                Save reminder
              </button>
            </div>
          </div>
        )}

        {view === 'label' && (
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap gap-2">
              {LABEL_PRESETS.map((preset) => {
                const active = labelInput.trim().toLowerCase() === preset.toLowerCase();
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setLabelInput(active ? '' : preset)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors inline-flex items-center gap-1 ${
                      active
                        ? 'border-[#0095f6] bg-[#0095f6]/20 text-[#60a5fa]'
                        : 'border-white/15 bg-white/[0.04] hover:bg-white/10'
                    }`}
                  >
                    {active && <Check className="w-3 h-3" />}
                    {preset}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold ng-muted block">Custom label</label>
              <input
                type="text"
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                maxLength={24}
                placeholder="Type a label (e.g. Client, Bestie)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-black/30 border border-white/15 text-sm outline-none focus:border-[#0095f6]"
              />
            </div>

            <div className="flex items-center gap-2 pt-1">
              {hasLabel && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSaveLabel('')}
                  className="px-4 py-2.5 rounded-xl border border-white/15 text-sm font-semibold text-rose-400 hover:bg-white/5 transition-colors"
                >
                  Remove
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveLabel(labelInput)}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white transition-opacity disabled:opacity-40"
                style={{ backgroundColor: 'var(--ng-brand-blue, #0095f6)' }}
              >
                Save label
              </button>
            </div>
          </div>
        )}

        {view === 'delete' && (
          <div className="p-5 space-y-4">
            <p className="text-sm ng-muted leading-relaxed">
              Delete your conversation with <strong className="text-white">{conversation.peer.displayName}</strong>?
              This removes past messages from your inbox only. {conversation.peer.displayName} will still see their copy,
              and new messages will bring this chat back.
            </p>
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => setView('menu')}
                className="flex-1 py-2.5 rounded-xl border border-white/15 text-sm font-semibold hover:bg-white/5 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDelete()}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-sm font-semibold text-white transition-colors disabled:opacity-50"
              >
                {busy ? 'Deleting…' : 'Delete chat'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
