import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  BarChart3,
  Clock,
  ExternalLink,
  Megaphone,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatExactTimestamp } from '../lib/format';
import type { AdItem } from '../types';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';

interface SearchUserRow {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  hasBadge: boolean;
  postsCount: number;
  insightsCount: number;
  chroniclesCount: number;
}

interface UserContentItem {
  sourceType: 'post' | 'insight' | 'chronicle';
  id: number;
  caption: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  createdAt: number;
}

const CTA_PRESETS = ['Order Now', 'Visit Site', 'Shop Now', 'Learn More', 'Message Us'];

const ALGORITHM_OPTIONS = [
  {
    id: 'balanced' as const,
    label: 'Balanced',
    desc: 'Even rotation with gentle CTR & freshness boost.',
  },
  {
    id: 'engagement' as const,
    label: 'Smart Engagement',
    desc: 'Prioritizes higher-CTR ads and best audience fit.',
  },
  {
    id: 'reach' as const,
    label: 'Broad Reach',
    desc: 'Pushes newer ads with fewer impressions first.',
  },
  {
    id: 'boost' as const,
    label: 'High Frequency',
    desc: 'Heavy priority weight for urgent promos & launches.',
  },
];

const AUDIENCE_OPTIONS = [
  { id: 'all' as const, label: 'All Users' },
  { id: 'high_engagement' as const, label: 'High Engagement' },
  { id: 'new_users' as const, label: 'New Users (30d)' },
  { id: 'creators' as const, label: 'Creators (3+ posts)' },
];

export function AdminAdsTab() {
  const [ads, setAds] = useState<AdItem[]>([]);
  const [loadingAds, setLoadingAds] = useState(true);
  const [userQuery, setUserQuery] = useState('');
  const [userResults, setUserResults] = useState<SearchUserRow[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [selectedUser, setSelectedUser] = useState<SearchUserRow | null>(null);
  const [userContent, setUserContent] = useState<UserContentItem[]>([]);
  const [loadingContent, setLoadingContent] = useState(false);
  const [contentTab, setContentTab] = useState<'all' | 'post' | 'insight' | 'chronicle'>('all');

  // Advertise modal state
  const [promoteTarget, setPromoteTarget] = useState<UserContentItem | null>(null);
  const [placement, setPlacement] = useState<'post' | 'insight' | 'chronicle'>('post');
  const [targetUrl, setTargetUrl] = useState('');
  const [ctaLabel, setCtaLabel] = useState('Order Now');
  const [algorithm, setAlgorithm] = useState<'balanced' | 'engagement' | 'reach' | 'boost'>('balanced');
  const [frequencyEvery, setFrequencyEvery] = useState(5);
  const [targetAudience, setTargetAudience] = useState<'all' | 'high_engagement' | 'new_users' | 'creators'>('all');
  const [priority, setPriority] = useState(7);
  const [durationDays, setDurationDays] = useState(14);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const loadAds = useCallback(async () => {
    setLoadingAds(true);
    try {
      const res = await apiRequest<{ ads: AdItem[] }>('/api/ads/admin/list', {
        useAdminToken: true,
      });
      setAds(res.ads);
    } catch {
      // ignore
    } finally {
      setLoadingAds(false);
    }
  }, []);

  const searchUsers = useCallback(async (q: string) => {
    setSearchingUsers(true);
    try {
      const res = await apiRequest<{ users: SearchUserRow[] }>(
        `/api/ads/admin/search-users?q=${encodeURIComponent(q.trim())}`,
        { useAdminToken: true }
      );
      setUserResults(res.users);
    } catch {
      setUserResults([]);
    } finally {
      setSearchingUsers(false);
    }
  }, []);

  useEffect(() => {
    void loadAds();
    void searchUsers('');
  }, [loadAds, searchUsers]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void searchUsers(userQuery);
    }, 220);
    return () => window.clearTimeout(t);
  }, [userQuery, searchUsers]);

  const handleSelectUser = async (u: SearchUserRow) => {
    setSelectedUser(u);
    setContentTab('all');
    setLoadingContent(true);
    try {
      const res = await apiRequest<{
        posts: UserContentItem[];
        chronicles: UserContentItem[];
      }>(`/api/ads/admin/user-content/${u.id}`, { useAdminToken: true });
      setUserContent([...res.posts, ...res.chronicles].sort((a, b) => b.createdAt - a.createdAt));
    } catch {
      setUserContent([]);
    } finally {
      setLoadingContent(false);
    }
  };

  const openPromoteModal = (item: UserContentItem) => {
    setPromoteTarget(item);
    setPlacement(item.sourceType);
    setTargetUrl('');
    setCtaLabel('Order Now');
    setAlgorithm('balanced');
    setFrequencyEvery(5);
    setTargetAudience('all');
    setPriority(7);
    setDurationDays(14);
    setNotice(null);
  };

  const handleCreateAd = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedUser || !promoteTarget) return;
    setSaving(true);
    setNotice(null);
    try {
      await apiRequest('/api/ads/admin', {
        method: 'POST',
        useAdminToken: true,
        body: {
          advertiserUserId: selectedUser.id,
          sourceType: promoteTarget.sourceType,
          sourceId: promoteTarget.id,
          placement,
          targetUrl: targetUrl.trim(),
          ctaLabel: ctaLabel.trim() || 'Visit Site',
          algorithm,
          frequencyEvery,
          targetAudience,
          priority,
          durationDays,
        },
      });
      setPromoteTarget(null);
      setNotice({
        type: 'ok',
        text: `Launched @${selectedUser.username}'s ad into ${placement}s using the ${algorithm} algorithm.`,
      });
      await loadAds();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not create ad campaign.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAd = async (ad: AdItem) => {
    try {
      await apiRequest(`/api/ads/admin/${ad.id}`, {
        method: 'PATCH',
        useAdminToken: true,
        body: { isActive: !ad.isActive },
      });
      await loadAds();
    } catch {
      // ignore
    }
  };

  const handleDeleteAd = async (adId: number) => {
    try {
      await apiRequest(`/api/ads/admin/${adId}`, {
        method: 'DELETE',
        useAdminToken: true,
      });
      await loadAds();
    } catch {
      // ignore
    }
  };

  const filteredContent = userContent.filter((i) => contentTab === 'all' || i.sourceType === contentTab);
  const totalImpressions = ads.reduce((sum, a) => sum + a.impressionsCount, 0);
  const totalClicks = ads.reduce((sum, a) => sum + a.clicksCount, 0);
  const avgCtr = totalImpressions > 0 ? Math.round((totalClicks / totalImpressions) * 1000) / 10 : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <Megaphone className="w-6 h-6 text-amber-400" />
            <span>Ads Manager</span>
          </h1>
          <p className="text-sm ng-muted">
            Search any user, pick a post, insight, or chronicle, attach a link + CTA button, and choose the delivery algorithm.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAds()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border ng-border text-xs font-semibold hover:opacity-85"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="ng-surface border ng-border rounded-2xl p-4">
          <div className="text-xs ng-muted">Active Ads</div>
          <div className="text-2xl font-bold font-mono-num mt-1">
            {ads.filter((a) => a.isActive).length}
          </div>
        </div>
        <div className="ng-surface border ng-border rounded-2xl p-4">
          <div className="text-xs ng-muted">Impressions</div>
          <div className="text-2xl font-bold font-mono-num mt-1">{totalImpressions}</div>
        </div>
        <div className="ng-surface border ng-border rounded-2xl p-4">
          <div className="text-xs ng-muted">Clicks</div>
          <div className="text-2xl font-bold font-mono-num mt-1">{totalClicks}</div>
        </div>
        <div className="ng-surface border ng-border rounded-2xl p-4">
          <div className="text-xs ng-muted">Avg CTR</div>
          <div className="text-2xl font-bold font-mono-num mt-1 text-emerald-400">{avgCtr}%</div>
        </div>
      </div>

      {notice && (
        <div
          className="px-4 py-3 rounded-xl border text-sm font-medium"
          style={{
            backgroundColor: notice.type === 'ok' ? 'var(--ng-ok-bg)' : 'var(--ng-danger-bg)',
            color: notice.type === 'ok' ? 'var(--ng-ok)' : 'var(--ng-danger)',
            borderColor: notice.type === 'ok' ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)',
          }}
        >
          {notice.text}
        </div>
      )}

      {/* Step 1: Search User & Browse Their Content */}
      <div className="ng-surface border ng-border rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold">1. Find a user &amp; advertise their content</h2>
          {selectedUser && (
            <button
              type="button"
              onClick={() => {
                setSelectedUser(null);
                setUserContent([]);
              }}
              className="text-xs font-semibold hover:underline"
              style={{ color: 'var(--ng-brand-blue)' }}
            >
              Change user
            </button>
          )}
        </div>

        {!selectedUser ? (
          <>
            <div className="flex items-center gap-2.5 px-3.5 h-10 rounded-xl ng-surface-alt border ng-border">
              <Search className="w-4 h-4 ng-muted shrink-0" />
              <input
                type="search"
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                placeholder="Search username or display name..."
                className="flex-1 bg-transparent text-sm outline-none"
              />
            </div>

            {searchingUsers ? (
              <p className="text-xs ng-muted py-4 text-center">Searching users…</p>
            ) : userResults.length === 0 ? (
              <p className="text-xs ng-muted py-4 text-center">No matching users found.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[300px] overflow-y-auto">
                {userResults.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => void handleSelectUser(u)}
                    className="p-3 rounded-xl border ng-border ng-surface-alt hover:border-[#0095f6] transition-colors flex items-center gap-3 text-left"
                  >
                    <Avatar src={u.avatarUrl} name={u.displayName} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 text-sm font-semibold">
                        <span className="truncate">{u.displayName}</span>
                        {u.hasBadge && <VerifiedBadge size="xs" />}
                      </div>
                      <div className="text-[11px] ng-muted truncate">
                        @{u.username} · {u.postsCount} posts · {u.insightsCount} insights · {u.chroniclesCount} chronicles
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl ng-surface-alt border ng-border">
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar src={selectedUser.avatarUrl} name={selectedUser.displayName} size="md" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-sm font-bold">
                    <span className="truncate">{selectedUser.displayName}</span>
                    {selectedUser.hasBadge && <VerifiedBadge size="xs" />}
                  </div>
                  <div className="text-xs ng-muted">@{selectedUser.username}</div>
                </div>
              </div>

              <div className="flex items-center gap-1">
                {(['all', 'post', 'insight', 'chronicle'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setContentTab(t)}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize"
                    style={{
                      backgroundColor: contentTab === t ? 'var(--ng-brand-blue)' : 'transparent',
                      color: contentTab === t ? '#ffffff' : 'var(--ng-muted)',
                    }}
                  >
                    {t === 'all' ? 'All' : `${t}s`}
                  </button>
                ))}
              </div>
            </div>

            {loadingContent ? (
              <p className="text-xs ng-muted py-6 text-center">Loading content…</p>
            ) : filteredContent.length === 0 ? (
              <p className="text-xs ng-muted py-6 text-center">
                No {contentTab === 'all' ? 'posts, insights, or chronicles' : `${contentTab}s`} found for this user.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredContent.map((item) => (
                  <div
                    key={`${item.sourceType}-${item.id}`}
                    className="rounded-xl border ng-border ng-surface-alt overflow-hidden flex flex-col"
                  >
                    <div className="relative aspect-[4/3] bg-black">
                      {item.mediaKind === 'video' ? (
                        <video src={item.mediaUrl} muted playsInline className="w-full h-full object-cover" />
                      ) : (
                        <img src={item.mediaUrl} alt={item.caption || 'Media'} className="w-full h-full object-cover" />
                      )}
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/70 text-white text-[10px] font-bold uppercase">
                        {item.sourceType}
                      </span>
                    </div>
                    <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                      <p className="text-xs line-clamp-2 min-h-[2rem]">
                        {item.caption || <span className="ng-muted italic">No caption</span>}
                      </p>
                      <button
                        type="button"
                        onClick={() => openPromoteModal(item)}
                        className="w-full py-2 rounded-lg text-xs font-bold ng-btn-primary inline-flex items-center justify-center gap-1.5"
                      >
                        <Megaphone className="w-3.5 h-3.5" />
                        <span>Advertise</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Step 2: Active & Paused Campaigns */}
      <div className="ng-surface border ng-border rounded-2xl p-5 space-y-4">
        <h2 className="font-display text-base font-bold">2. Active &amp; Scheduled Campaigns</h2>

        {loadingAds ? (
          <p className="text-xs ng-muted py-6 text-center">Loading campaigns…</p>
        ) : ads.length === 0 ? (
          <p className="text-xs ng-muted py-6 text-center">
            No ads running yet. Search a user above and click <strong>Advertise</strong> on any post, insight, or chronicle.
          </p>
        ) : (
          <div className="space-y-3">
            {ads.map((ad) => (
              <div
                key={ad.id}
                className="rounded-xl border ng-border ng-surface-alt p-3.5 flex flex-col sm:flex-row gap-3.5 items-start"
              >
                <div className="w-full sm:w-24 h-24 rounded-lg overflow-hidden bg-black shrink-0">
                  {ad.mediaKind === 'video' ? (
                    <video src={ad.mediaUrl} muted playsInline className="w-full h-full object-cover" />
                  ) : (
                    <img src={ad.mediaUrl} alt="Ad preview" className="w-full h-full object-cover" />
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold">@{ad.advertiser.username}</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-500/15 text-amber-400">
                      {ad.placement}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-sky-500/15 text-sky-400">
                      {ad.algorithm}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        ad.isActive ? 'bg-emerald-500/15 text-emerald-400' : 'bg-white/10 ng-muted'
                      }`}
                    >
                      {ad.isActive ? 'Active' : 'Paused'}
                    </span>
                  </div>

                  <p className="text-xs ng-muted line-clamp-1">{ad.caption || 'No caption'}</p>

                  <div className="flex flex-wrap items-center gap-3 text-[11px] ng-muted">
                    <span className="inline-flex items-center gap-1">
                      <Sparkles className="w-3 h-3" />
                      CTA: <strong className="text-current">{ad.ctaLabel}</strong>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      Every {ad.frequencyEvery} items
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <BarChart3 className="w-3 h-3" />
                      {ad.impressionsCount} imp · {ad.clicksCount} clicks · <strong className="text-emerald-400">{ad.ctr}% CTR</strong>
                    </span>
                    {ad.targetUrl && (
                      <a
                        href={ad.targetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-sky-400 hover:underline truncate max-w-[200px]"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{ad.targetUrl}</span>
                      </a>
                    )}
                  </div>
                  <div className="text-[10px] ng-muted">
                    Audience: {ad.targetAudience.replace('_', ' ')} · Priority {ad.priority}/10 · Created {formatExactTimestamp(ad.createdAt)}
                    {ad.endsAt ? ` · Ends ${formatExactTimestamp(ad.endsAt)}` : ' · Ongoing'}
                  </div>
                </div>

                <div className="flex sm:flex-col gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleToggleAd(ad)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border ng-border text-xs font-semibold hover:opacity-85"
                  >
                    {ad.isActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {ad.isActive ? 'Pause' : 'Resume'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteAd(ad.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border ng-border text-xs font-semibold hover:opacity-85"
                    style={{ color: 'var(--ng-danger)' }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Advertise Modal */}
      {promoteTarget && selectedUser && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPromoteTarget(null)}
        >
          <form
            onSubmit={(e) => void handleCreateAd(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg ng-surface border ng-border rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-bold">Create Ad Campaign</h3>
                <p className="text-xs ng-muted">Promoting @{selectedUser.username}&apos;s {promoteTarget.sourceType}</p>
              </div>
              <button
                type="button"
                onClick={() => setPromoteTarget(null)}
                aria-label="Close ad builder"
                className="p-1.5 rounded-full ng-muted hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Placement */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold ng-muted block">Display placement</label>
              <div className="grid grid-cols-3 gap-2">
                {(['post', 'insight', 'chronicle'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPlacement(p)}
                    className="py-2 rounded-xl border text-xs font-bold capitalize transition-colors"
                    style={{
                      backgroundColor: placement === p ? 'var(--ng-brand-blue)' : 'var(--ng-surface-alt)',
                      borderColor: placement === p ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                      color: placement === p ? '#ffffff' : 'var(--ng-text)',
                    }}
                  >
                    {p}s
                  </button>
                ))}
              </div>
            </div>

            {/* Action Button (CTA) */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold ng-muted block">Action button</label>
              <div className="flex flex-wrap gap-1.5">
                {CTA_PRESETS.map((cta) => (
                  <button
                    key={cta}
                    type="button"
                    onClick={() => setCtaLabel(cta)}
                    className="px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors"
                    style={{
                      backgroundColor: ctaLabel === cta ? 'var(--ng-brand-blue)' : 'var(--ng-surface-alt)',
                      borderColor: ctaLabel === cta ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                      color: ctaLabel === cta ? '#ffffff' : 'var(--ng-text)',
                    }}
                  >
                    {cta}
                  </button>
                ))}
              </div>
            </div>

            {/* Target URL */}
            <div className="space-y-1">
              <label className="text-xs font-semibold ng-muted block">Destination link (optional)</label>
              <input
                type="text"
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                placeholder="https://example.com/product"
                className="w-full h-10 px-3 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
              />
            </div>

            {/* Ads Algorithm */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold ng-muted block">Ads algorithm</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ALGORITHM_OPTIONS.map((alg) => (
                  <button
                    key={alg.id}
                    type="button"
                    onClick={() => setAlgorithm(alg.id)}
                    className="p-2.5 rounded-xl border text-left transition-colors"
                    style={{
                      borderColor: algorithm === alg.id ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                      backgroundColor: algorithm === alg.id ? 'rgba(0,149,246,0.12)' : 'var(--ng-surface-alt)',
                    }}
                  >
                    <div className="text-xs font-bold">{alg.label}</div>
                    <div className="text-[11px] ng-muted mt-0.5 leading-snug">{alg.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Audience & Frequency & Priority & Duration */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted block">Target audience</label>
                <select
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value as typeof targetAudience)}
                  className="w-full h-10 px-2.5 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
                >
                  {AUDIENCE_OPTIONS.map((aud) => (
                    <option key={aud.id} value={aud.id}>{aud.label}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted block">Show every N items</label>
                <select
                  value={frequencyEvery}
                  onChange={(e) => setFrequencyEvery(Number(e.target.value))}
                  className="w-full h-10 px-2.5 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
                >
                  {[2, 3, 4, 5, 7, 10].map((n) => (
                    <option key={n} value={n}>Every {n} items</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted block">Priority ({priority}/10)</label>
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={priority}
                  onChange={(e) => setPriority(Number(e.target.value))}
                  className="w-full mt-2"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted block">Duration</label>
                <select
                  value={durationDays}
                  onChange={(e) => setDurationDays(Number(e.target.value))}
                  className="w-full h-10 px-2.5 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
                >
                  <option value={7}>7 days</option>
                  <option value={14}>14 days</option>
                  <option value={30}>30 days</option>
                  <option value={0}>Ongoing</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPromoteTarget(null)}
                className="flex-1 py-2.5 rounded-xl border ng-border text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 rounded-xl ng-btn-primary text-sm font-bold disabled:opacity-50"
              >
                {saving ? 'Launching…' : 'Launch Ad'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
