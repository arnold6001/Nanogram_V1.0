import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, Check, Clapperboard, Flag, Grid3X3, MessageCircle, Settings, ShieldOff, Tag, X } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { MediaFrame } from '../components/MediaFrame';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatCount } from '../lib/format';
import type { PostItem, UserProfile } from '../types';

interface ProfilePageProps {
  username: string;
  onNavigate: (path: string) => void;
  onStartMessage: (userId: number) => void;
}

interface FollowRequest {
  id: number;
  createdAt: number;
  user: { id: number; username: string; displayName: string; avatarUrl: string; hasBadge: boolean };
}

export function ProfilePage({ username, onNavigate, onStartMessage }: ProfilePageProps) {
  const { updateUser } = useAuth();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [insights, setInsights] = useState<PostItem[]>([]);
  const [tagged, setTagged] = useState<PostItem[]>([]);
  const [taggedLoaded, setTaggedLoaded] = useState(false);
  const [taggedLoading, setTaggedLoading] = useState(false);
  const [tab, setTab] = useState<'posts' | 'insights' | 'tagged'>('posts');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [followRequests, setFollowRequests] = useState<FollowRequest[]>([]);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<'spam' | 'harassment' | 'hate_or_abuse' | 'impersonation' | 'other'>('other');
  const [actionBusy, setActionBusy] = useState(false);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{
        profile: UserProfile;
        posts: PostItem[];
        insights: PostItem[];
      }>(`/api/users/${encodeURIComponent(username)}`);
      setProfile(res.profile);
      setPosts(res.posts);
      setInsights(res.insights);
      setTagged([]);
      setTaggedLoaded(false);
      setEditName(res.profile.displayName);
      setEditBio(res.profile.bio);
      if (res.profile.isSelf) {
        const requestRes = await apiRequest<{ requests: FollowRequest[] }>('/api/follow-requests');
        setFollowRequests(requestRes.requests);
      } else {
        setFollowRequests([]);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [username]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    if (tab !== 'tagged' || taggedLoaded || !profile) return;
    let cancelled = false;
    setTaggedLoading(true);
    apiRequest<{ posts: PostItem[] }>(`/api/users/${encodeURIComponent(profile.username)}/tagged`)
      .then((res) => {
        if (!cancelled) {
          setTagged(res.posts);
          setTaggedLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) setTagged([]);
      })
      .finally(() => {
        if (!cancelled) setTaggedLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, taggedLoaded, profile]);

  const handleToggleNantag = async () => {
    if (!profile || profile.isSelf) return;
    try {
      const res = await apiRequest<{
        isNantagged: boolean;
        followStatus: 'none' | 'pending' | 'following';
        nantaggersCount: number;
      }>(
        `/api/nantag/${profile.id}`,
        { method: 'POST' }
      );
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              isNantagged: res.isNantagged,
              followStatus: res.followStatus,
              nantaggersCount: res.nantaggersCount,
            }
          : prev
      );
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const decideFollowRequest = async (request: FollowRequest, action: 'accept' | 'reject') => {
    setActionBusy(true);
    setError('');
    try {
      await apiRequest(`/api/follow-requests/${request.id}`, {
        method: 'PATCH',
        body: { action },
      });
      setFollowRequests((prev) => prev.filter((item) => item.id !== request.id));
      if (action === 'accept') {
        setProfile((prev) => prev ? { ...prev, nantaggersCount: prev.nantaggersCount + 1 } : prev);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setActionBusy(false);
    }
  };

  const blockProfile = async () => {
    if (!profile || !window.confirm(`Block @${profile.username}? Their content and messages will be hidden.`)) return;
    setActionBusy(true);
    try {
      await apiRequest(`/api/users/${profile.id}/block`, { method: 'POST' });
      onNavigate('/search');
    } catch (err) {
      setError((err as Error).message);
      setActionBusy(false);
    }
  };

  const submitProfileReport = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setActionBusy(true);
    setError('');
    try {
      await apiRequest(`/api/users/${profile.id}/report`, {
        method: 'POST',
        body: { reason: reportReason },
      });
      setReportOpen(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleAvatarUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !profile) return;
    const formData = new FormData();
    formData.append('file', file);
    try {
      const res = await apiRequest<{ avatarUrl: string }>('/api/profile/avatar', {
        method: 'POST',
        body: formData,
      });
      setProfile({ ...profile, avatarUrl: res.avatarUrl });
      updateUser({ avatarUrl: res.avatarUrl });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ displayName: string; bio: string }>('/api/profile', {
        method: 'PATCH',
        body: { displayName: editName.trim(), bio: editBio.trim() },
      });
      setProfile({ ...profile, displayName: res.displayName, bio: res.bio });
      updateUser({ displayName: res.displayName, bio: res.bio });
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto p-10 text-center text-sm ng-muted">Loading profile...</div>
    );
  }

  if (!profile) {
    return (
      <div className="max-w-md mx-auto p-10 text-center space-y-3">
        <p className="text-sm ng-muted">{error || 'Profile not found.'}</p>
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="px-4 py-2 rounded-xl text-sm font-semibold ng-btn-primary"
        >
          Back home
        </button>
      </div>
    );
  }

  const activeItems = tab === 'posts' ? posts : tab === 'insights' ? insights : tagged;

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 lg:py-10 space-y-8">
      {/* Instagram-style Profile Header */}
      <section className="flex flex-col sm:flex-row gap-6 sm:gap-10 items-start sm:items-center px-2">
        <div className="relative shrink-0">
          <Avatar src={profile.avatarUrl} name={profile.displayName} size="xl" ring />
          {profile.isSelf && (
            <label
              title="Upload profile picture"
              className="absolute bottom-0 right-0 w-9 h-9 rounded-full ng-btn-primary border-2 flex items-center justify-center cursor-pointer"
              style={{ borderColor: 'var(--ng-bg)' }}
            >
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={handleAvatarUpload}
                className="sr-only"
              />
              <Camera className="w-4 h-4" />
            </label>
          )}
        </div>

        <div className="flex-1 min-w-0 space-y-4 w-full">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-2xl font-bold tracking-tight inline-flex items-center gap-1.5 min-w-0">
              <span className="truncate">{profile.username}</span>
              {profile.hasBadge && <VerifiedBadge size="md" />}
            </h1>

            <div className="flex items-center gap-2">
              {profile.isSelf ? (
                <>
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold ng-surface-alt border ng-border min-h-[34px]"
                  >
                    Edit profile
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('/settings')}
                    aria-label="Open Settings"
                    className="min-w-[34px] min-h-[34px] rounded-lg ng-surface-alt border ng-border flex items-center justify-center"
                  >
                    <Settings className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleToggleNantag}
                    disabled={actionBusy}
                    className={`px-5 py-1.5 rounded-lg text-xs font-semibold min-h-[34px] ${
                      profile.isNantagged || profile.followStatus === 'pending'
                        ? 'ng-surface-alt border ng-border'
                        : 'ng-btn-primary'
                    }`}
                  >
                    {profile.followStatus === 'pending'
                      ? 'Requested'
                      : profile.isNantagged
                        ? 'Nantagged'
                        : profile.isPrivate
                          ? 'Request to Nantag'
                          : 'Nantag'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onStartMessage(profile.id)}
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold ng-surface-alt border ng-border flex items-center gap-1.5 min-h-[34px]"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    Message
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={blockProfile}
                    aria-label={`Block ${profile.username}`}
                    title="Block account"
                    className="min-w-[34px] min-h-[34px] rounded-lg ng-surface-alt border ng-border flex items-center justify-center"
                  >
                    <ShieldOff className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportOpen(true)}
                    aria-label={`Report ${profile.username}`}
                    title="Report account"
                    className="min-w-[34px] min-h-[34px] rounded-lg ng-surface-alt border ng-border flex items-center justify-center"
                  >
                    <Flag className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-7 gap-y-1.5 text-sm">
            <div>
              <span className="font-mono-num font-bold mr-1.5">{formatCount(profile.postsCount + profile.insightsCount)}</span>
              <span className="ng-muted">posts</span>
            </div>
            <div>
              <span className="font-mono-num font-bold mr-1.5">{formatCount(profile.nantaggersCount)}</span>
              <span className="ng-muted">nantaggers</span>
            </div>
            <div>
              <span className="font-mono-num font-bold mr-1.5">{formatCount(profile.nantagCount)}</span>
              <span className="ng-muted">nantag</span>
            </div>
          </div>

          <div className="space-y-0.5">
            <div className="text-sm font-semibold">{profile.displayName}</div>
            {profile.bio && <p className="text-sm leading-relaxed max-w-xl ng-muted">{profile.bio}</p>}
          </div>
        </div>
      </section>

      {profile.isSelf && followRequests.length > 0 && (
        <section className="ng-surface border rounded-2xl p-4 space-y-3">
          <h2 className="font-display font-bold">Follow requests ({followRequests.length})</h2>
          {followRequests.map((request) => (
            <div key={request.id} className="flex items-center justify-between gap-3">
              <button type="button" onClick={() => onNavigate(`/profile/${request.user.username}`)} className="flex items-center gap-2 min-w-0 text-left">
                <Avatar src={request.user.avatarUrl} name={request.user.displayName} size="xs" />
                <span className="text-sm font-semibold truncate">@{request.user.username}</span>
              </button>
              <div className="flex gap-2">
                <button type="button" disabled={actionBusy} onClick={() => decideFollowRequest(request, 'accept')} className="p-2 rounded-lg text-white disabled:opacity-50" style={{ backgroundColor: 'var(--ng-brand-blue)' }} aria-label="Accept follow request">
                  <Check className="w-4 h-4" />
                </button>
                <button type="button" disabled={actionBusy} onClick={() => decideFollowRequest(request, 'reject')} className="p-2 rounded-lg border ng-border disabled:opacity-50" aria-label="Decline follow request">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {profile.isPrivate && !profile.canViewPosts && (
        <div className="ng-surface border rounded-2xl p-8 text-center space-y-2">
          <h2 className="font-display font-bold">This account is private</h2>
          <p className="text-sm ng-muted">Send a follow request to see this member's posts.</p>
        </div>
      )}

      {/* Tabs + Clean 3-column Instagram Grid */}
      <div className="space-y-4">
        <div className="flex items-center justify-center gap-12 border-t ng-border">
          <button
            type="button"
            onClick={() => setTab('posts')}
            className={`flex items-center gap-2 pt-3 text-xs font-semibold tracking-wide border-t-2 -mt-px transition-colors ${
              tab === 'posts' ? 'border-current' : 'border-transparent ng-muted'
            }`}
          >
            <Grid3X3 className="w-3.5 h-3.5" />
            Posts
          </button>
          <button
            type="button"
            onClick={() => setTab('insights')}
            className={`flex items-center gap-2 pt-3 text-xs font-semibold tracking-wide border-t-2 -mt-px transition-colors ${
              tab === 'insights' ? 'border-current' : 'border-transparent ng-muted'
            }`}
          >
            <Clapperboard className="w-3.5 h-3.5" />
            Insights
          </button>
          <button
            type="button"
            onClick={() => setTab('tagged')}
            className={`flex items-center gap-2 pt-3 text-xs font-semibold tracking-wide border-t-2 -mt-px transition-colors ${
              tab === 'tagged' ? 'border-current' : 'border-transparent ng-muted'
            }`}
          >
            <Tag className="w-3.5 h-3.5" />
            Tagged
          </button>
        </div>

        {tab === 'tagged' && taggedLoading ? (
          <div className="py-16 text-center text-sm ng-muted">Loading tagged posts...</div>
        ) : activeItems.length === 0 ? (
          <div className="py-16 text-center text-sm ng-muted">
            {tab === 'posts'
              ? 'No posts shared yet.'
              : tab === 'insights'
                ? 'No Insights shared yet.'
                : `No posts tagging @${profile.username} yet.`}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1 sm:gap-2">
            {activeItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(`/post/${item.id}`)}
                className={`group relative overflow-hidden bg-black/5 ${
                  tab === 'insights' ? 'aspect-[9/14]' : 'aspect-square'
                }`}
              >
                <MediaFrame
                  src={item.mediaUrl}
                  kind={item.mediaKind}
                  alt={item.caption || profile.displayName}
                  controls={false}
                />
                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/45 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100 text-white text-xs font-semibold font-mono-num">
                  {formatCount(item.likesCount)} · {formatCount(item.commentsCount)}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Edit Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setEditing(false)}
        >
          <div
            className="w-full max-w-md ng-surface border rounded-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Edit Profile</h2>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center ng-muted"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted">Display Name</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted">Bio</label>
                <textarea
                  rows={3}
                  maxLength={220}
                  value={editBio}
                  onChange={(e) => setEditBio(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none resize-none"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="px-4 py-2 rounded-xl text-sm font-semibold border ng-border"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl text-sm font-semibold ng-btn-primary"
                >
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {reportOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setReportOpen(false)}>
          <form onSubmit={submitProfileReport} className="w-full max-w-sm ng-surface border rounded-2xl p-5 space-y-4" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Report @{profile.username}</h2>
              <button type="button" onClick={() => setReportOpen(false)} aria-label="Close report dialog"><X className="w-4 h-4" /></button>
            </div>
            <select value={reportReason} onChange={(event) => setReportReason(event.target.value as typeof reportReason)} className="w-full p-2.5 rounded-xl border ng-border ng-surface-alt text-sm">
              <option value="spam">Spam</option>
              <option value="harassment">Harassment</option>
              <option value="hate_or_abuse">Hate or abuse</option>
              <option value="impersonation">Impersonation</option>
              <option value="other">Other</option>
            </select>
            <button type="submit" disabled={actionBusy} className="w-full py-2.5 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-50">
              {actionBusy ? 'Submitting...' : 'Submit report'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
