import { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Repeat2,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatExactTimestamp } from '../lib/format';
import { Avatar } from './Avatar';
import { MediaFrame } from './MediaFrame';
import { VerifiedBadge } from './VerifiedBadge';

interface RepostAdminEntry {
  reposterId: number;
  postId: number;
  note: string;
  createdAt: number;
  reposter: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: boolean;
    repostRestricted: boolean;
  };
  creator: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: boolean;
  };
  post: {
    id: number;
    postType: 'post' | 'insight';
    caption: string;
    mediaUrl: string;
    mediaKind: 'image' | 'video';
  };
}

interface RepostsAdminResponse {
  repostsEnabled: boolean;
  stats: {
    totalReposts: number;
    repostsToday: number;
    restrictedUsers: number;
  };
  reposts: RepostAdminEntry[];
}

export function AdminRepostsTab() {
  const [repostsEnabled, setRepostsEnabled] = useState(true);
  const [stats, setStats] = useState({
    totalReposts: 0,
    repostsToday: 0,
    restrictedUsers: 0,
  });
  const [reposts, setReposts] = useState<RepostAdminEntry[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [toggleBusy, setToggleBusy] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const loadReposts = useCallback(async (search = '') => {
    setLoading(true);
    try {
      const res = await apiRequest<RepostsAdminResponse>(
        `/api/admin/reposts?q=${encodeURIComponent(search)}`,
        { useAdminToken: true }
      );
      setRepostsEnabled(res.repostsEnabled);
      setStats(res.stats);
      setReposts(res.reposts);
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message || 'Could not load reposts.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadReposts(query.trim());
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query, loadReposts]);

  const handleToggleGlobalReposts = async () => {
    if (toggleBusy) return;
    setToggleBusy(true);
    setNotice(null);
    const next = !repostsEnabled;
    try {
      const res = await apiRequest<{ repostsEnabled: boolean }>('/api/admin/reposts/settings', {
        method: 'PUT',
        useAdminToken: true,
        body: { repostsEnabled: next },
      });
      setRepostsEnabled(res.repostsEnabled);
      setNotice({
        type: 'ok',
        text: res.repostsEnabled
          ? 'Global Repost feature enabled platform-wide.'
          : 'Global Repost feature disabled. Users can still undo existing reposts.',
      });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setToggleBusy(false);
    }
  };

  const handleRemoveRepost = async (entry: RepostAdminEntry) => {
    const key = `del-${entry.reposterId}-${entry.postId}`;
    if (busyKey) return;
    setBusyKey(key);
    setNotice(null);
    try {
      await apiRequest(`/api/admin/reposts/${entry.reposterId}/${entry.postId}`, {
        method: 'DELETE',
        useAdminToken: true,
      });
      setReposts((prev) =>
        prev.filter((r) => !(r.reposterId === entry.reposterId && r.postId === entry.postId))
      );
      setStats((prev) => ({
        ...prev,
        totalReposts: Math.max(0, prev.totalReposts - 1),
      }));
      setNotice({
        type: 'ok',
        text: `Removed @${entry.reposter.username}'s repost attribution. Original post by @${entry.creator.username} was preserved.`,
      });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleRestrictUser = async (entry: RepostAdminEntry) => {
    const key = `res-${entry.reposterId}`;
    if (busyKey) return;
    const nextRestricted = !entry.reposter.repostRestricted;
    setBusyKey(key);
    setNotice(null);
    try {
      await apiRequest(`/api/admin/users/${entry.reposterId}/repost-restriction`, {
        method: 'PATCH',
        useAdminToken: true,
        body: { restricted: nextRestricted },
      });
      setReposts((prev) =>
        prev.map((r) =>
          r.reposterId === entry.reposterId
            ? { ...r, reposter: { ...r.reposter, repostRestricted: nextRestricted } }
            : r
        )
      );
      setStats((prev) => ({
        ...prev,
        restrictedUsers: Math.max(0, prev.restrictedUsers + (nextRestricted ? 1 : -1)),
      }));
      setNotice({
        type: 'ok',
        text: nextRestricted
          ? `Restricted @${entry.reposter.username} from creating new reposts.`
          : `Restored repost permission for @${entry.reposter.username}.`,
      });
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold flex items-center gap-2">
            <Repeat2 className="w-5 h-5 text-emerald-400" />
            Reposts &amp; Attribution
          </h2>
          <p className="text-xs ng-muted mt-0.5">
            Monitor reposts across Nanogram, remove abusive attributions without deleting original posts, and restrict accounts if needed.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadReposts(query.trim())}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-xl text-xs font-semibold ng-surface border ng-border hover:opacity-85 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Notice Banner */}
      {notice && (
        <div
          className="px-4 py-2.5 rounded-xl text-xs font-medium border"
          style={{
            backgroundColor: notice.type === 'ok' ? 'var(--ng-ok-bg)' : 'var(--ng-danger-bg)',
            color: notice.type === 'ok' ? 'var(--ng-ok)' : 'var(--ng-danger)',
            borderColor: notice.type === 'ok' ? 'rgba(34,197,94,0.25)' : 'rgba(244,63,94,0.25)',
          }}
        >
          {notice.text}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="ng-surface border ng-border rounded-2xl p-4">
          <div className="text-xs ng-muted font-medium">Total Reposts</div>
          <div className="font-display text-2xl font-bold mt-1">{stats.totalReposts}</div>
        </div>
        <div className="ng-surface border ng-border rounded-2xl p-4">
          <div className="text-xs ng-muted font-medium">Reposts Today</div>
          <div className="font-display text-2xl font-bold mt-1 text-emerald-400">
            {stats.repostsToday}
          </div>
        </div>
        <div className="ng-surface border ng-border rounded-2xl p-4">
          <div className="text-xs ng-muted font-medium">Restricted Users</div>
          <div className="font-display text-2xl font-bold mt-1 text-amber-400">
            {stats.restrictedUsers}
          </div>
        </div>
      </div>

      {/* Global Platform Repost Toggle */}
      <div className="ng-surface border ng-border rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <span
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              repostsEnabled
                ? 'bg-emerald-500/15 text-emerald-400'
                : 'bg-rose-500/15 text-rose-400'
            }`}
          >
            <ShieldAlert className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="text-sm font-bold flex items-center gap-2">
              Platform-wide Repost Feature
              <span
                className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                  repostsEnabled
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'bg-rose-500/15 text-rose-400'
                }`}
              >
                {repostsEnabled ? 'Enabled' : 'Disabled'}
              </span>
            </div>
            <p className="text-xs ng-muted mt-0.5">
              Turn off to pause all new reposts and repost notes globally during spam incidents. Members can still undo existing reposts.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={toggleBusy}
          onClick={() => void handleToggleGlobalReposts()}
          className={`px-4 h-10 rounded-xl text-xs font-bold transition-colors shrink-0 disabled:opacity-50 ${
            repostsEnabled
              ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30 hover:bg-rose-500/25'
              : 'bg-emerald-500 text-white hover:bg-emerald-400'
          }`}
        >
          {toggleBusy
            ? 'Updating...'
            : repostsEnabled
              ? 'Disable Reposts Globally'
              : 'Enable Reposts Globally'}
        </button>
      </div>

      {/* Search Bar */}
      <div className="relative">
        <Search className="w-4 h-4 ng-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by @reposter, @creator, or attached repost note..."
          className="w-full h-11 pl-10 pr-4 rounded-xl ng-surface border ng-border text-sm outline-none focus:border-[#5b9bff]"
        />
      </div>

      {/* Reposts List */}
      {loading && reposts.length === 0 ? (
        <div className="ng-surface border ng-border rounded-2xl p-8 text-center text-sm ng-muted">
          Loading recent reposts...
        </div>
      ) : reposts.length === 0 ? (
        <div className="ng-surface border ng-border rounded-2xl p-8 text-center space-y-1">
          <Repeat2 className="w-8 h-8 mx-auto ng-muted opacity-50" />
          <p className="text-sm font-semibold">No reposts found</p>
          <p className="text-xs ng-muted">
            {query.trim()
              ? 'Try clearing your search filter.'
              : 'Recent member reposts and notes will appear here for moderation.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {reposts.map((entry) => {
            const delKey = `del-${entry.reposterId}-${entry.postId}`;
            const resKey = `res-${entry.reposterId}`;
            const isRemoving = busyKey === delKey;
            const isRestricting = busyKey === resKey;

            return (
              <div
                key={`${entry.reposterId}-${entry.postId}`}
                className="ng-surface border ng-border rounded-2xl p-4 space-y-3"
              >
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                  {/* Left: Attribution & Preview */}
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    {entry.post.mediaUrl ? (
                      <a
                        href={`/post/${entry.postId}`}
                        target="_blank"
                        rel="noreferrer"
                        className="w-14 h-14 rounded-xl overflow-hidden border ng-border shrink-0 bg-black/20"
                      >
                        <MediaFrame
                          src={entry.post.mediaUrl}
                          kind={entry.post.mediaKind}
                          alt="Reposted media"
                          controls={false}
                        />
                      </a>
                    ) : (
                      <div className="w-14 h-14 rounded-xl border ng-border shrink-0 ng-surface-alt flex items-center justify-center ng-muted">
                        <Repeat2 className="w-5 h-5" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-1.5">
                      {/* Reposter -> Creator */}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-bold">
                          <Avatar
                            src={entry.reposter.avatarUrl}
                            name={entry.reposter.displayName}
                            size="xs"
                          />
                          @{entry.reposter.username}
                          {entry.reposter.hasBadge && <VerifiedBadge size="xs" />}
                        </span>
                        {entry.reposter.repostRestricted && (
                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400">
                            Restricted
                          </span>
                        )}
                        <span className="ng-muted">reposted</span>
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <Avatar
                            src={entry.creator.avatarUrl}
                            name={entry.creator.displayName}
                            size="xs"
                          />
                          @{entry.creator.username}
                          {entry.creator.hasBadge && <VerifiedBadge size="xs" />}
                        </span>
                        <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-blue-500/15 text-[#5b9bff]">
                          {entry.post.postType === 'insight' ? 'Insight' : 'Post'}
                        </span>
                      </div>

                      {/* Original Caption snippet */}
                      {entry.post.caption && (
                        <p className="text-xs ng-muted line-clamp-1">
                          Original: {entry.post.caption}
                        </p>
                      )}

                      {/* Attached Repost Note */}
                      {entry.note ? (
                        <div className="px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs break-words">
                          <span className="font-semibold text-emerald-400 mr-1">Note:</span>
                          <span>&ldquo;{entry.note}&rdquo;</span>
                        </div>
                      ) : (
                        <p className="text-[11px] ng-muted italic">No repost note attached</p>
                      )}

                      {/* Timestamp & View Link */}
                      <div className="flex flex-wrap items-center gap-3 text-[11px] ng-muted pt-0.5">
                        <span>{formatExactTimestamp(entry.createdAt)}</span>
                        <a
                          href={`/post/${entry.postId}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#5b9bff] hover:underline font-medium"
                        >
                          View original #{entry.postId}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  </div>

                  {/* Right: Admin Authority Actions */}
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleToggleRestrictUser(entry)}
                      className={`inline-flex items-center gap-1.5 px-3 h-9 rounded-xl text-xs font-semibold border transition-colors disabled:opacity-50 whitespace-nowrap ${
                        entry.reposter.repostRestricted
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'
                          : 'border-amber-500/30 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20'
                      }`}
                    >
                      {entry.reposter.repostRestricted ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {isRestricting ? 'Restoring...' : 'Restore Reposting'}
                        </>
                      ) : (
                        <>
                          <Ban className="w-3.5 h-3.5" />
                          {isRestricting ? 'Restricting...' : 'Restrict User'}
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleRemoveRepost(entry)}
                      className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl text-xs font-semibold border border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {isRemoving ? 'Removing...' : 'Remove Repost'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
