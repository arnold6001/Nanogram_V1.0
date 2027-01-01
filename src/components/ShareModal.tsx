import { useEffect, useState } from 'react';
import { buildPublicUrl } from '../lib/appUrl';
import {
  AtSign,
  Check,
  Download,
  Link2,
  Loader2,
  PlusCircle,
  Radio,
  Repeat2,
  Search,
  Share2,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadWatermarkedMedia } from '../lib/watermark';
import type { GroupChatSummary, PostItem, PulseRoom, UserSummary } from '../types';
import { Avatar } from './Avatar';
import { SocialShareRow } from './SocialShareRow';

interface ShareModalProps {
  post: PostItem;
  onClose: () => void;
  onShared: (newCount: number) => void;
  onAddToChronicle?: (post: PostItem) => void;
  onReposted?: (isReposted: boolean, repostsCount: number) => void;
}

export function ShareModal({
  post,
  onClose,
  onShared,
  onAddToChronicle,
  onReposted,
}: ShareModalProps) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [groups, setGroups] = useState<GroupChatSummary[]>([]);
  const [myPulseRooms, setMyPulseRooms] = useState<PulseRoom[]>([]);
  const [sentIds, setSentIds] = useState<number[]>([]);
  const [sentGroupIds, setSentGroupIds] = useState<number[]>([]);
  const [sentRoomIds, setSentRoomIds] = useState<number[]>([]);
  const [copied, setCopied] = useState(false);
  const [echoed, setEchoed] = useState(false);
  const [addingChronicle, setAddingChronicle] = useState(false);
  const [addedToChronicle, setAddedToChronicle] = useState(false);
  const [repostedLocal, setRepostedLocal] = useState(Boolean(post.isReposted));
  const [repostComposerOpen, setRepostComposerOpen] = useState(false);
  const [repostNote, setRepostNote] = useState('');
  const [repostBusy, setRepostBusy] = useState(false);
  const [sendingId, setSendingId] = useState<number | null>(null);
  const [sendingGroupId, setSendingGroupId] = useState<number | null>(null);
  const [sendingRoomId, setSendingRoomId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [statusNotice, setStatusNotice] = useState('');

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
    }, 160);
    return () => clearTimeout(timer);
  }, [query]);

  const recordShare = async () => {
    try {
      const res = await apiRequest<{ sharesCount: number }>(`/api/posts/${post.id}/share`, {
        method: 'POST',
      });
      onShared(res.sharesCount);
    } catch {
      onShared(post.sharesCount + 1);
    }
  };

  const handleCopyLink = async () => {
    const url = buildPublicUrl(`/post/${post.id}`);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setStatusNotice('Link copied to clipboard');
      void recordShare();
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy link automatically.');
    }
  };

  const handleSendDm = async (recipient: UserSummary) => {
    if (sendingId || sentIds.includes(recipient.id)) return;
    setSendingId(recipient.id);
    setError('');
    try {
      await apiRequest('/api/messages', {
        method: 'POST',
        body: {
          receiverId: recipient.id,
          body: `Shared a ${post.postType === 'insight' ? 'Nanogram Insight' : 'post'}`,
          sharedPostId: post.id,
        },
      });
      setSentIds((prev) => [...prev, recipient.id]);
      setStatusNotice(`Sent to @${recipient.username}`);
      onShared(post.sharesCount + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSendingId(null);
    }
  };

  const buildSharePayloadText = () => {
    const label = post.postType === 'insight' ? 'Nanogram Insight' : 'post';
    const url = buildPublicUrl(`/post/${post.id}`);
    const captionSnippet = post.caption ? `: "${post.caption.slice(0, 140)}"` : '';
    return `Shared a ${label} by @${post.author.username}${captionSnippet}\n${url}`;
  };

  const getShareableMedia = () => {
    const url = post.mediaUrl || '';
    const kind = post.mediaKind === 'video' ? 'video' : post.mediaKind === 'image' ? 'image' : '';
    if (!url || !kind) return null;
    if (
      url.startsWith('/uploads/') ||
      url.startsWith('/api/media/mega/') ||
      /^https?:\/\//i.test(url)
    ) {
      return { mediaUrl: url, mediaKind: kind as 'image' | 'video' };
    }
    return null;
  };

  const handleSendToGroup = async (group: GroupChatSummary) => {
    if (sendingGroupId || sentGroupIds.includes(group.id)) return;
    setSendingGroupId(group.id);
    setError('');
    try {
      const media = getShareableMedia();
      await apiRequest(`/api/groups/${group.id}/messages`, {
        method: 'POST',
        body: {
          body: buildSharePayloadText(),
          ...(media ? { mediaUrl: media.mediaUrl, mediaKind: media.mediaKind } : {}),
        },
      });
      setSentGroupIds((prev) => [...prev, group.id]);
      setStatusNotice(`Shared to group "${group.name}"`);
      void recordShare();
    } catch (err) {
      setError((err as Error).message || 'Could not share to group.');
    } finally {
      setSendingGroupId(null);
    }
  };

  const handleSendToPulseRoom = async (room: PulseRoom) => {
    if (sendingRoomId || sentRoomIds.includes(room.id)) return;
    setSendingRoomId(room.id);
    setError('');
    try {
      const media = getShareableMedia();
      await apiRequest(`/api/pulse-rooms/${room.id}/messages`, {
        method: 'POST',
        body: {
          body: buildSharePayloadText().slice(0, 580),
          mediaUrl: media?.mediaUrl || '',
          mediaKind: media?.mediaKind || '',
        },
      });
      setSentRoomIds((prev) => [...prev, room.id]);
      setStatusNotice(`Broadcasted to Pulse Room "${room.title}"`);
      void recordShare();
    } catch (err) {
      setError((err as Error).message || 'Could not broadcast to Pulse Room.');
    } finally {
      setSendingRoomId(null);
    }
  };

  const handleDownload = () => {
    if (!post.mediaUrl) return;
    setStatusNotice('Downloading watermarked media…');
    void downloadWatermarkedMedia(
      post.mediaUrl,
      post.mediaKind ?? 'image',
      post.author.username,
      `nanogram-post-${post.id}`
    );
  };

  const handleRepost = async (overrideNote?: string, updateOnly = false) => {
    if (repostBusy) return;
    setRepostBusy(true);
    setError('');
    try {
      const body: Record<string, unknown> = {};
      if (typeof overrideNote === 'string' && overrideNote.trim()) {
        body.note = overrideNote.trim().slice(0, 200);
      }
      if (updateOnly) {
        body.updateNote = true;
      }
      const res = await apiRequest<{ isReposted: boolean; repostsCount: number; note?: string }>(
        `/api/posts/${post.id}/repost`,
        { method: 'POST', body }
      );
      setRepostedLocal(res.isReposted);
      setRepostComposerOpen(false);
      if (res.isReposted) {
        setStatusNotice(updateOnly ? 'Repost note updated' : 'Reposted to your profile');
      } else {
        setRepostNote('');
        setStatusNotice('Repost removed');
      }
      onReposted?.(res.isReposted, res.repostsCount);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRepostBusy(false);
    }
  };

  const handleShareToEcho = async () => {
    if (echoed) return;
    try {
      await apiRequest('/api/echoes', {
        method: 'POST',
        body: {
          body: `${post.caption ? post.caption.slice(0, 180) : `Check out @${post.author.username}'s ${post.postType}`} — /post/${post.id}`,
          topic: 'General',
        },
      });
      setEchoed(true);
      setStatusNotice('Shared as an Echo!');
      void recordShare();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleAddToChronicle = async () => {
    if (addingChronicle || addedToChronicle) return;
    setAddingChronicle(true);
    setError('');
    try {
      const res = await apiRequest<{ sharesCount: number }>(
        `/api/chronicles/from-post/${post.id}`,
        { method: 'POST' }
      );
      setAddedToChronicle(true);
      setStatusNotice(
        `Added ${post.postType === 'insight' ? 'Insight' : 'post'} to your Chronicles!`
      );
      onShared(res.sharesCount);
      onAddToChronicle?.(post);
    } catch (err) {
      setError((err as Error).message || 'Could not add to Chronicles.');
    } finally {
      setAddingChronicle(false);
    }
  };

  const handleSystemShare = async () => {
    const url = buildPublicUrl(`/post/${post.id}`);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Nanogram · @${post.author.username}`,
          text: post.caption || 'Check this out on Nanogram',
          url,
        });
        void recordShare();
      } catch {
        // user cancelled share sheet
      }
    } else {
      await handleCopyLink();
    }
  };

  const handleSendToNanoAi = async () => {
    try {
      const res = await apiRequest<{ peer: { id: number } }>('/api/messages/resolve/nano_ai');
      await apiRequest('/api/messages', {
        method: 'POST',
        body: {
          receiverId: res.peer.id,
          body: 'Write me a fresh remix caption for this!',
          sharedPostId: post.id,
        },
      });
      setStatusNotice('Sent to Nano AI (@nano_ai)!');
      onShared(post.sharesCount + 1);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md bg-zinc-900 text-white border border-white/10 rounded-t-[28px] sm:rounded-[28px] pt-3 pb-4 space-y-4 max-h-[84vh] flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 rounded-full bg-white/25 mx-auto shrink-0" />

        {/* Search row */}
        <div className="px-4 flex items-center gap-2 shrink-0">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-white/50 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search"
              className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-white/10 text-sm outline-none placeholder:text-white/45"
            />
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share sheet"
            className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center shrink-0 hover:bg-white/20"
          >
            {query ? <UserPlus className="w-4 h-4" /> : <X className="w-4 h-4" />}
          </button>
        </div>

        {(error || statusNotice) && (
          <div className="px-4 shrink-0">
            <p
              className={`text-xs px-3 py-2 rounded-xl font-medium ${
                error ? 'bg-rose-500/20 text-rose-200' : 'bg-emerald-500/20 text-emerald-200'
              }`}
            >
              {error || statusNotice}
            </p>
          </div>
        )}

        {/* Groups & Hosted Pulse Rooms quick-share strip */}
        {(groups.length > 0 || myPulseRooms.length > 0) && (
          <div className="px-4 shrink-0 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-white/50">
              Groups & Pulse Rooms
            </div>
            <div className="flex items-start gap-3 overflow-x-auto no-scrollbar pb-1">
              {groups
                .filter((g) => !query.trim() || g.name.toLowerCase().includes(query.trim().toLowerCase()))
                .slice(0, 10)
                .map((group) => {
                  const sent = sentGroupIds.includes(group.id);
                  const busy = sendingGroupId === group.id;
                  return (
                    <button
                      key={`grp-${group.id}`}
                      type="button"
                      disabled={sent || busy}
                      onClick={() => void handleSendToGroup(group)}
                      className="flex flex-col items-center gap-1 w-16 shrink-0 disabled:opacity-90"
                    >
                      <div className="relative">
                        {group.avatarUrl ? (
                          <img
                            src={group.avatarUrl}
                            alt={group.name}
                            className="w-12 h-12 rounded-2xl object-cover border border-white/15"
                          />
                        ) : (
                          <span className="w-12 h-12 rounded-2xl bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 flex items-center justify-center">
                            <Users className="w-5 h-5" />
                          </span>
                        )}
                        {sent ? (
                          <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-emerald-500 border-2 border-zinc-900 flex items-center justify-center">
                            <Check className="w-3 h-3 text-white" strokeWidth={3} />
                          </span>
                        ) : busy ? (
                          <span className="absolute inset-0 rounded-2xl bg-black/50 flex items-center justify-center">
                            <Loader2 className="w-4 h-4 animate-spin text-white" />
                          </span>
                        ) : null}
                      </div>
                      <span className="text-[11px] text-white/85 truncate w-full text-center">
                        {sent ? 'Sent' : group.name}
                      </span>
                    </button>
                  );
                })}
              {myPulseRooms
                .filter((r) => !query.trim() || r.title.toLowerCase().includes(query.trim().toLowerCase()))
                .slice(0, 8)
                .map((room) => {
                  const sent = sentRoomIds.includes(room.id);
                  const busy = sendingRoomId === room.id;
                  return (
                    <button
                      key={`room-${room.id}`}
                      type="button"
                      disabled={sent || busy}
                      onClick={() => void handleSendToPulseRoom(room)}
                      className="flex flex-col items-center gap-1 w-16 shrink-0 disabled:opacity-90"
                    >
                      <div className="relative">
                        {room.avatarUrl ? (
                          <img
                            src={room.avatarUrl}
                            alt={room.title}
                            className="w-12 h-12 rounded-2xl object-cover border border-sky-400/40"
                          />
                        ) : (
                          <span
                            className="w-12 h-12 rounded-2xl text-white flex items-center justify-center border border-white/15"
                            style={{ backgroundColor: room.themeColor || '#2563eb' }}
                          >
                            <Radio className="w-5 h-5" />
                          </span>
                        )}
                        {sent ? (
                          <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-sky-500 border-2 border-zinc-900 flex items-center justify-center">
                            <Check className="w-3 h-3 text-white" strokeWidth={3} />
                          </span>
                        ) : busy ? (
                          <span className="absolute inset-0 rounded-2xl bg-black/50 flex items-center justify-center">
                            <Loader2 className="w-4 h-4 animate-spin text-white" />
                          </span>
                        ) : null}
                      </div>
                      <span className="text-[11px] text-sky-300 truncate w-full text-center">
                        {sent ? 'Posted' : room.title}
                      </span>
                    </button>
                  );
                })}
            </div>
          </div>
        )}

        {/* 3-column circular member avatar grid */}
        <div className="flex-1 overflow-y-auto px-4 min-h-[160px]">
          {users.length === 0 ? (
            <p className="text-xs text-white/55 text-center py-8">No matching members found.</p>
          ) : (
            <div className="grid grid-cols-3 gap-x-3 gap-y-5 py-1">
              {users.slice(0, 12).map((person) => {
                const sent = sentIds.includes(person.id);
                const busy = sendingId === person.id;
                return (
                  <button
                    key={person.id}
                    type="button"
                    disabled={sent || busy}
                    onClick={() => void handleSendDm(person)}
                    className="flex flex-col items-center gap-1.5 group disabled:opacity-90"
                  >
                    <div className="relative">
                      <Avatar src={person.avatarUrl} name={person.displayName} size="lg" />
                      {sent ? (
                        <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-[#4f6df5] border-2 border-zinc-900 flex items-center justify-center">
                          <Check className="w-3.5 h-3.5 text-white" strokeWidth={3} />
                        </span>
                      ) : busy ? (
                        <span className="absolute inset-0 rounded-full bg-black/45 flex items-center justify-center text-[10px] font-bold">
                          ...
                        </span>
                      ) : (
                        <span className="absolute bottom-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-zinc-900" />
                      )}
                    </div>
                    <span className="text-xs font-medium truncate w-full text-center text-white/90">
                      {sent ? 'Sent' : person.displayName}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Social Share to Row */}
        <div className="border-t border-white/10 pt-3 px-4 shrink-0">
          <SocialShareRow
            url={buildPublicUrl(`/post/${post.id}`)}
            text={
              post.caption
                ? `${post.caption.slice(0, 120)} — @${post.author.username} on Nanogram`
                : `Check out @${post.author.username}'s ${post.postType === 'insight' ? 'Insight' : 'post'} on Nanogram`
            }
            onShareToChronicle={() => void handleAddToChronicle()}
            chronicleBusy={addingChronicle}
            chronicleAdded={addedToChronicle}
            onNotice={setStatusNotice}
            onExternalClick={() => void recordShare()}
          />
        </div>

        {/* Optional Repost Note Composer */}
        {repostComposerOpen && (
          <div className="border-t border-white/10 px-4 py-3 space-y-2 shrink-0 bg-black/20">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-emerald-400 inline-flex items-center gap-1.5">
                <Repeat2 className="w-3.5 h-3.5" />
                {repostedLocal ? 'Edit your repost caption' : `Repost ${post.postType === 'insight' ? 'Insight' : 'post'} as your own copy`}
              </span>
              <span className="text-[11px] ng-muted">{repostNote.length}/300</span>
            </div>
            <p className="text-[11px] ng-muted leading-snug">
              Creates an independent copy on your profile with &ldquo;Reposted from @{post.repostedFrom?.username || post.author.username}&rdquo; credit.
            </p>
            <input
              type="text"
              value={repostNote}
              maxLength={300}
              onChange={(e) => setRepostNote(e.target.value)}
              placeholder="Add your own caption (optional)"
              className="w-full h-9 px-3 rounded-xl ng-surface-alt border ng-border text-xs outline-none focus:border-emerald-400"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRepostComposerOpen(false)}
                className="px-3 h-8 rounded-lg text-xs font-medium ng-muted hover:opacity-80"
              >
                Cancel
              </button>
              {repostedLocal && (
                <button
                  type="button"
                  disabled={repostBusy}
                  onClick={() => void handleRepost(undefined, false)}
                  className="px-3 h-8 rounded-lg text-xs font-semibold border ng-border text-rose-400 hover:bg-rose-500/10 disabled:opacity-50"
                >
                  Undo repost
                </button>
              )}
              <button
                type="button"
                disabled={repostBusy}
                onClick={() => void handleRepost(repostNote, repostedLocal)}
                className="px-3.5 h-8 rounded-lg text-xs font-semibold bg-emerald-500 text-white hover:bg-emerald-400 disabled:opacity-50"
              >
                {repostBusy ? 'Saving...' : repostedLocal ? 'Save note' : 'Repost now'}
              </button>
            </div>
          </div>
        )}

        {/* Bottom horizontal quick actions bar (100% Nanogram original actions) */}
        <div className="border-t border-white/10 pt-3 px-3 overflow-x-auto no-scrollbar shrink-0">
          <div className="flex items-start gap-3 min-w-max">
            <ShareActionIcon
              icon={addingChronicle ? Loader2 : addedToChronicle ? Check : PlusCircle}
              label={addingChronicle ? 'Adding...' : addedToChronicle ? 'Added!' : 'Add to Chronicles'}
              active={addedToChronicle}
              spin={addingChronicle}
              onClick={() => void handleAddToChronicle()}
            />
            <ShareActionIcon
              icon={copied ? Check : Link2}
              label={copied ? 'Copied!' : 'Copy link'}
              onClick={() => void handleCopyLink()}
            />
            <ShareActionIcon
              icon={Download}
              label="Download"
              onClick={handleDownload}
            />
            <ShareActionIcon
              icon={Repeat2}
              label={repostedLocal ? 'Reposted' : 'Repost'}
              active={repostedLocal}
              onClick={() => setRepostComposerOpen((open) => !open)}
            />
            <ShareActionIcon
              icon={AtSign}
              label={echoed ? 'Echoed!' : 'Echo'}
              active={echoed}
              onClick={() => void handleShareToEcho()}
            />
            <ShareActionIcon
              icon={Sparkles}
              label="Nano AI"
              accent
              onClick={() => void handleSendToNanoAi()}
            />
            <ShareActionIcon
              icon={Share2}
              label="More"
              onClick={() => void handleSystemShare()}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function ShareActionIcon({
  icon: Icon,
  label,
  onClick,
  active = false,
  accent = false,
  spin = false,
}: {
  icon: typeof Link2;
  label: string;
  onClick: () => void;
  active?: boolean;
  accent?: boolean;
  spin?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-center gap-1.5 w-[70px] shrink-0 text-center group"
    >
      <span
        className={`w-12 h-12 rounded-full flex items-center justify-center transition-transform group-active:scale-95 ${
          accent
            ? 'bg-gradient-to-tr from-[#4f6df5] to-[#22d3ee] text-white'
            : active
              ? 'bg-emerald-500 text-white'
              : 'bg-white/10 text-white hover:bg-white/20'
        }`}
      >
        <Icon className={`w-5 h-5 ${spin ? 'animate-spin' : ''}`} />
      </span>
      <span className="text-[11px] leading-tight text-white/85">{label}</span>
    </button>
  );
}
