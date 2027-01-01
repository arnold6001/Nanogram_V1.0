import { useEffect, useState } from 'react';
import { buildPublicUrl } from '../lib/appUrl';
import {
  AtSign,
  Check,
  Download,
  Link2,
  Loader2,
  PlusCircle,
  Repeat2,
  Search,
  Share2,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadWatermarkedMedia } from '../lib/watermark';
import type { PostItem, UserSummary } from '../types';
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
  const [sentIds, setSentIds] = useState<number[]>([]);
  const [copied, setCopied] = useState(false);
  const [echoed, setEchoed] = useState(false);
  const [addingChronicle, setAddingChronicle] = useState(false);
  const [addedToChronicle, setAddedToChronicle] = useState(false);
  const [repostedLocal, setRepostedLocal] = useState(Boolean(post.isReposted));
  const [sendingId, setSendingId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [statusNotice, setStatusNotice] = useState('');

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

  const handleRepost = async () => {
    try {
      const res = await apiRequest<{ isReposted: boolean; repostsCount: number }>(
        `/api/posts/${post.id}/repost`,
        { method: 'POST' }
      );
      setRepostedLocal(res.isReposted);
      setStatusNotice(res.isReposted ? 'Reposted to your profile' : 'Repost removed');
      onReposted?.(res.isReposted, res.repostsCount);
    } catch (err) {
      setError((err as Error).message);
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

        {/* 3-column circular member avatar grid */}
        <div className="flex-1 overflow-y-auto px-4 min-h-[180px]">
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
              onClick={() => void handleRepost()}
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
