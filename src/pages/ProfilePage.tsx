import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, Clapperboard, Grid3X3, MessageCircle, Settings, X } from 'lucide-react';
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

export function ProfilePage({ username, onNavigate, onStartMessage }: ProfilePageProps) {
  const { updateUser } = useAuth();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [insights, setInsights] = useState<PostItem[]>([]);
  const [tab, setTab] = useState<'posts' | 'insights'>('posts');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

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
      setEditName(res.profile.displayName);
      setEditBio(res.profile.bio);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [username]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const handleToggleNantag = async () => {
    if (!profile || profile.isSelf) return;
    try {
      const res = await apiRequest<{ isNantagged: boolean; nantaggersCount: number }>(
        `/api/nantag/${profile.id}`,
        { method: 'POST' }
      );
      setProfile((prev) =>
        prev
          ? { ...prev, isNantagged: res.isNantagged, nantaggersCount: res.nantaggersCount }
          : prev
      );
    } catch {
      // ignore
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

  const activeItems = tab === 'posts' ? posts : insights;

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
                    className={`px-5 py-1.5 rounded-lg text-xs font-semibold min-h-[34px] ${
                      profile.isNantagged ? 'ng-surface-alt border ng-border' : 'ng-btn-primary'
                    }`}
                  >
                    {profile.isNantagged ? 'Nantagged' : 'Nantag'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onStartMessage(profile.id)}
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold ng-surface-alt border ng-border flex items-center gap-1.5 min-h-[34px]"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    Message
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
        </div>

        {activeItems.length === 0 ? (
          <div className="py-16 text-center text-sm ng-muted">
            No {tab === 'posts' ? 'posts' : 'Insights'} shared yet.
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
    </div>
  );
}
