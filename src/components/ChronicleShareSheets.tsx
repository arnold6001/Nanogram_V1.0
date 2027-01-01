import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  Heart,
  Plus,
  Radio,
  Search,
  Send,
  Star,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { buildPublicUrl } from '../lib/appUrl';
import { useAuth } from '../context/AuthContext';
import type { ChronicleHighlight, GroupChatSummary, PulseRoom, UserSummary } from '../types';
import { Avatar } from './Avatar';

interface ChronicleShareSheetProps {
  open: boolean;
  previewUrl: string;
  isVideo: boolean;
  audience: 'public' | 'close_friends';
  crosspostEcho: boolean;
  submitting: boolean;
  onChangeAudience: (aud: 'public' | 'close_friends') => void;
  onToggleCrosspostEcho: (val: boolean) => void;
  onOpenHighlightPicker: () => void;
  onClose: () => void;
  onShare: () => void;
}

export function ChronicleShareSheet({
  open,
  previewUrl,
  isVideo,
  audience,
  crosspostEcho,
  submitting,
  onChangeAudience,
  onToggleCrosspostEcho,
  onOpenHighlightPicker,
  onClose,
  onShare,
}: ChronicleShareSheetProps) {
  const { user } = useAuth();
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[85] bg-black/80 backdrop-blur-sm flex flex-col justify-end"
      onClick={onClose}
    >
      {/* Floating Preview Card */}
      <div className="flex-1 flex items-center justify-center p-4 pointer-events-none">
        <div className="w-32 sm:w-36 aspect-[9/16] rounded-2xl overflow-hidden border border-white/20 shadow-2xl bg-black">
          {isVideo ? (
            <video src={previewUrl} muted autoPlay loop playsInline className="w-full h-full object-cover" />
          ) : (
            <img src={previewUrl} alt="Chronicle preview" className="w-full h-full object-cover" />
          )}
        </div>
      </div>

      {/* Share Sheet */}
      <div
        className="w-full max-w-md mx-auto bg-zinc-900 text-white rounded-t-[28px] p-5 pb-6 space-y-4 border-t border-white/10 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 rounded-full bg-white/25 mx-auto" />
        <h2 className="text-center font-display text-lg font-bold">Share</h2>

        <div className="space-y-1">
          <button
            type="button"
            onClick={() => onChangeAudience('public')}
            className="w-full flex items-center justify-between gap-3 py-3 px-2 rounded-2xl hover:bg-white/5 text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Avatar src={user?.avatarUrl || ''} name={user?.displayName || 'You'} size="md" />
              <div className="min-w-0">
                <div className="text-sm font-semibold">Your Chronicle</div>
                <div className="text-xs text-white/60">Visible for 24 hours to everyone</div>
              </div>
            </div>
            <span
              className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 ${
                audience === 'public' ? 'border-[#5b9bff] bg-[#5b9bff]' : 'border-white/40'
              }`}
            >
              {audience === 'public' && <span className="w-2.5 h-2.5 rounded-full bg-white" />}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onChangeAudience('close_friends')}
            className="w-full flex items-center justify-between gap-3 py-3 px-2 rounded-2xl hover:bg-white/5 text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-11 h-11 rounded-full bg-emerald-500 flex items-center justify-center shrink-0">
                <Star className="w-5 h-5 fill-white text-white" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold">Inner Circle</div>
                <div className="text-xs text-white/60">Only your trusted friends list</div>
              </div>
            </div>
            <span
              className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 ${
                audience === 'close_friends' ? 'border-emerald-400 bg-emerald-500' : 'border-white/40'
              }`}
            >
              {audience === 'close_friends' && <span className="w-2.5 h-2.5 rounded-full bg-white" />}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onToggleCrosspostEcho(!crosspostEcho)}
            className="w-full flex items-center justify-between gap-3 py-3 px-2 rounded-2xl hover:bg-white/5 text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-11 h-11 rounded-full border border-white/25 flex items-center justify-center shrink-0">
                <Send className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold">Also share to Echoes</div>
                <div className="text-xs text-white/60">Post a quick Echo with your caption</div>
              </div>
            </div>
            <span
              className={`w-10 h-6 rounded-full p-0.5 transition-colors flex items-center ${
                crosspostEcho ? 'bg-[#5b9bff] justify-end' : 'bg-white/20 justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-white shadow" />
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenHighlightPicker}
            className="w-full flex items-center justify-between gap-3 py-3 px-2 rounded-2xl hover:bg-white/5 text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-11 h-11 rounded-full border border-white/25 flex items-center justify-center shrink-0">
                <Plus className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold">Add to Highlights after sharing</div>
                <div className="text-xs text-[#f4a261]">Pin permanently on your profile</div>
              </div>
            </div>
          </button>
        </div>

        <button
          type="button"
          disabled={submitting}
          onClick={onShare}
          className="w-full min-h-[48px] rounded-xl bg-[#4f6df5] hover:bg-[#607bf7] text-white text-sm font-semibold disabled:opacity-55"
        >
          {submitting ? 'Sharing Chronicle...' : 'Share'}
        </button>
      </div>
    </div>
  );
}

interface ChronicleAlsoShareSheetProps {
  chronicleId: number;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  caption: string;
  onDone: () => void;
}

export function ChronicleAlsoShareSheet({
  chronicleId,
  mediaUrl,
  mediaKind,
  caption,
  onDone,
}: ChronicleAlsoShareSheetProps) {
  const { user } = useAuth();
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [groups, setGroups] = useState<GroupChatSummary[]>([]);
  const [myPulseRooms, setMyPulseRooms] = useState<PulseRoom[]>([]);
  const [sentIds, setSentIds] = useState<number[]>([]);
  const [sentGroupIds, setSentGroupIds] = useState<number[]>([]);
  const [sentRoomIds, setSentRoomIds] = useState<number[]>([]);
  const [sendingId, setSendingId] = useState<number | null>(null);
  const [sendingGroupId, setSendingGroupId] = useState<number | null>(null);
  const [sendingRoomId, setSendingRoomId] = useState<number | null>(null);
  const [highlightsOpen, setHighlightsOpen] = useState(false);
  const [highlights, setHighlights] = useState<ChronicleHighlight[]>([]);
  const [highlightTitle, setHighlightTitle] = useState('');
  const [highlightSaved, setHighlightSaved] = useState('');
  const [savingHighlight, setSavingHighlight] = useState(false);

  useEffect(() => {
    apiRequest<{ groups: GroupChatSummary[] }>('/api/groups')
      .then((res) =>
        setGroups(
          (res.groups || []).filter(
            (g) => !g.onlyAdminsSend || g.myRole === 'owner' || g.myRole === 'admin'
          )
        )
      )
      .catch(() => {});
    apiRequest<{ rooms: PulseRoom[] }>('/api/pulse-rooms')
      .then((res) => setMyPulseRooms((res.rooms || []).filter((r) => r.isCreator)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      apiRequest<{ users: UserSummary[] }>(`/api/users/search?q=${encodeURIComponent(query)}`)
        .then((res) => setUsers(res.users.filter((u) => !u.isSelf)))
        .catch(() => {});
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!highlightsOpen || !user) return;
    apiRequest<{ highlights: ChronicleHighlight[] }>(
      `/api/users/${encodeURIComponent(user.username)}/highlights`
    )
      .then((res) => setHighlights(res.highlights || []))
      .catch(() => {});
  }, [highlightsOpen, user]);

  const sendToUser = async (target: UserSummary) => {
    if (sendingId || sentIds.includes(target.id)) return;
    setSendingId(target.id);
    try {
      await apiRequest('/api/messages', {
        method: 'POST',
        body: {
          receiverId: target.id,
          sharedChronicleId: chronicleId,
          body: caption
            ? `Shared a new Chronicle: "${caption.slice(0, 140)}"`
            : 'Shared a new 24h Chronicle with you!',
        },
      });
      setSentIds((prev) => [...prev, target.id]);
    } catch {
      // ignore transient error
    } finally {
      setSendingId(null);
    }
  };

  const buildChronicleText = () => {
    const url = buildPublicUrl(`/?chronicle=${chronicleId}`);
    return caption
      ? `Shared a new Chronicle: "${caption.slice(0, 140)}"\n${url}`
      : `Shared a new 24h Chronicle!\n${url}`;
  };

  const sendToGroup = async (group: GroupChatSummary) => {
    if (sendingGroupId || sentGroupIds.includes(group.id)) return;
    setSendingGroupId(group.id);
    try {
      const canAttach =
        mediaUrl &&
        (mediaUrl.startsWith('/uploads/') ||
          mediaUrl.startsWith('/api/media/mega/') ||
          /^https?:\/\//i.test(mediaUrl));
      await apiRequest(`/api/groups/${group.id}/messages`, {
        method: 'POST',
        body: {
          body: buildChronicleText(),
          ...(canAttach ? { mediaUrl, mediaKind } : {}),
        },
      });
      setSentGroupIds((prev) => [...prev, group.id]);
    } catch {
      // ignore transient error
    } finally {
      setSendingGroupId(null);
    }
  };

  const sendToPulseRoom = async (room: PulseRoom) => {
    if (sendingRoomId || sentRoomIds.includes(room.id)) return;
    setSendingRoomId(room.id);
    try {
      await apiRequest(`/api/pulse-rooms/${room.id}/messages`, {
        method: 'POST',
        body: {
          body: buildChronicleText().slice(0, 580),
          mediaUrl: mediaUrl || '',
          mediaKind: mediaKind || '',
        },
      });
      setSentRoomIds((prev) => [...prev, room.id]);
    } catch {
      // ignore transient error
    } finally {
      setSendingRoomId(null);
    }
  };

  const createHighlightFromChronicle = async () => {
    const title = highlightTitle.trim() || 'Favorites';
    if (savingHighlight) return;
    setSavingHighlight(true);
    try {
      await apiRequest('/api/highlights', {
        method: 'POST',
        body: { title, chronicleIds: [chronicleId] },
      });
      setHighlightSaved(`Saved to "${title}"!`);
      setHighlightTitle('');
    } catch {
      setHighlightSaved('Could not save highlight.');
    } finally {
      setSavingHighlight(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] bg-black/85 backdrop-blur-sm flex flex-col justify-end">
      <div className="flex-1 flex items-center justify-center p-4 pointer-events-none">
        <div className="w-28 sm:w-32 aspect-[9/16] rounded-2xl overflow-hidden border border-white/20 shadow-2xl bg-black">
          {mediaKind === 'video' ? (
            <video src={mediaUrl} muted autoPlay loop playsInline className="w-full h-full object-cover" />
          ) : (
            <img src={mediaUrl} alt="Published Chronicle" className="w-full h-full object-cover" />
          )}
        </div>
      </div>

      <div className="w-full max-w-md mx-auto bg-zinc-900 text-white rounded-t-[28px] p-5 pb-6 space-y-4 max-h-[75vh] flex flex-col border-t border-white/10">
        <div className="w-10 h-1 rounded-full bg-white/25 mx-auto shrink-0" />
        <h2 className="text-center font-display text-lg font-bold shrink-0">Also share to</h2>

        <div className="flex items-center gap-2 shrink-0">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-white/50 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search"
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white/10 text-sm outline-none placeholder:text-white/45"
            />
          </div>
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center shrink-0"
          >
            {query ? <X className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-3 min-h-[160px] pr-1">
          {/* Add to Highlights expandable */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setHighlightsOpen((v) => !v)}
              className="w-full flex items-center justify-between gap-3 py-2 px-1 rounded-xl hover:bg-white/5"
            >
              <div className="flex items-center gap-3">
                <span className="w-11 h-11 rounded-full border-2 border-dashed border-rose-500 flex items-center justify-center shrink-0">
                  <Heart className="w-5 h-5 text-rose-500 fill-rose-500" />
                </span>
                <span className="text-sm font-semibold">Add to highlights</span>
              </div>
              <ChevronDown className={`w-4 h-4 text-white/60 transition-transform ${highlightsOpen ? 'rotate-180' : ''}`} />
            </button>
            {highlightsOpen && (
              <div className="p-3 rounded-2xl bg-white/5 space-y-2.5">
                {highlightSaved ? (
                  <p className="text-xs text-emerald-300 font-semibold flex items-center gap-1.5">
                    <Check className="w-4 h-4" />
                    <span>{highlightSaved}</span>
                  </p>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={28}
                      value={highlightTitle}
                      onChange={(e) => setHighlightTitle(e.target.value)}
                      placeholder="Highlight title (e.g. Memories)"
                      className="flex-1 px-3 py-2 rounded-xl bg-white/10 text-xs outline-none"
                    />
                    <button
                      type="button"
                      disabled={savingHighlight}
                      onClick={() => void createHighlightFromChronicle()}
                      className="px-3.5 py-2 rounded-xl bg-[#4f6df5] text-xs font-semibold"
                    >
                      {savingHighlight ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                )}
                {highlights.length > 0 && (
                  <p className="text-[11px] text-white/55">
                    Existing: {highlights.slice(0, 4).map((h) => h.title).join(', ')}
                  </p>
                )}
              </div>
            )}
          </div>

          {(groups.length > 0 || myPulseRooms.length > 0) && (
            <div className="space-y-2 pt-1">
              <div className="text-xs font-semibold text-white/60 px-1">Groups & Pulse Rooms</div>
              {groups
                .filter((g) => !query.trim() || g.name.toLowerCase().includes(query.trim().toLowerCase()))
                .slice(0, 8)
                .map((group) => {
                  const sent = sentGroupIds.includes(group.id);
                  return (
                    <div key={`grp-${group.id}`} className="flex items-center justify-between gap-3 py-1">
                      <div className="flex items-center gap-3 min-w-0">
                        {group.avatarUrl ? (
                          <img src={group.avatarUrl} alt={group.name} className="w-10 h-10 rounded-2xl object-cover border border-white/15 shrink-0" />
                        ) : (
                          <span className="w-10 h-10 rounded-2xl bg-indigo-500/30 text-indigo-200 flex items-center justify-center shrink-0">
                            <Users className="w-4 h-4" />
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate">{group.name}</div>
                          <div className="text-xs text-white/55 truncate">Group · {group.membersCount} members</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={sent || sendingGroupId === group.id}
                        onClick={() => void sendToGroup(group)}
                        className={`px-4 py-2 rounded-xl text-xs font-semibold shrink-0 min-h-[36px] ${
                          sent ? 'bg-white/10 text-white/75' : 'bg-[#4f6df5] hover:bg-[#607bf7] text-white'
                        }`}
                      >
                        {sent ? 'Sent' : sendingGroupId === group.id ? '...' : 'Send'}
                      </button>
                    </div>
                  );
                })}
              {myPulseRooms
                .filter((r) => !query.trim() || r.title.toLowerCase().includes(query.trim().toLowerCase()))
                .slice(0, 6)
                .map((room) => {
                  const sent = sentRoomIds.includes(room.id);
                  return (
                    <div key={`room-${room.id}`} className="flex items-center justify-between gap-3 py-1">
                      <div className="flex items-center gap-3 min-w-0">
                        {room.avatarUrl ? (
                          <img src={room.avatarUrl} alt={room.title} className="w-10 h-10 rounded-2xl object-cover border border-sky-400/40 shrink-0" />
                        ) : (
                          <span
                            className="w-10 h-10 rounded-2xl text-white flex items-center justify-center shrink-0"
                            style={{ backgroundColor: room.themeColor || '#2563eb' }}
                          >
                            <Radio className="w-4 h-4" />
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate">{room.title}</div>
                          <div className="text-xs text-sky-300/80 truncate">Pulse Room · {room.membersCount} members</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={sent || sendingRoomId === room.id}
                        onClick={() => void sendToPulseRoom(room)}
                        className={`px-4 py-2 rounded-xl text-xs font-semibold shrink-0 min-h-[36px] ${
                          sent ? 'bg-white/10 text-white/75' : 'bg-sky-500 hover:bg-sky-400 text-white'
                        }`}
                      >
                        {sent ? 'Posted' : sendingRoomId === room.id ? '...' : 'Post'}
                      </button>
                    </div>
                  );
                })}
            </div>
          )}

          <div className="text-xs font-semibold text-white/60 px-1 pt-1">Messages</div>
          {users.length === 0 ? (
            <p className="text-xs text-white/50 text-center py-4">No matching members.</p>
          ) : (
            <div className="space-y-2">
              {users.slice(0, 12).map((member) => {
                const sent = sentIds.includes(member.id);
                return (
                  <div key={member.id} className="flex items-center justify-between gap-3 py-1">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={member.avatarUrl} name={member.displayName} size="md" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">{member.displayName}</div>
                        <div className="text-xs text-white/55 truncate">{member.username}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={sent || sendingId === member.id}
                      onClick={() => void sendToUser(member)}
                      className={`px-4 py-2 rounded-xl text-xs font-semibold shrink-0 min-h-[36px] ${
                        sent ? 'bg-white/10 text-white/75' : 'bg-[#4f6df5] hover:bg-[#607bf7] text-white'
                      }`}
                    >
                      {sent ? 'Sent' : sendingId === member.id ? '...' : 'Send'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onDone}
          className="w-full min-h-[48px] rounded-xl bg-[#4f6df5] hover:bg-[#607bf7] text-white text-sm font-semibold shrink-0"
        >
          Done
        </button>
      </div>
    </div>
  );
}
