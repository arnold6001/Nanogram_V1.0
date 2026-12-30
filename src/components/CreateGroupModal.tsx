import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Check, Plus, Search, Users, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { GroupChatSummary, UserSummary } from '../types';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';

interface CreateGroupFormProps {
  onCancel: () => void;
  onCreated: (group: GroupChatSummary) => void;
  embedded?: boolean;
}

/**
 * Multi-step Nanogram group chat creation flow inspired by modern mobile messengers:
 * Step 1: Add participants (search + checkbox list + Next button)
 * Step 2: New group chat (optional group name + participant count + "+ Add friends" + Create group chat)
 */
export function CreateGroupForm({ onCancel, onCreated }: CreateGroupFormProps) {
  const [step, setStep] = useState<'participants' | 'details'>('participants');
  const [name, setName] = useState('');
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<UserSummary[]>([]);
  const [selectedUsers, setSelectedUsers] = useState<UserSummary[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      const q = search.trim();
      const endpoint = q
        ? `/api/users/search?q=${encodeURIComponent(q)}`
        : '/api/users/suggested';
      apiRequest<{ users: UserSummary[] }>(endpoint)
        .then((res) => {
          if (active) {
            setResults((res.users || []).filter((u) => !u.isSelf && u.username !== 'nano_ai'));
          }
        })
        .catch(() => {});
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search]);

  const toggleMember = (member: UserSummary) => {
    setSelectedUsers((prev) =>
      prev.some((u) => u.id === member.id)
        ? prev.filter((u) => u.id !== member.id)
        : [...prev, member].slice(0, 50)
    );
  };

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (creating || selectedUsers.length === 0) return;
    setCreating(true);
    setError('');
    try {
      const fallbackName =
        selectedUsers
          .slice(0, 3)
          .map((u) => u.displayName.split(' ')[0] || u.username)
          .join(', ') || 'New Group';
      const finalName = name.trim() || fallbackName.slice(0, 64);

      const res = await apiRequest<{ group: GroupChatSummary }>('/api/groups', {
        method: 'POST',
        body: {
          name: finalName,
          description: '',
          avatarUrl: '',
          memberIds: selectedUsers.map((u) => u.id),
          onlyAdminsSend: false,
          onlyAdminsEdit: false,
          themeId: 'classic',
        },
      });
      onCreated(res.group);
    } catch (err) {
      setError((err as Error).message || 'Could not create group chat.');
    } finally {
      setCreating(false);
    }
  };

  if (step === 'participants') {
    return (
      <div className="flex flex-col h-[76vh] max-h-[640px]">
        {/* Header */}
        <div className="flex items-center gap-3 pb-3 border-b ng-border shrink-0">
          <button
            type="button"
            onClick={onCancel}
            aria-label="Back"
            className="w-9 h-9 -ml-1 rounded-full flex items-center justify-center hover:bg-white/10"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h2 className="font-display text-lg font-bold">Add participants</h2>
        </div>

        {/* Search Pill */}
        <div className="py-3 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 ng-muted absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search"
              className="w-full pl-11 pr-4 py-2.5 rounded-full ng-surface-alt text-sm outline-none border border-white/10 focus:border-[#0095f6]"
              style={{ color: 'var(--ng-text)' }}
            />
          </div>
        </div>

        {/* Participants Checklist (square checkbox right-aligned) */}
        <div className="flex-1 overflow-y-auto divide-y divide-white/5 -mx-1 px-1">
          {results.length === 0 ? (
            <p className="text-sm ng-muted text-center py-12">No matching people found.</p>
          ) : (
            results.map((person) => {
              const checked = selectedUsers.some((u) => u.id === person.id);
              return (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => toggleMember(person)}
                  className="w-full py-2.5 px-2 flex items-center justify-between gap-3 text-left rounded-xl hover:bg-white/5 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={person.avatarUrl} name={person.displayName} size="md" className="shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[15px] font-semibold truncate inline-flex items-center gap-1">
                        <span className="truncate">{person.displayName}</span>
                        {person.hasBadge && <VerifiedBadge size="xs" />}
                      </div>
                      <div className="text-xs ng-muted truncate">@{person.username}</div>
                    </div>
                  </div>
                  <span
                    className={`w-5 h-5 rounded-[5px] border-2 flex items-center justify-center shrink-0 transition-colors ${
                      checked ? 'bg-[#0095f6] border-[#0095f6] text-white' : 'border-white/40 bg-transparent'
                    }`}
                  >
                    {checked && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {/* Bottom Next Button */}
        <div className="pt-3 border-t ng-border shrink-0">
          <button
            type="button"
            disabled={selectedUsers.length === 0}
            onClick={() => setStep('details')}
            className="w-full py-3 rounded-xl text-[15px] font-semibold transition-colors disabled:opacity-40 disabled:bg-white/15 bg-[#0095f6] hover:bg-[#19a2ff] text-white"
          >
            Next{selectedUsers.length > 0 ? ` (${selectedUsers.length})` : ''}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col h-[76vh] max-h-[640px]">
      {/* Header */}
      <div className="flex items-center gap-3 pb-3 border-b ng-border shrink-0">
        <button
          type="button"
          onClick={() => setStep('participants')}
          aria-label="Back to participants"
          className="w-9 h-9 -ml-1 rounded-full flex items-center justify-center hover:bg-white/10"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h2 className="font-display text-lg font-bold">New group chat</h2>
      </div>

      <div className="flex-1 overflow-y-auto py-4 space-y-5">
        {/* Name your new chat */}
        <div className="space-y-2">
          <label className="text-sm font-bold block">Name your new chat</label>
          <input
            type="text"
            maxLength={64}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Group name (optional)"
            className="w-full px-4 py-3 rounded-xl border border-white/25 ng-surface-alt text-[15px] outline-none focus:border-[#0095f6]"
            style={{ color: 'var(--ng-text)' }}
          />
        </div>

        {/* Participant count + "+ Add friends" */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold">
              {selectedUsers.length} Participant{selectedUsers.length === 1 ? '' : 's'}
            </span>
            <button
              type="button"
              onClick={() => setStep('participants')}
              className="inline-flex items-center gap-1 text-sm font-semibold text-[#3897f0] hover:underline"
            >
              <Plus className="w-4 h-4" />
              <span>Add friends</span>
            </button>
          </div>

          <div className="space-y-1">
            {selectedUsers.map((person) => (
              <div
                key={person.id}
                className="py-2 px-1 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar src={person.avatarUrl} name={person.displayName} size="md" className="shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold truncate inline-flex items-center gap-1">
                      <span className="truncate">{person.displayName}</span>
                      {person.hasBadge && <VerifiedBadge size="xs" />}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleMember(person)}
                  aria-label={`Remove ${person.displayName}`}
                  className="w-8 h-8 rounded-full hover:bg-white/10 flex items-center justify-center ng-muted"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {error && (
          <p className="text-xs px-3 py-2 rounded-xl bg-rose-500/15 text-rose-400">
            {error}
          </p>
        )}
      </div>

      {/* Bottom Create group chat button */}
      <div className="pt-3 border-t ng-border shrink-0">
        <button
          type="submit"
          disabled={selectedUsers.length === 0 || creating}
          className="w-full py-3 rounded-xl bg-[#0064e0] hover:bg-[#0d73f3] text-white text-[15px] font-semibold disabled:opacity-45 inline-flex items-center justify-center gap-2"
        >
          <Users className="w-4 h-4" />
          <span>{creating ? 'Creating...' : 'Create group chat'}</span>
        </button>
      </div>
    </form>
  );
}

interface CreateGroupModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (group: GroupChatSummary) => void;
}

export function CreateGroupModal({ open, onClose, onCreated }: CreateGroupModalProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md ng-surface border ng-border rounded-t-3xl sm:rounded-3xl p-4 sm:p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <CreateGroupForm onCancel={onClose} onCreated={onCreated} />
      </div>
    </div>
  );
}
