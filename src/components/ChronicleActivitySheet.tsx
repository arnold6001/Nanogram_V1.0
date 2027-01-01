import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  EyeOff,
  Gem,
  MessageCircle,
  MoreVertical,
  Search,
  Settings,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatRelativeTime } from '../lib/format';
import { subscribeRealtime } from '../lib/realtime';
import type { ChronicleItem, ChronicleViewerEntry } from '../types';
import { Avatar } from './Avatar';
import { MediaFrame } from './MediaFrame';
import { VerifiedBadge } from './VerifiedBadge';

interface HiddenUserItem {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  hasBadge: boolean;
  hiddenAt: number;
}

interface ChronicleActivitySheetProps {
  items: ChronicleItem[];
  activeIndex: number;
  onSelectIndex: (index: number) => void;
  onClose: () => void;
  onDeleteChronicle: (itemId: number) => Promise<void>;
  onNavigateProfile: (username: string) => void;
  onOpenMessages?: (username: string) => void;
  onOpenViewerChronicle?: (userId: number) => void;
  onSyncViewCount?: (itemId: number, count: number) => void;
  onSyncViewers?: (
    itemId: number,
    count: number,
    avatars: Array<{ id: number; avatarUrl: string; displayName: string }>
  ) => void;
}

export function ChronicleActivitySheet({
  items,
  activeIndex,
  onSelectIndex,
  onClose,
  onDeleteChronicle,
  onNavigateProfile,
  onOpenMessages,
  onOpenViewerChronicle,
  onSyncViewCount,
  onSyncViewers,
}: ChronicleActivitySheetProps) {
  const activeItem = items[activeIndex] ?? items[0];
  const onSyncViewCountRef = useRef(onSyncViewCount);
  const onSyncViewersRef = useRef(onSyncViewers);
  useEffect(() => {
    onSyncViewCountRef.current = onSyncViewCount;
    onSyncViewersRef.current = onSyncViewers;
  }, [onSyncViewCount, onSyncViewers]);

  const [viewers, setViewers] = useState<ChronicleViewerEntry[]>([]);
  const [viewsCount, setViewsCount] = useState<number>(activeItem?.viewsCount ?? 0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'reacted'>('all');
  const [menuViewerId, setMenuViewerId] = useState<number | null>(null);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [highlightOpen, setHighlightOpen] = useState(false);
  const [highlightTitle, setHighlightTitle] = useState('');
  const [highlightBusy, setHighlightBusy] = useState(false);
  const [highlightNotice, setHighlightNotice] = useState('');

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hiddenUsers, setHiddenUsers] = useState<HiddenUserItem[]>([]);
  const [hiddenLoading, setHiddenLoading] = useState(false);

  const loadViewers = useCallback(async (chronicleId: number) => {
    setLoading(true);
    setError('');
    setMenuViewerId(null);
    try {
      const res = await apiRequest<{ viewsCount: number; viewers: ChronicleViewerEntry[] }>(
        `/api/chronicles/${chronicleId}/viewers`
      );
      const list = res.viewers || [];
      const count = typeof res.viewsCount === 'number' ? res.viewsCount : list.length;
      setViewers(list);
      setViewsCount(count);
      onSyncViewCountRef.current?.(chronicleId, count);
      onSyncViewersRef.current?.(
        chronicleId,
        count,
        list.slice(0, 3).map((v) => ({
          id: v.id,
          avatarUrl: v.avatarUrl || '',
          displayName: v.displayName || v.username || 'Member',
        }))
      );
    } catch (err) {
      setError((err as Error).message || 'Could not load viewers.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!activeItem) return;
    setConfirmDelete(false);
    setHighlightOpen(false);
    setHighlightNotice('');
    setViewsCount(activeItem.viewsCount ?? 0);
    void loadViewers(activeItem.id);
    const targetId = activeItem.id;
    const unsub = subscribeRealtime<{ chronicleId: number }>('chronicle:viewed', (payload) => {
      if (payload?.chronicleId === targetId) {
        void loadViewers(targetId);
      }
    });
    return unsub;
  }, [activeItem?.id, loadViewers]);

  const loadHiddenUsers = useCallback(async () => {
    setHiddenLoading(true);
    try {
      const res = await apiRequest<{ users: HiddenUserItem[] }>('/api/chronicles/hidden-users');
      setHiddenUsers(res.users || []);
    } catch {
      // ignore transient error
    } finally {
      setHiddenLoading(false);
    }
  }, []);

  useEffect(() => {
    if (settingsOpen) {
      void loadHiddenUsers();
    }
  }, [settingsOpen, loadHiddenUsers]);

  const handleToggleHide = async (viewer: { id: number; isHidden: boolean }) => {
    setMenuViewerId(null);
    try {
      if (viewer.isHidden) {
        await apiRequest(`/api/chronicles/hidden-users/${viewer.id}`, { method: 'DELETE' });
        setViewers((prev) => prev.map((v) => (v.id === viewer.id ? { ...v, isHidden: false } : v)));
        setHiddenUsers((prev) => prev.filter((u) => u.id !== viewer.id));
      } else {
        await apiRequest(`/api/chronicles/hidden-users/${viewer.id}`, { method: 'POST' });
        setViewers((prev) => prev.map((v) => (v.id === viewer.id ? { ...v, isHidden: true } : v)));
      }
    } catch {
      setError('Could not update Chronicle privacy.');
    }
  };

  const handleSaveHighlight = async () => {
    if (!activeItem || highlightBusy) return;
    const title = highlightTitle.trim() || 'Favorites';
    setHighlightBusy(true);
    setHighlightNotice('');
    try {
      await apiRequest('/api/highlights', {
        method: 'POST',
        body: { title, chronicleIds: [activeItem.id] },
      });
      setHighlightNotice(`Added to "${title}" highlight!`);
      setHighlightTitle('');
      window.setTimeout(() => {
        setHighlightOpen(false);
        setHighlightNotice('');
      }, 1500);
    } catch (err) {
      setHighlightNotice((err as Error).message || 'Could not add to highlight.');
    } finally {
      setHighlightBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!activeItem || deleting) return;
    setDeleting(true);
    try {
      await onDeleteChronicle(activeItem.id);
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  const filteredViewers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return viewers.filter((v) => {
      if (filter === 'reacted' && !v.reactionEmoji) return false;
      if (!q) return true;
      return (
        v.displayName.toLowerCase().includes(q) ||
        v.username.toLowerCase().includes(q)
      );
    });
  }, [viewers, query, filter]);

  const reactedCount = useMemo(
    () => viewers.filter((v) => Boolean(v.reactionEmoji)).length,
    [viewers]
  );

  if (!activeItem) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-[#0c0f14] text-white flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="Chronicle viewers and activity"
      onClick={(e) => {
        e.stopPropagation();
        if (menuViewerId !== null) setMenuViewerId(null);
      }}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between px-4 pt-4 pb-2 shrink-0">
        <button
          type="button"
          onClick={() => setSettingsOpen((v) => !v)}
          aria-label="Chronicle privacy settings"
          className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
            settingsOpen ? 'bg-white/20 text-white' : 'text-white/90 hover:bg-white/10'
          }`}
        >
          <Settings className="w-5 h-5" />
        </button>

        <span className="text-xs font-semibold text-white/60 tracking-wide uppercase">
          {settingsOpen ? 'Chronicle privacy' : 'Insights'}
        </span>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close viewers sheet"
          className="w-10 h-10 rounded-full text-white/90 hover:bg-white/10 flex items-center justify-center"
        >
          <X className="w-6 h-6" />
        </button>
      </div>

      {/* Horizontal Thumbnail Carousel of All Active Chronicles */}
      {!settingsOpen && (
        <div className="px-4 pt-2 pb-1 shrink-0">
          <div className="flex items-end justify-center gap-2.5 overflow-x-auto no-scrollbar py-2">
            {items.map((item, idx) => {
              const selected = idx === activeIndex;
              const count = selected ? viewsCount : item.viewsCount ?? 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectIndex(idx)}
                  aria-label={`View activity for Chronicle ${idx + 1}`}
                  className={`relative shrink-0 rounded-xl overflow-hidden transition-all duration-200 bg-zinc-900 ${
                    selected
                      ? 'w-[96px] h-[148px] ring-2 ring-white shadow-2xl scale-100'
                      : 'w-[68px] h-[108px] opacity-65 hover:opacity-90'
                  }`}
                >
                  <MediaFrame
                    src={item.mediaUrl}
                    kind={item.mediaKind}
                    alt={item.caption || 'Chronicle thumbnail'}
                    controls={false}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-x-0 bottom-0 pt-6 pb-1.5 px-1.5 bg-gradient-to-t from-black/85 via-black/40 to-transparent flex items-center justify-center gap-1 text-white">
                    <Users className={selected ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
                    <span className={`font-mono-num font-bold ${selected ? 'text-xs' : 'text-[10px]'}`}>
                      {count}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
          {/* Subtle pointer arrow under carousel */}
          <div className="flex justify-center">
            <div className="w-0 h-0 border-l-[7px] border-l-transparent border-r-[7px] border-r-transparent border-b-[7px] border-b-[#171b22]" />
          </div>
        </div>
      )}

      {/* Main Sheet Body */}
      <div className="flex-1 bg-[#11151b] border-t border-white/10 rounded-t-3xl flex flex-col overflow-hidden min-h-0">
        {settingsOpen ? (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <div>
              <h3 className="text-base font-bold">Hide Chronicle from</h3>
              <p className="text-xs text-white/60 mt-1">
                People listed here will not see your future 24h Chronicles. You can unhide them anytime.
              </p>
            </div>

            {hiddenLoading ? (
              <p className="text-xs text-white/50 py-6 text-center">Loading privacy list...</p>
            ) : hiddenUsers.length === 0 ? (
              <div className="rounded-2xl bg-white/5 border border-white/10 p-6 text-center space-y-1.5">
                <EyeOff className="w-6 h-6 text-white/40 mx-auto" />
                <p className="text-sm font-medium text-white/85">No one is hidden</p>
                <p className="text-xs text-white/50">
                  Tap the ⋮ button next to any viewer to hide your Chronicles from them.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {hiddenUsers.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center justify-between gap-3 p-2.5 rounded-2xl bg-white/5 border border-white/10"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={u.avatarUrl} name={u.displayName} size="sm" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">{u.displayName}</div>
                        <div className="text-xs text-white/55 truncate">@{u.username}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleHide({ id: u.id, isHidden: true })}
                      className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold shrink-0"
                    >
                      Unhide
                    </button>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="w-full h-11 rounded-xl bg-white/10 hover:bg-white/15 text-sm font-semibold"
            >
              Back to viewers
            </button>
          </div>
        ) : (
          <>
            {/* Summary Action Bar */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 shrink-0">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5 text-base font-bold font-mono-num">
                  <Users className="w-5 h-5 text-white/85" />
                  {viewsCount}
                </span>
                {reactedCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-200 text-xs font-semibold font-mono-num">
                    ❤️ {reactedCount}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setHighlightOpen((v) => !v)}
                  aria-label="Add Chronicle to Highlight"
                  className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center text-white/90"
                  title="Add to Highlight"
                >
                  <Gem className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete((v) => !v)}
                  aria-label="Delete Chronicle"
                  className="w-10 h-10 rounded-full hover:bg-rose-500/20 text-white/90 hover:text-rose-300 flex items-center justify-center"
                  title="Delete Chronicle"
                >
                  <Trash2 className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Inline Add to Highlight Panel */}
            {highlightOpen && (
              <div className="mx-4 mt-3 p-3 rounded-2xl bg-white/5 border border-white/10 space-y-2 shrink-0">
                <div className="text-xs font-semibold text-white/90">Add to Profile Highlight</div>
                {highlightNotice ? (
                  <p className="text-xs text-emerald-300 font-medium flex items-center gap-1.5">
                    <Check className="w-4 h-4" />
                    {highlightNotice}
                  </p>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={highlightTitle}
                      onChange={(e) => setHighlightTitle(e.target.value)}
                      maxLength={28}
                      placeholder="Highlight title (e.g. Memories)"
                      className="flex-1 px-3 py-2 rounded-xl bg-black/40 border border-white/15 text-xs text-white placeholder:text-white/45 outline-none"
                    />
                    <button
                      type="button"
                      disabled={highlightBusy}
                      onClick={() => void handleSaveHighlight()}
                      className="px-3.5 py-2 rounded-xl bg-[#4f6ef7] hover:bg-[#5f7cff] text-xs font-semibold disabled:opacity-50"
                    >
                      {highlightBusy ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Inline Delete Confirmation */}
            {confirmDelete && (
              <div className="mx-4 mt-3 p-3 rounded-2xl bg-rose-500/15 border border-rose-400/30 flex items-center justify-between gap-3 shrink-0">
                <span className="text-xs text-rose-100 font-medium">Delete this Chronicle permanently?</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="px-3 py-1.5 rounded-lg bg-white/10 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleConfirmDelete()}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {deleting ? 'Deleting...' : 'Delete'}
                  </button>
                </div>
              </div>
            )}

            {/* Header + Filter Controls */}
            <div className="px-4 pt-4 pb-2 space-y-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[15px] font-bold text-white">Who viewed your Chronicle</h3>
                {viewers.length > 0 && (
                  <div className="flex items-center gap-1 bg-white/5 p-0.5 rounded-full">
                    <button
                      type="button"
                      onClick={() => setFilter('all')}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors ${
                        filter === 'all' ? 'bg-white text-zinc-950' : 'text-white/65'
                      }`}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilter('reacted')}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors ${
                        filter === 'reacted' ? 'bg-white text-zinc-950' : 'text-white/65'
                      }`}
                    >
                      Reacted ({reactedCount})
                    </button>
                  </div>
                )}
              </div>

              {viewers.length >= 4 && (
                <div className="relative">
                  <Search className="w-4 h-4 text-white/45 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search viewers..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white placeholder:text-white/45 outline-none"
                  />
                </div>
              )}
            </div>

            {/* Viewers List */}
            <div className="flex-1 overflow-y-auto px-4 pb-6 space-y-1.5">
              {error && (
                <p className="text-xs text-rose-300 bg-rose-500/15 rounded-xl px-3 py-2 my-2">{error}</p>
              )}

              {loading ? (
                <div className="py-12 text-center text-xs text-white/50">Loading viewers...</div>
              ) : filteredViewers.length === 0 ? (
                <div className="py-12 text-center space-y-1.5">
                  <Users className="w-8 h-8 text-white/30 mx-auto" />
                  <p className="text-sm font-semibold text-white/85">
                    {viewers.length === 0 ? 'No views yet' : 'No matching viewers'}
                  </p>
                  <p className="text-xs text-white/50">
                    {viewers.length === 0
                      ? 'When people watch your Chronicle, they will show up here.'
                      : 'Try clearing your search or filter.'}
                  </p>
                </div>
              ) : (
                filteredViewers.map((viewer) => {
                  const menuOpen = menuViewerId === viewer.id;
                  return (
                    <div
                      key={viewer.id}
                      className="relative flex items-center justify-between gap-3 py-2 px-1 rounded-2xl hover:bg-white/5"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (viewer.hasActiveChronicle && onOpenViewerChronicle) {
                            onOpenViewerChronicle(viewer.id);
                          } else {
                            onClose();
                            onNavigateProfile(viewer.username);
                          }
                        }}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left"
                      >
                        <div className="relative shrink-0">
                          <Avatar
                            src={viewer.avatarUrl}
                            name={viewer.displayName}
                            size="md"
                            ring={viewer.hasActiveChronicle}
                          />
                          {viewer.reactionEmoji && (
                            <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-zinc-950 border border-white/20 flex items-center justify-center text-[11px] shadow">
                              {viewer.reactionEmoji}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[14px] font-semibold text-white truncate">
                              {viewer.displayName}
                            </span>
                            {viewer.hasBadge && <VerifiedBadge size="xs" />}
                            {viewer.isHidden && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-white/60 shrink-0">
                                Hidden
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-white/50 truncate font-mono-num">
                            @{viewer.username} · {formatRelativeTime(viewer.viewedAt)}
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMenuViewerId((prev) => (prev === viewer.id ? null : viewer.id));
                        }}
                        aria-label={`More options for ${viewer.displayName}`}
                        className="w-9 h-9 rounded-full hover:bg-white/10 flex items-center justify-center text-white/75 shrink-0"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      {menuOpen && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-2 top-12 z-30 w-52 rounded-2xl bg-zinc-900 border border-white/15 shadow-2xl overflow-hidden py-1"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setMenuViewerId(null);
                              onClose();
                              onNavigateProfile(viewer.username);
                            }}
                            className="w-full px-3.5 py-2.5 text-left text-xs font-medium hover:bg-white/10 flex items-center gap-2.5"
                          >
                            <User className="w-4 h-4 text-white/70" />
                            <span>View profile</span>
                          </button>
                          {onOpenMessages && (
                            <button
                              type="button"
                              onClick={() => {
                                setMenuViewerId(null);
                                onClose();
                                onOpenMessages(viewer.username);
                              }}
                              className="w-full px-3.5 py-2.5 text-left text-xs font-medium hover:bg-white/10 flex items-center gap-2.5"
                            >
                              <MessageCircle className="w-4 h-4 text-white/70" />
                              <span>Message @{viewer.username}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleToggleHide(viewer)}
                            className="w-full px-3.5 py-2.5 text-left text-xs font-medium hover:bg-white/10 text-rose-300 flex items-center gap-2.5"
                          >
                            <EyeOff className="w-4 h-4" />
                            <span>{viewer.isHidden ? 'Unhide your Chronicle' : 'Hide your Chronicle'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
