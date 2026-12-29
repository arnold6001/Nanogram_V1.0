import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, Check, Lock, Search, Shield, Users, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { ChatThemeId, GroupChatSummary, UserSummary } from '../types';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';

interface CreateGroupFormProps {
  onCancel: () => void;
  onCreated: (group: GroupChatSummary) => void;
  embedded?: boolean;
}

const GROUP_THEMES: Array<{ id: ChatThemeId; label: string; swatch: string }> = [
  { id: 'berry', label: 'Midnight Berry', swatch: '#a855f7' },
  { id: 'ocean', label: 'Ocean Pulse', swatch: '#2563eb' },
  { id: 'emerald', label: 'Emerald Glow', swatch: '#10b981' },
  { id: 'classic', label: 'Nanogram Blue', swatch: '#0095f6' },
];

export function CreateGroupForm({ onCancel, onCreated, embedded = false }: CreateGroupFormProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [onlyAdminsSend, setOnlyAdminsSend] = useState(false);
  const [onlyAdminsEdit, setOnlyAdminsEdit] = useState(true);
  const [themeId, setThemeId] = useState<ChatThemeId>('berry');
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
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search]);

  const handleAvatarUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('media', file);
      const res = await apiRequest<{ mediaUrl: string; mediaKind: string }>('/api/messages/upload', {
        method: 'POST',
        body: formData,
      });
      if (res.mediaKind === 'image') {
        setAvatarUrl(res.mediaUrl);
      } else {
        setError('Choose a photo for the group icon.');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploadingAvatar(false);
      e.target.value = '';
    }
  };

  const toggleMember = (member: UserSummary) => {
    setSelectedUsers((prev) =>
      prev.some((u) => u.id === member.id)
        ? prev.filter((u) => u.id !== member.id)
        : [...prev, member].slice(0, 50)
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || creating) return;
    setCreating(true);
    setError('');
    try {
      const res = await apiRequest<{ group: GroupChatSummary }>('/api/groups', {
        method: 'POST',
        body: {
          name: name.trim(),
          description: description.trim(),
          avatarUrl,
          memberIds: selectedUsers.map((u) => u.id),
          onlyAdminsSend,
          onlyAdminsEdit,
          themeId,
        },
      });
      onCreated(res.group);
    } catch (err) {
      setError((err as Error).message || 'Could not create group.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex items-center gap-3.5">
        <label className="relative w-16 h-16 rounded-2xl border ng-border ng-surface-alt flex items-center justify-center cursor-pointer overflow-hidden shrink-0 hover:opacity-85">
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            onChange={handleAvatarUpload}
            className="sr-only"
          />
          {avatarUrl ? (
            <img src={avatarUrl} alt="Group avatar" className="w-full h-full object-cover" />
          ) : (
            <div className="flex flex-col items-center gap-0.5 ng-muted">
              <Camera className="w-5 h-5" />
              <span className="text-[10px] font-medium">{uploadingAvatar ? '...' : 'Photo'}</span>
            </div>
          )}
        </label>
        <div className="flex-1 min-w-0 space-y-2">
          <input
            type="text"
            required
            maxLength={64}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Group name (e.g. Weekend Crew)"
            className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
            style={{ color: 'var(--ng-text)' }}
          />
          <input
            type="text"
            maxLength={240}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Group topic or rules (optional)"
            className="w-full px-3.5 py-2 rounded-xl border ng-border ng-surface-alt text-xs outline-none min-h-[38px]"
            style={{ color: 'var(--ng-text)' }}
          />
        </div>
      </div>

      {/* Selected members strip */}
      {selectedUsers.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedUsers.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => toggleMember(u)}
              className="inline-flex items-center gap-1.5 pl-1.5 pr-2.5 py-1 rounded-full border ng-border ng-surface-alt text-xs font-medium hover:opacity-80"
            >
              <Avatar src={u.avatarUrl} name={u.displayName} size="xs" />
              <span>@{u.username}</span>
              <X className="w-3 h-3 ng-muted" />
            </button>
          ))}
        </div>
      )}

      {/* Search & add members */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-xs font-semibold ng-muted">
            Add members ({selectedUsers.length} selected)
          </label>
          <span className="text-[11px] ng-muted">You are the Group Owner & Admin</span>
        </div>
        <div className="relative">
          <Search className="w-4 h-4 ng-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search people by username or name..."
            className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-xs outline-none min-h-[42px]"
            style={{ color: 'var(--ng-text)' }}
          />
        </div>
        <div className="max-h-40 overflow-y-auto rounded-xl border ng-border divide-y" style={{ borderColor: 'var(--ng-border)' }}>
          {results.length === 0 ? (
            <p className="text-xs ng-muted text-center py-4">No matching accounts found.</p>
          ) : (
            results.slice(0, 12).map((person) => {
              const selected = selectedUsers.some((u) => u.id === person.id);
              return (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => toggleMember(person)}
                  className="w-full px-3 py-2 flex items-center justify-between gap-2.5 text-left hover:bg-black/5 dark:hover:bg-white/5 min-h-[48px]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar src={person.avatarUrl} name={person.displayName} size="xs" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate inline-flex items-center gap-1">
                        <span className="truncate">{person.displayName}</span>
                        {person.hasBadge && <VerifiedBadge size="xs" />}
                      </div>
                      <div className="text-[11px] ng-muted truncate">@{person.username}</div>
                    </div>
                  </div>
                  <span
                    className={`w-6 h-6 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                      selected ? 'border-transparent text-white' : 'ng-border'
                    }`}
                    style={selected ? { backgroundColor: 'var(--ng-brand-blue)' } : undefined}
                  >
                    {selected && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Admin Authorities & Chat Theme */}
      <div className="space-y-2 rounded-2xl border ng-border p-3.5 ng-surface-alt">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <Shield className="w-3.5 h-3.5" style={{ color: 'var(--ng-brand-blue)' }} />
          <span>Admin authorities</span>
        </div>
        <label className="flex items-center justify-between gap-3 cursor-pointer py-1">
          <div className="min-w-0">
            <div className="text-xs font-medium">Only admins can send messages</div>
            <div className="text-[11px] ng-muted">Turn on for announcement-only groups</div>
          </div>
          <input
            type="checkbox"
            checked={onlyAdminsSend}
            onChange={(e) => setOnlyAdminsSend(e.target.checked)}
            className="w-4 h-4 accent-[#0095f6] shrink-0"
          />
        </label>
        <label className="flex items-center justify-between gap-3 cursor-pointer py-1">
          <div className="min-w-0">
            <div className="text-xs font-medium inline-flex items-center gap-1">
              <Lock className="w-3 h-3 ng-muted" />
              <span>Only admins can edit info & add members</span>
            </div>
            <div className="text-[11px] ng-muted">Recommended for creator & team groups</div>
          </div>
          <input
            type="checkbox"
            checked={onlyAdminsEdit}
            onChange={(e) => setOnlyAdminsEdit(e.target.checked)}
            className="w-4 h-4 accent-[#0095f6] shrink-0"
          />
        </label>
        <div className="pt-1.5 flex items-center justify-between gap-2">
          <span className="text-xs font-medium ng-muted">Group theme</span>
          <div className="flex items-center gap-2">
            {GROUP_THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setThemeId(t.id)}
                title={t.label}
                aria-label={t.label}
                className={`w-6 h-6 rounded-full border-2 transition-transform ${
                  themeId === t.id ? 'border-white scale-110' : 'border-transparent opacity-75'
                }`}
                style={{ backgroundColor: t.swatch }}
              />
            ))}
          </div>
        </div>
      </div>

      {error && (
        <p className="text-xs px-3 py-2 rounded-lg" style={{ color: 'var(--ng-danger)', backgroundColor: 'var(--ng-danger-bg)' }}>
          {error}
        </p>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2.5 rounded-xl text-sm font-semibold border ng-border min-h-[44px]"
        >
          {embedded ? 'Back' : 'Cancel'}
        </button>
        <button
          type="submit"
          disabled={!name.trim() || creating}
          className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-45 min-h-[44px] inline-flex items-center gap-1.5"
        >
          <Users className="w-4 h-4" />
          <span>{creating ? 'Creating...' : 'Create Group'}</span>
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
      className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg ng-surface border ng-border rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5" style={{ color: 'var(--ng-brand-blue)' }} />
            <h2 className="font-display text-lg font-bold">Create Group Chat</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center ng-muted hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <CreateGroupForm onCancel={onClose} onCreated={onCreated} />
      </div>
    </div>
  );
}
