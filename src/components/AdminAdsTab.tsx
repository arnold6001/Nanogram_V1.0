import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BarChart3,
  Clock,
  ExternalLink,
  ImagePlus,
  Megaphone,
  Pause,
  Pin,
  Play,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatExactTimestamp } from '../lib/format';
import type { AdItem, AdSettings } from '../types';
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

const CTA_PRESETS = ['Visit Site', 'Message on WhatsApp', 'Learn More', 'Order Now', 'Shop Now', 'Message Us'];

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
  const [pinTop, setPinTop] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  // Global AdSense & Feed Ads Settings
  const [adSettings, setAdSettings] = useState<AdSettings>({
    feedAdsEnabled: true,
    feedFrequency: 6,
    hideForVerified: true,
    adsensePublisherId: '',
    adsenseSlotId: '',
    customBannerUrl: '',
    customBannerTargetUrl: '',
    customBannerTitle: '',
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const bannerFileRef = useRef<HTMLInputElement | null>(null);

  // Standalone Sponsored Pinned Post creator
  const [customOpen, setCustomOpen] = useState(false);
  const [customCaption, setCustomCaption] = useState('');
  const [customMediaUrl, setCustomMediaUrl] = useState('');
  const [customMediaKind, setCustomMediaKind] = useState<'image' | 'video'>('image');
  const [customTargetUrl, setCustomTargetUrl] = useState('');
  const [customCta, setCustomCta] = useState('Visit Site');
  const [customDurationDays, setCustomDurationDays] = useState(14);
  const [customPinTop, setCustomPinTop] = useState(true);
  const [uploadingCustomMedia, setUploadingCustomMedia] = useState(false);
  const customFileRef = useRef<HTMLInputElement | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const res = await apiRequest<{ settings: AdSettings }>('/api/ads/admin/settings', {
        useAdminToken: true,
      });
      if (res.settings) setAdSettings(res.settings);
    } catch {
      // ignore
    }
  }, []);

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
    void loadSettings();
    void searchUsers('');
  }, [loadAds, loadSettings, searchUsers]);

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
    setPinTop(false);
    setNotice(null);
  };

  const uploadAdminMedia = async (file: File): Promise<{ url: string; kind: 'image' | 'video' }> => {
    const fd = new FormData();
    fd.append('media', file);
    const res = await apiRequest<{ url: string; kind: 'image' | 'video' }>('/api/messages/upload', {
      method: 'POST',
      body: fd,
    });
    return res;
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ settings: AdSettings }>('/api/ads/admin/settings', {
        method: 'PUT',
        useAdminToken: true,
        body: adSettings,
      });
      setAdSettings(res.settings);
      setNotice({ type: 'ok', text: 'AdSense & feed monetization settings saved.' });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not save ad settings.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleBannerUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingBanner(true);
    setNotice(null);
    try {
      const up = await uploadAdminMedia(file);
      setAdSettings((prev) => ({ ...prev, customBannerUrl: up.url }));
      setNotice({ type: 'ok', text: 'Banner image uploaded. Click Save Settings to apply.' });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Upload failed.' });
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleCustomMediaUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingCustomMedia(true);
    setNotice(null);
    try {
      const up = await uploadAdminMedia(file);
      setCustomMediaUrl(up.url);
      setCustomMediaKind(up.kind === 'video' ? 'video' : 'image');
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Upload failed.' });
    } finally {
      setUploadingCustomMedia(false);
    }
  };

  const handleCreateCustomAd = async (e: FormEvent) => {
    e.preventDefault();
    if (!customCaption.trim() || !customMediaUrl.trim()) {
      setNotice({ type: 'error', text: 'Add a headline/caption and upload an image or enter a media URL.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      await apiRequest('/api/ads/admin/custom', {
        method: 'POST',
        useAdminToken: true,
        body: {
          caption: customCaption.trim(),
          mediaUrl: customMediaUrl.trim(),
          mediaKind: customMediaKind,
          targetUrl: customTargetUrl.trim(),
          ctaLabel: customCta.trim() || 'Visit Site',
          placement: 'post',
          durationDays: customDurationDays,
          isPinnedTop: customPinTop,
        },
      });
      setCustomOpen(false);
      setCustomCaption('');
      setCustomMediaUrl('');
      setCustomTargetUrl('');
      setNotice({ type: 'ok', text: `Sponsored ${customPinTop ? 'pinned ' : ''}post launched!` });
      await loadAds();
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Could not create sponsored post.' });
    } finally {
      setSaving(false);
    }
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
          isPinnedTop: pinTop,
        },
      });
      setPromoteTarget(null);
      setNotice({
        type: 'ok',
        text: `Launched @${selectedUser.username}'s ad into ${placement}s${pinTop ? ' (pinned to top)' : ''}.`,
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

  const handleTogglePinTop = async (ad: AdItem) => {
    try {
      await apiRequest(`/api/ads/admin/${ad.id}`, {
        method: 'PATCH',
        useAdminToken: true,
        body: { isPinnedTop: !ad.isPinnedTop },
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

      {/* Global AdSense & Feed Ads Settings */}
      <form onSubmit={(e) => void handleSaveSettings(e)} className="ng-surface border ng-border rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold">Feed Ads &amp; Google AdSense Settings</h2>
            <p className="text-xs ng-muted">
              Control global feed ad delivery, frequency, Verified Badge ad-free perks, and AdSense or custom banners.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCustomOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl ng-btn-primary text-xs font-bold"
          >
            <Pin className="w-3.5 h-3.5" />
            <span>New Sponsored Pinned Post</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="flex items-center justify-between gap-2 p-3 rounded-xl border ng-border ng-surface-alt">
            <div>
              <div className="text-xs font-semibold">Feed Ads</div>
              <div className="text-[11px] ng-muted">{adSettings.feedAdsEnabled ? 'ON' : 'OFF'}</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={adSettings.feedAdsEnabled}
              onClick={() => setAdSettings((p) => ({ ...p, feedAdsEnabled: !p.feedAdsEnabled }))}
              className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${
                adSettings.feedAdsEnabled ? 'bg-[#00D4FF]' : 'bg-white/15'
              }`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                  adSettings.feedAdsEnabled ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 p-3 rounded-xl border ng-border ng-surface-alt">
            <div>
              <div className="text-xs font-semibold">Ad-free for Verified</div>
              <div className="text-[11px] ng-muted">Auto-hide for badge holders</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={adSettings.hideForVerified}
              onClick={() => setAdSettings((p) => ({ ...p, hideForVerified: !p.hideForVerified }))}
              className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${
                adSettings.hideForVerified ? 'bg-[#00D4FF]' : 'bg-white/15'
              }`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                  adSettings.hideForVerified ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="p-3 rounded-xl border ng-border ng-surface-alt flex items-center justify-between gap-2">
            <label className="text-xs font-semibold">Every N posts</label>
            <input
              type="number"
              min={2}
              max={20}
              value={adSettings.feedFrequency}
              onChange={(e) => setAdSettings((p) => ({ ...p, feedFrequency: Number(e.target.value) || 6 }))}
              className="w-16 h-8 px-2 rounded-lg border ng-border bg-black/20 text-xs font-mono-num text-center outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-semibold ng-muted block">Google AdSense Publisher ID</label>
            <input
              type="text"
              value={adSettings.adsensePublisherId}
              onChange={(e) => setAdSettings((p) => ({ ...p, adsensePublisherId: e.target.value }))}
              placeholder="ca-pub-XXXXXXXXXXXXXXXX"
              className="w-full h-10 px-3 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold ng-muted block">AdSense Slot ID</label>
            <input
              type="text"
              value={adSettings.adsenseSlotId}
              onChange={(e) => setAdSettings((p) => ({ ...p, adsenseSlotId: e.target.value }))}
              placeholder="1234567890"
              className="w-full h-10 px-3 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-semibold ng-muted block">Or Custom Banner Image</label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={adSettings.customBannerUrl}
                onChange={(e) => setAdSettings((p) => ({ ...p, customBannerUrl: e.target.value }))}
                placeholder="https://... or upload"
                className="flex-1 min-w-0 h-10 px-3 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
              />
              <input ref={bannerFileRef} type="file" accept="image/*" onChange={(e) => void handleBannerUpload(e)} className="hidden" />
              <button
                type="button"
                disabled={uploadingBanner}
                onClick={() => bannerFileRef.current?.click()}
                className="h-10 px-3 rounded-xl border ng-border ng-surface-alt text-xs font-semibold inline-flex items-center gap-1 shrink-0"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                {uploadingBanner ? '…' : 'Upload'}
              </button>
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold ng-muted block">Banner Destination URL</label>
            <input
              type="text"
              value={adSettings.customBannerTargetUrl}
              onChange={(e) => setAdSettings((p) => ({ ...p, customBannerTargetUrl: e.target.value }))}
              placeholder="https://your-sponsor.com"
              className="w-full h-10 px-3 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold ng-muted block">Banner Label</label>
            <input
              type="text"
              value={adSettings.customBannerTitle}
              onChange={(e) => setAdSettings((p) => ({ ...p, customBannerTitle: e.target.value }))}
              placeholder="Sponsored"
              className="w-full h-10 px-3 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingSettings}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl ng-btn-primary text-xs font-bold disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{savingSettings ? 'Saving…' : 'Save Settings'}</span>
          </button>
        </div>
      </form>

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
                    {ad.isPinnedTop && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-cyan-500/15 text-cyan-400">
                        <Pin className="w-2.5 h-2.5" />
                        Pinned Top
                      </span>
                    )}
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
                    onClick={() => void handleTogglePinTop(ad)}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-semibold hover:opacity-85 ${
                      ad.isPinnedTop ? 'border-cyan-500/50 text-cyan-400' : 'ng-border'
                    }`}
                  >
                    <Pin className="w-3.5 h-3.5" />
                    {ad.isPinnedTop ? 'Unpin' : 'Pin Top'}
                  </button>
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

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl border ng-border ng-surface-alt">
              <div>
                <div className="text-xs font-semibold">Pin to top of feed</div>
                <div className="text-[11px] ng-muted">Display as a featured Sponsored Pinned Post above regular posts</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={pinTop}
                onClick={() => setPinTop((v) => !v)}
                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${
                  pinTop ? 'bg-[#00D4FF]' : 'bg-white/15'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                    pinTop ? 'translate-x-5' : 'translate-x-0.5'
                  }`}
                />
              </button>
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

      {/* Standalone Sponsored Pinned Post Modal */}
      {customOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setCustomOpen(false)}
        >
          <form
            onSubmit={(e) => void handleCreateCustomAd(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg ng-surface border ng-border rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-bold">New Sponsored Pinned Post</h3>
                <p className="text-xs ng-muted">Create a dedicated sponsor post directly with image, CTA &amp; expiry</p>
              </div>
              <button
                type="button"
                onClick={() => setCustomOpen(false)}
                aria-label="Close sponsored post creator"
                className="p-1.5 rounded-full ng-muted hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold ng-muted block">Headline / Caption</label>
              <textarea
                rows={3}
                value={customCaption}
                onChange={(e) => setCustomCaption(e.target.value)}
                placeholder="Write a crisp sponsored message or promotion…"
                className="w-full p-3 rounded-xl border ng-border ng-surface-alt text-sm outline-none resize-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold ng-muted block">Media (Image or Video)</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={customMediaUrl}
                  onChange={(e) => setCustomMediaUrl(e.target.value)}
                  placeholder="https://... or upload below"
                  className="flex-1 h-10 px-3 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
                />
                <input
                  ref={customFileRef}
                  type="file"
                  accept="image/*,video/*"
                  onChange={(e) => void handleCustomMediaUpload(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingCustomMedia}
                  onClick={() => customFileRef.current?.click()}
                  className="h-10 px-3.5 rounded-xl border ng-border ng-surface-alt text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  {uploadingCustomMedia ? 'Uploading…' : 'Upload'}
                </button>
              </div>
              {customMediaUrl && (
                <div className="rounded-xl overflow-hidden border ng-border bg-black max-h-44">
                  {customMediaKind === 'video' ? (
                    <video src={customMediaUrl} muted playsInline controls className="w-full max-h-44 object-contain" />
                  ) : (
                    <img src={customMediaUrl} alt="Sponsor preview" className="w-full max-h-44 object-cover" />
                  )}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold ng-muted block">CTA Button Label</label>
              <div className="flex flex-wrap gap-1.5">
                {CTA_PRESETS.map((cta) => (
                  <button
                    key={cta}
                    type="button"
                    onClick={() => setCustomCta(cta)}
                    className="px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors"
                    style={{
                      backgroundColor: customCta === cta ? 'var(--ng-brand-blue)' : 'var(--ng-surface-alt)',
                      borderColor: customCta === cta ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                      color: customCta === cta ? '#ffffff' : 'var(--ng-text)',
                    }}
                  >
                    {cta}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted block">Destination URL</label>
                <input
                  type="text"
                  value={customTargetUrl}
                  onChange={(e) => setCustomTargetUrl(e.target.value)}
                  placeholder="https://wa.me/... or https://..."
                  className="w-full h-10 px-3 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold ng-muted block">Duration</label>
                <select
                  value={customDurationDays}
                  onChange={(e) => setCustomDurationDays(Number(e.target.value))}
                  className="w-full h-10 px-2.5 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
                >
                  <option value={3}>3 days</option>
                  <option value={7}>7 days</option>
                  <option value={14}>14 days</option>
                  <option value={30}>30 days</option>
                  <option value={0}>No expiry</option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl border ng-border ng-surface-alt">
              <div>
                <div className="text-xs font-semibold">Pin to top of feed</div>
                <div className="text-[11px] ng-muted">Keep anchored above regular feed posts</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={customPinTop}
                onClick={() => setCustomPinTop((v) => !v)}
                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${
                  customPinTop ? 'bg-[#00D4FF]' : 'bg-white/15'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                    customPinTop ? 'translate-x-5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setCustomOpen(false)}
                className="flex-1 py-2.5 rounded-xl border ng-border text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 rounded-xl ng-btn-primary text-sm font-bold disabled:opacity-50"
              >
                {saving ? 'Publishing…' : 'Publish Sponsored Post'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
