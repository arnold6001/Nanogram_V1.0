import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  BadgeCheck,
  Ban,
  Bell,
  Check,
  CheckCircle2,
  Cloud,
  Coins,
  Copy,
  Database,
  Download,
  ExternalLink,
  Flag,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Megaphone,
  RefreshCw,
  Repeat2,
  Rocket,
  Search,
  Send,
  Shield,
  Trash2,
  Upload,
  Users,
  Video,
  X,
} from 'lucide-react';
import { AdminAdsTab } from '../components/AdminAdsTab';
import { AdminRepostsTab } from '../components/AdminRepostsTab';
import { Avatar } from '../components/Avatar';
import { MediaFrame } from '../components/MediaFrame';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { apiRequest, getAdminToken, setAdminToken } from '../lib/api';
import { formatExactTimestamp } from '../lib/format';
import type { AdminLogRow, AdminUserRow } from '../types';

interface AdminStats {
  totalUsers: number;
  verifiedBadges: number;
  bannedUsers: number;
  totalPosts: number;
  totalInsights: number;
  activeChronicles: number;
  totalMessages: number;
  totalLogs: number;
  pendingResets?: number;
}

interface AdminStorageInfo {
  dbPath: string;
  uploadsPath: string;
  isCustomPersistentPath: boolean;
}

interface AdminPasswordRequest {
  id: number;
  userId: number | null;
  contactEmail: string;
  identifier: string;
  note: string;
  status: 'pending' | 'resolved';
  createdAt: number;
  resolvedAt: number | null;
  matchedUser: {
    id: number;
    username: string;
    displayName: string;
    email: string;
  } | null;
}

interface AdminReport {
  id: number;
  reason: string;
  status: 'open' | 'reviewed' | 'dismissed';
  createdAt: number;
  reporterUsername: string;
  target: { id: number; username: string; displayName: string };
}

interface AdminContentPost {
  id: number;
  postType: 'post' | 'insight';
  caption: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  sharesCount: number;
  username: string;
  createdAt: number;
}

interface AdminChronicle {
  id: number;
  caption: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  expiresAt: number;
  username: string;
  createdAt: number;
}

interface AdminBadgeRequest {
  id: number;
  userId: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  email: string;
  phoneNumber: string;
  hasBadge: boolean;
  badgeExpiresAt: number | null;
  paymentMethod: 'mpesa' | 'binance';
  confirmationMessage: string;
  screenshotUrl: string;
  selectedCurrency?: string;
  quotedAmount?: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNote: string;
  createdAt: number;
  reviewedAt: number | null;
}

interface AdminMonetizationRedemption {
  id: number;
  userId: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  email: string;
  creditsAmount: number;
  paymentMethod: 'mpesa' | 'binance';
  fullName: string;
  phoneNumber: string;
  status: 'pending' | 'paid' | 'rejected';
  adminNote: string;
  createdAt: number;
  reviewedAt: number | null;
}

interface AdminPageProps {
  onNavigate: (path: string) => void;
}

export function AdminPage({ onNavigate }: AdminPageProps) {
  const [authed, setAuthed] = useState(Boolean(getAdminToken()));
  const [setupRequired, setSetupRequired] = useState(false);
  const [smtpConfigured, setSmtpConfigured] = useState(false);

  // Login / First-run setup form
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Dashboard state
  const [tab, setTab] = useState<'overview' | 'users' | 'ads' | 'reposts' | 'badges' | 'monetization' | 'reports' | 'resets' | 'content' | 'backup' | 'logs' | 'updates' | 'notify'>('overview');

  // Official Nanogram Notification Sender state
  const [notifyMode, setNotifyMode] = useState<'single' | 'multiple' | 'broadcast'>('single');
  const [notifyTargetId, setNotifyTargetId] = useState<string>('');
  const [notifySelectedIds, setNotifySelectedIds] = useState<number[]>([]);
  const [notifyUserQuery, setNotifyUserQuery] = useState('');
  const [notifyCategory, setNotifyCategory] = useState<'warning' | 'security' | 'account' | 'announcement'>('warning');
  const [notifyTitle, setNotifyTitle] = useState('Policy Warning');
  const [notifyMessage, setNotifyMessage] = useState('');
  const [notifyBusy, setNotifyBusy] = useState(false);
  const [notifyNotice, setNotifyNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [storageInfo, setStorageInfo] = useState<AdminStorageInfo | null>(null);
  const [currentAdmin, setCurrentAdmin] = useState<{ id: number; username: string } | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [resetRequests, setResetRequests] = useState<AdminPasswordRequest[]>([]);
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [posts, setPosts] = useState<AdminContentPost[]>([]);
  const [chronicles, setChronicles] = useState<AdminChronicle[]>([]);
  const [logs, setLogs] = useState<AdminLogRow[]>([]);
  const [logCategory, setLogCategory] = useState('all');
  const [logLevel, setLogLevel] = useState('all');
  const [badgeRequests, setBadgeRequests] = useState<AdminBadgeRequest[]>([]);
  const [badgeNotes, setBadgeNotes] = useState<Record<number, string>>({});
  const [badgeBusyId, setBadgeBusyId] = useState<number | null>(null);
  const [badgeNotice, setBadgeNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [previewScreenshot, setPreviewScreenshot] = useState<{ url: string; username: string } | null>(null);
  const [redemptions, setRedemptions] = useState<AdminMonetizationRedemption[]>([]);
  const [payoutNotes, setPayoutNotes] = useState<Record<number, string>>({});
  const [payoutBusyId, setPayoutBusyId] = useState<number | null>(null);
  const [payoutNotice, setPayoutNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  // Password reset modal state
  const [resetModalTarget, setResetModalTarget] = useState<{ id: number; username: string; email: string } | null>(null);
  const [customResetPassword, setCustomResetPassword] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [issuedReset, setIssuedReset] = useState<{ username: string; email: string; temporaryPassword: string } | null>(null);
  const [copiedTempPassword, setCopiedTempPassword] = useState(false);

  // Backup / Restore state
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [backupNotice, setBackupNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudNotice, setCloudNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  // MEGA cloud media storage state (owner Admin Panel setup)
  const [megaStatus, setMegaStatus] = useState<{
    configured: boolean;
    source: 'env' | 'admin' | 'none';
    emailMasked: string;
    folder: string;
    healthy?: boolean;
    lastError?: string;
  } | null>(null);
  const [megaEmail, setMegaEmail] = useState('');
  const [megaPassword, setMegaPassword] = useState('');
  const [megaFolder, setMegaFolder] = useState('Nanogram');
  const [megaBusy, setMegaBusy] = useState(false);
  const [megaNotice, setMegaNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const loadMegaStatus = useCallback(async () => {
    try {
      const status = await apiRequest<{
        configured: boolean;
        source: 'env' | 'admin' | 'none';
        emailMasked: string;
        folder: string;
        healthy?: boolean;
        lastError?: string;
      }>('/api/admin/mega-status', { useAdminToken: true });
      setMegaStatus(status);
      if (status.folder) setMegaFolder(status.folder);
    } catch {
      // ignore if admin token not ready
    }
  }, []);

  const handleSaveMegaConfig = async (e: FormEvent) => {
    e.preventDefault();
    setMegaBusy(true);
    setMegaNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        status: {
          configured: boolean;
          source: 'env' | 'admin' | 'none';
          emailMasked: string;
          folder: string;
        };
      }>('/api/admin/mega-config', {
        method: 'POST',
        useAdminToken: true,
        body: {
          email: megaEmail.trim(),
          password: megaPassword,
          folder: megaFolder.trim() || 'Nanogram',
        },
      });
      setMegaStatus(res.status);
      setMegaPassword('');
      void loadCloudBackupStatus();
      setMegaNotice({
        type: 'ok',
        text: `Connected to MEGA (${res.status.emailMasked}) using folder "${res.status.folder}". New uploads will save directly to MEGA.`,
      });
    } catch (err) {
      setMegaNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not connect to MEGA.',
      });
    } finally {
      setMegaBusy(false);
    }
  };

  const handleClearMegaConfig = async () => {
    setMegaBusy(true);
    setMegaNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        status: {
          configured: boolean;
          source: 'env' | 'admin' | 'none';
          emailMasked: string;
          folder: string;
        };
      }>('/api/admin/mega-config', {
        method: 'DELETE',
        useAdminToken: true,
      });
      setMegaStatus(res.status);
      setMegaNotice({
        type: 'ok',
        text: 'Disconnected MEGA credentials saved in Admin Panel.',
      });
    } catch (err) {
      setMegaNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not disconnect MEGA.',
      });
    } finally {
      setMegaBusy(false);
    }
  };

  // Encrypted cloud DB backup state (MEGA auto-backup + Private GitHub snapshots)
  type CloudBackupStatus = {
    hasSavedPassphrase: boolean;
    passphraseSource: 'env' | 'admin' | 'none';
    mega: {
      storageConnected: boolean;
      autoBackupEnabled: boolean;
      lastBackupAt: number | null;
      lastSummary: { users: number; posts: number; chronicles: number; messages: number } | null;
    };
    github: {
      configured: boolean;
      repo: string;
      branch: string;
      filePath: string;
      lastBackupAt: number | null;
      lastSummary: { users: number; posts: number; chronicles: number; messages: number } | null;
    };
  };
  const [cloudBackupStatus, setCloudBackupStatus] = useState<CloudBackupStatus | null>(null);
  const [megaBackupPassphrase, setMegaBackupPassphrase] = useState('');
  const [megaBackupBusy, setMegaBackupBusy] = useState(false);
  const [megaBackupNotice, setMegaBackupNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [ghRepo, setGhRepo] = useState('');
  const [ghBranch, setGhBranch] = useState('main');
  const [ghFilePath, setGhFilePath] = useState('backups/nanogram-db.ngbak.json');
  const [ghToken, setGhToken] = useState('');
  const [ghPassphrase, setGhPassphrase] = useState('');
  const [ghBusy, setGhBusy] = useState(false);
  const [ghNotice, setGhNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const loadCloudBackupStatus = useCallback(async () => {
    try {
      const status = await apiRequest<CloudBackupStatus>('/api/admin/cloud-backup/status', {
        useAdminToken: true,
      });
      setCloudBackupStatus(status);
      if (status.github.repo) setGhRepo(status.github.repo);
      if (status.github.branch) setGhBranch(status.github.branch);
      if (status.github.filePath) setGhFilePath(status.github.filePath);
    } catch {
      // ignore if admin token not ready
    }
  }, []);

  const handleSaveMegaEncryptedBackup = async () => {
    setMegaBackupBusy(true);
    setMegaBackupNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        summary: { users: number; posts: number; chronicles: number; messages: number };
        status: CloudBackupStatus;
      }>('/api/admin/cloud-backup/mega/save', {
        method: 'POST',
        useAdminToken: true,
        body: {
          passphrase: megaBackupPassphrase.trim() || undefined,
          rememberPassphrase: true,
        },
      });
      setCloudBackupStatus(res.status);
      setMegaBackupPassphrase('');
      setMegaBackupNotice({
        type: 'ok',
        text: `Encrypted backup saved to MEGA (${res.summary.users} users, ${res.summary.posts} posts, ${res.summary.chronicles} chronicles, ${res.summary.messages} messages).`,
      });
    } catch (err) {
      setMegaBackupNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setMegaBackupBusy(false);
    }
  };

  const handleRestoreMegaEncryptedBackup = async () => {
    setMegaBackupBusy(true);
    setMegaBackupNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        restored: { users: number; posts: number; chronicles: number; messages: number };
      }>('/api/admin/cloud-backup/mega/restore', {
        method: 'POST',
        useAdminToken: true,
        body: {
          passphrase: megaBackupPassphrase.trim() || undefined,
        },
      });
      setMegaBackupPassphrase('');
      setMegaBackupNotice({
        type: 'ok',
        text: `Restored from MEGA: ${res.restored.users} account(s), ${res.restored.posts} post(s), ${res.restored.chronicles} chronicle(s), ${res.restored.messages} message(s).`,
      });
      await loadDashboard();
    } catch (err) {
      setMegaBackupNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setMegaBackupBusy(false);
    }
  };

  const handleToggleMegaAutoBackup = async () => {
    if (!cloudBackupStatus) return;
    setMegaBackupBusy(true);
    setMegaBackupNotice(null);
    try {
      const next = !cloudBackupStatus.mega.autoBackupEnabled;
      const res = await apiRequest<{ ok: boolean; status: CloudBackupStatus }>(
        '/api/admin/cloud-backup/mega/auto',
        {
          method: 'POST',
          useAdminToken: true,
          body: { enabled: next },
        }
      );
      setCloudBackupStatus(res.status);
      setMegaBackupNotice({
        type: 'ok',
        text: next
          ? 'Automatic encrypted MEGA backups enabled (runs every 6 hours while the server is active).'
          : 'Automatic encrypted MEGA backups paused.',
      });
    } catch (err) {
      setMegaBackupNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setMegaBackupBusy(false);
    }
  };

  const handleSaveGithubConfig = async (e: FormEvent) => {
    e.preventDefault();
    setGhBusy(true);
    setGhNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; status: CloudBackupStatus }>(
        '/api/admin/cloud-backup/github/config',
        {
          method: 'POST',
          useAdminToken: true,
          body: {
            repo: ghRepo.trim(),
            branch: ghBranch.trim() || 'main',
            filePath: ghFilePath.trim() || 'backups/nanogram-db.ngbak.json',
            token: ghToken.trim(),
            passphrase: ghPassphrase.trim() || undefined,
          },
        }
      );
      setCloudBackupStatus(res.status);
      setGhToken('');
      setGhPassphrase('');
      setGhNotice({
        type: 'ok',
        text: `Verified PRIVATE repository ${res.status.github.repo}. Ready for encrypted backups.`,
      });
    } catch (err) {
      setGhNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setGhBusy(false);
    }
  };

  const handleClearGithubConfig = async () => {
    setGhBusy(true);
    setGhNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; status: CloudBackupStatus }>(
        '/api/admin/cloud-backup/github/config',
        {
          method: 'DELETE',
          useAdminToken: true,
        }
      );
      setCloudBackupStatus(res.status);
      setGhNotice({ type: 'ok', text: 'Disconnected private GitHub backup repository.' });
    } catch (err) {
      setGhNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setGhBusy(false);
    }
  };

  const handlePushGithubSnapshot = async () => {
    setGhBusy(true);
    setGhNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        summary: { users: number; posts: number; chronicles: number; messages: number };
        status: CloudBackupStatus;
      }>('/api/admin/cloud-backup/github/save', {
        method: 'POST',
        useAdminToken: true,
        body: { passphrase: ghPassphrase.trim() || undefined },
      });
      setCloudBackupStatus(res.status);
      setGhPassphrase('');
      setGhNotice({
        type: 'ok',
        text: `Pushed AES-256-GCM encrypted snapshot to ${res.status.github.repo} (${res.summary.users} users, ${res.summary.posts} posts, ${res.summary.messages} messages).`,
      });
    } catch (err) {
      setGhNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setGhBusy(false);
    }
  };

  const handleRestoreGithubSnapshot = async () => {
    setGhBusy(true);
    setGhNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        restored: { users: number; posts: number; chronicles: number; messages: number };
      }>('/api/admin/cloud-backup/github/restore', {
        method: 'POST',
        useAdminToken: true,
        body: { passphrase: ghPassphrase.trim() || undefined },
      });
      setGhPassphrase('');
      setGhNotice({
        type: 'ok',
        text: `Restored from private GitHub: ${res.restored.users} account(s), ${res.restored.posts} post(s), ${res.restored.chronicles} chronicle(s), ${res.restored.messages} message(s).`,
      });
      await loadDashboard();
    } catch (err) {
      setGhNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setGhBusy(false);
    }
  };

  // App Update publisher state
  const [updateVersion, setUpdateVersion] = useState('');
  const [updateMessage, setUpdateMessage] = useState('');
  const [updateUrl, setUpdateUrl] = useState('');
  const [updatePublished, setUpdatePublished] = useState(false);
  const [updateUpdatedAt, setUpdateUpdatedAt] = useState<number | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const loadAppUpdate = useCallback(async () => {
    try {
      const res = await apiRequest<{
        update: {
          version: string;
          message: string;
          downloadUrl: string;
          isPublished: boolean;
          updatedAt: number | null;
        } | null;
      }>('/api/admin/app-update', { useAdminToken: true });
      if (res.update) {
        setUpdateVersion(res.update.version || '');
        setUpdateMessage(res.update.message || '');
        setUpdateUrl(res.update.downloadUrl || '');
        setUpdatePublished(Boolean(res.update.isPublished));
        setUpdateUpdatedAt(res.update.updatedAt || null);
      }
    } catch {
      // ignore if token not ready
    }
  }, []);

  const handleSaveAppUpdate = async (e: FormEvent) => {
    e.preventDefault();
    setUpdateBusy(true);
    setUpdateNotice(null);
    try {
      const res = await apiRequest<{
        notifiedCount?: number;
        update: {
          version: string;
          message: string;
          downloadUrl: string;
          isPublished: boolean;
          updatedAt: number;
        };
      }>('/api/admin/app-update', {
        method: 'PUT',
        useAdminToken: true,
        body: {
          version: updateVersion.trim(),
          message: updateMessage.trim(),
          downloadUrl: updateUrl.trim(),
          isPublished: updatePublished,
        },
      });
      setUpdateVersion(res.update.version);
      setUpdateMessage(res.update.message);
      setUpdateUrl(res.update.downloadUrl);
      setUpdatePublished(Boolean(res.update.isPublished));
      setUpdateUpdatedAt(res.update.updatedAt);
      setUpdateNotice({
        type: 'ok',
        text: res.update.isPublished
          ? `Published update v${res.update.version} and sent push notifications to ${res.notifiedCount ?? 0} users.`
          : 'Saved update draft (unpublished).',
      });
    } catch (err) {
      setUpdateNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setUpdateBusy(false);
    }
  };

  useEffect(() => {
    if (tab === 'backup') {
      void loadMegaStatus();
      void loadCloudBackupStatus();
    } else if (tab === 'updates') {
      void loadAppUpdate();
    }
  }, [tab, loadMegaStatus, loadCloudBackupStatus, loadAppUpdate]);

  const handleSaveCloudSnapshot = async () => {
    setCloudBusy(true);
    setCloudNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; engine: string; syncedAt: string }>(
        '/api/cloud/sync',
        { method: 'POST' }
      );
      setCloudNotice({
        type: 'ok',
        text: res.ok
          ? `Permanent snapshot synced to ${res.engine} at ${formatExactTimestamp(new Date(res.syncedAt).getTime())}.`
          : 'Saved locally — queued for permanent Cloud SQL backup.',
      });
      void loadCloudBackupStatus();
    } catch (err) {
      setCloudNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Cloud SQL sync failed.',
      });
    } finally {
      setCloudBusy(false);
    }
  };

  useEffect(() => {
    apiRequest<{ setupRequired: boolean }>('/api/admin/status')
      .then((res) => {
        setSetupRequired(res.setupRequired);
      })
      .catch(() => {});
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!getAdminToken()) return;
    try {
      const [overviewRes, usersRes, resetsRes, contentRes, logsRes, reportsRes, badgesRes, payoutsRes] = await Promise.all([
        apiRequest<{
          stats: AdminStats;
          smtpConfigured: boolean;
          storageInfo?: AdminStorageInfo;
          currentAdmin?: { id: number; username: string };
        }>('/api/admin/overview', {
          useAdminToken: true,
        }),
        apiRequest<{ users: AdminUserRow[] }>('/api/admin/users', { useAdminToken: true }),
        apiRequest<{ requests: AdminPasswordRequest[] }>('/api/admin/password-requests', { useAdminToken: true }),
        apiRequest<{ posts: AdminContentPost[]; chronicles: AdminChronicle[] }>(
          '/api/admin/content',
          { useAdminToken: true }
        ),
        apiRequest<{ logs: AdminLogRow[] }>(
          `/api/admin/logs?category=${encodeURIComponent(logCategory)}&level=${encodeURIComponent(logLevel)}`,
          { useAdminToken: true }
        ),
        apiRequest<{ reports: AdminReport[] }>('/api/admin/reports', { useAdminToken: true }),
        apiRequest<{ requests: AdminBadgeRequest[] }>('/api/badges/admin/requests', { useAdminToken: true }).catch(() => ({ requests: [] })),
        apiRequest<{ redemptions: AdminMonetizationRedemption[] }>('/api/monetization/admin/redemptions', { useAdminToken: true }).catch(() => ({ redemptions: [] })),
      ]);
      setStats(overviewRes.stats);
      setSmtpConfigured(overviewRes.smtpConfigured);
      if (overviewRes.storageInfo) setStorageInfo(overviewRes.storageInfo);
      if (overviewRes.currentAdmin) setCurrentAdmin(overviewRes.currentAdmin);
      setUsers(usersRes.users);
      setResetRequests(resetsRes.requests);
      setReports(reportsRes.reports);
      setPosts(contentRes.posts);
      setChronicles(contentRes.chronicles);
      setLogs(logsRes.logs);
      setBadgeRequests(badgesRes.requests);
      setRedemptions(payoutsRes.redemptions);
    } catch {
      setAdminToken(null);
      setAuthed(false);
    }
  }, [logCategory, logLevel]);

  const handleReviewBadgeRequest = async (reqItem: AdminBadgeRequest, decision: 'approve' | 'reject') => {
    setBadgeBusyId(reqItem.id);
    setBadgeNotice(null);
    try {
      const note = (badgeNotes[reqItem.id] || '').trim();
      await apiRequest(`/api/badges/admin/requests/${reqItem.id}/review`, {
        method: 'PATCH',
        useAdminToken: true,
        body: { decision, adminNote: note },
      });
      setBadgeNotes((prev) => ({ ...prev, [reqItem.id]: '' }));
      setBadgeNotice({
        type: 'ok',
        text:
          decision === 'approve'
            ? `Approved @${reqItem.username}'s verified badge for 30 days and notified them as Nanogram.`
            : `Declined @${reqItem.username}'s badge request and notified them as Nanogram.`,
      });
      await loadDashboard();
    } catch (err) {
      setBadgeNotice({ type: 'error', text: err instanceof Error ? err.message : 'Could not update badge request.' });
    } finally {
      setBadgeBusyId(null);
    }
  };

  const handleReviewRedemption = async (item: AdminMonetizationRedemption, decision: 'paid' | 'reject') => {
    setPayoutBusyId(item.id);
    setPayoutNotice(null);
    try {
      const note = (payoutNotes[item.id] || '').trim();
      await apiRequest(`/api/monetization/admin/redemptions/${item.id}/review`, {
        method: 'PATCH',
        useAdminToken: true,
        body: { decision, adminNote: note },
      });
      setPayoutNotes((prev) => ({ ...prev, [item.id]: '' }));
      setPayoutNotice({
        type: 'ok',
        text:
          decision === 'paid'
            ? `Marked @${item.username}'s ${item.creditsAmount} NanoCredit payout as paid and notified them as Nanogram.`
            : `Declined @${item.username}'s payout and returned ${item.creditsAmount} NanoCredit${item.creditsAmount === 1 ? '' : 's'} to their balance.`,
      });
      await loadDashboard();
    } catch (err) {
      setPayoutNotice({ type: 'error', text: err instanceof Error ? err.message : 'Could not update payout request.' });
    } finally {
      setPayoutBusyId(null);
    }
  };

  const jumpToNotifyUser = (userId: number, title: string, message: string) => {
    setNotifyMode('single');
    setNotifyTargetId(String(userId));
    setNotifyCategory('account');
    setNotifyTitle(title);
    setNotifyMessage(message);
    setNotifyNotice(null);
    setTab('notify');
  };

  const openResetModal = (target: { id: number; username: string; email: string }) => {
    setResetModalTarget(target);
    setCustomResetPassword('');
    setIssuedReset(null);
    setCopiedTempPassword(false);
  };

  const handleIssueTempPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetModalTarget || resetBusy) return;
    setResetBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        username: string;
        email: string;
        temporaryPassword: string;
      }>(`/api/admin/users/${resetModalTarget.id}/reset-password`, {
        method: 'POST',
        useAdminToken: true,
        body: customResetPassword.trim() ? { customPassword: customResetPassword.trim() } : {},
      });
      setIssuedReset({
        username: res.username,
        email: res.email,
        temporaryPassword: res.temporaryPassword,
      });
      setCustomResetPassword('');
      await loadDashboard();
    } catch (err) {
      showNotice('error', (err as Error).message);
      setResetModalTarget(null);
    } finally {
      setResetBusy(false);
    }
  };

  const handleCopyTempPassword = async () => {
    if (!issuedReset) return;
    try {
      await navigator.clipboard.writeText(issuedReset.temporaryPassword);
      setCopiedTempPassword(true);
      window.setTimeout(() => setCopiedTempPassword(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleResolveResetRequest = async (id: number) => {
    try {
      await apiRequest(`/api/admin/password-requests/${id}/resolve`, {
        method: 'PATCH',
        useAdminToken: true,
      });
      await loadDashboard();
    } catch (err) {
      showNotice('error', (err as Error).message);
    }
  };

  const handleDownloadBackup = async () => {
    const token = getAdminToken();
    if (!token || backupBusy) return;
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const res = await fetch('/api/admin/backup', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Could not export backup.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `nanogram-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupNotice({ type: 'ok', text: 'Backup downloaded. Keep this file safe before updating or redeploying.' });
    } catch (err) {
      setBackupNotice({ type: 'error', text: (err as Error).message });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreFile = async (file: File | null) => {
    if (!file || restoreBusy) return;
    setRestoreBusy(true);
    setBackupNotice(null);
    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      const res = await apiRequest<{
        ok: boolean;
        restored: { users: number; posts: number; chronicles: number; messages: number };
      }>('/api/admin/restore', {
        method: 'POST',
        useAdminToken: true,
        body: payload,
      });
      setBackupNotice({
        type: 'ok',
        text: `Restored ${res.restored.users} account(s), ${res.restored.posts} post(s), ${res.restored.chronicles} chronicle(s), and ${res.restored.messages} message(s).`,
      });
      await loadDashboard();
    } catch (err) {
      setBackupNotice({ type: 'error', text: (err as Error).message || 'Invalid backup file.' });
    } finally {
      setRestoreBusy(false);
    }
  };

  useEffect(() => {
    if (authed) {
      loadDashboard();
    }
  }, [authed, loadDashboard]);

  const handleSetup = async (e: FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError('');
    try {
      const res = await apiRequest<{ token: string; admin: { id: number; username: string } }>(
        '/api/admin/setup',
        {
          method: 'POST',
          body: { username: username.trim(), email: email.trim(), password },
        }
      );
      setAdminToken(res.token);
      setCurrentAdmin({ id: res.admin.id, username: res.admin.username });
      setSetupRequired(false);
      setAuthed(true);
      onNavigate('/marnmin');
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError('');
    try {
      const res = await apiRequest<{ token: string; admin: { id: number; username: string } }>(
        '/api/admin/login',
        {
          method: 'POST',
          body: { username: username.trim(), email: email.trim(), password },
        }
      );
      setAdminToken(res.token);
      setCurrentAdmin({ id: res.admin.id, username: res.admin.username });
      setPassword('');
      setAuthed(true);
      onNavigate('/marnmin');
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setAuthBusy(false);
    }
  };

  const showNotice = (type: 'ok' | 'error', text: string) => {
    setNotice({ type, text });
  };

  const toggleAdminRole = async (target: AdminUserRow) => {
    setBusyUserId(target.id);
    setNotice(null);
    const role = target.role === 'admin' ? 'user' : 'admin';
    try {
      await apiRequest(`/api/admin/users/${target.id}/role`, {
        method: 'PATCH',
        useAdminToken: true,
        body: { role },
      });
      showNotice(
        'ok',
        role === 'admin'
          ? `@${target.username} can now sign in to the admin panel with their account credentials.`
          : `Administrator access was revoked for @${target.username}.`
      );
      await loadDashboard();
    } catch (err) {
      showNotice('error', (err as Error).message);
    } finally {
      setBusyUserId(null);
    }
  };

  const resolveReport = async (report: AdminReport, status: 'reviewed' | 'dismissed') => {
    setBusyUserId(report.target.id);
    setNotice(null);
    try {
      await apiRequest(`/api/admin/reports/${report.id}`, {
        method: 'PATCH',
        useAdminToken: true,
        body: { status },
      });
      showNotice('ok', `Report #${report.id} marked ${status}.`);
      await loadDashboard();
    } catch (err) {
      showNotice('error', (err as Error).message);
    } finally {
      setBusyUserId(null);
    }
  };

  const toggleBadge = async (target: AdminUserRow) => {
    setBusyUserId(target.id);
    setNotice(null);
    try {
      const next = !target.hasBadge;
      await apiRequest(`/api/admin/users/${target.id}/badge`, {
        method: 'PATCH',
        useAdminToken: true,
        body: { hasBadge: next },
      });
      showNotice(
        'ok',
        next
          ? `Verified blue badge granted to @${target.username}.`
          : `Verified badge removed from @${target.username}.`
      );
      await loadDashboard();
    } catch (err) {
      showNotice('error', (err as Error).message);
    } finally {
      setBusyUserId(null);
    }
  };

  const revokeSessions = async (target: AdminUserRow) => {
    setBusyUserId(target.id);
    setNotice(null);
    try {
      const res = await apiRequest<{ revokedCount: number }>(
        `/api/admin/users/${target.id}/revoke-sessions`,
        {
          method: 'POST',
          useAdminToken: true,
        }
      );
      showNotice(
        'ok',
        `Signed out ${res.revokedCount} active session${res.revokedCount === 1 ? '' : 's'} for @${target.username}.`
      );
      await loadDashboard();
    } catch (err) {
      showNotice('error', (err as Error).message);
    } finally {
      setBusyUserId(null);
    }
  };

  const toggleBan = async (target: AdminUserRow) => {
    setBusyUserId(target.id);
    setNotice(null);
    try {
      const nextBanned = !target.isBanned;
      await apiRequest(`/api/admin/users/${target.id}/ban`, {
        method: 'PATCH',
        useAdminToken: true,
        body: { banned: nextBanned },
      });
      showNotice(
        'ok',
        nextBanned
          ? `@${target.username} has been restricted and signed out.`
          : `@${target.username} has been restored.`
      );
      await loadDashboard();
    } catch (err) {
      showNotice('error', (err as Error).message);
    } finally {
      setBusyUserId(null);
    }
  };

  const deleteUser = async (target: AdminUserRow) => {
    setBusyUserId(target.id);
    setNotice(null);
    try {
      await apiRequest(`/api/admin/users/${target.id}`, {
        method: 'DELETE',
        useAdminToken: true,
      });
      setConfirmDeleteId(null);
      showNotice('ok', `Account @${target.username} was permanently deleted.`);
      await loadDashboard();
    } catch (err) {
      showNotice('error', (err as Error).message);
    } finally {
      setBusyUserId(null);
    }
  };

  const deletePost = async (id: number) => {
    try {
      await apiRequest(`/api/admin/posts/${id}`, {
        method: 'DELETE',
        useAdminToken: true,
      });
      loadDashboard();
    } catch {
      // ignore
    }
  };

  const deleteChronicle = async (id: number) => {
    try {
      await apiRequest(`/api/admin/chronicles/${id}`, {
        method: 'DELETE',
        useAdminToken: true,
      });
      loadDashboard();
    } catch {
      // ignore
    }
  };

  if (!authed) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="w-full max-w-md ng-surface border rounded-3xl p-7 space-y-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold ng-muted">
              <Shield className="w-4 h-4" />
              <span>Restricted Console</span>
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight">
              {setupRequired ? 'LOGIN INTO ADMIN PANEL' : 'Nanogram Admin Sign In'}
            </h1>
            <p className="text-sm ng-muted">
              {setupRequired
                ? 'Create an admin with unused details, or claim your existing Nanogram account using its current password.'
                : 'Enter your administrator username, email, and password.'}
            </p>
          </div>

          {authError && (
            <div
              className="text-xs px-3.5 py-2.5 rounded-xl"
              style={{ backgroundColor: 'var(--ng-danger-bg)', color: 'var(--ng-danger)' }}
            >
              {authError}
            </div>
          )}

          <form onSubmit={setupRequired ? handleSetup : handleLogin} autoComplete="off" className="space-y-4">
            <div className="space-y-1">
              <label className="text-xs font-semibold ng-muted">Admin Username</label>
              <input
                type="text"
                required
                autoComplete="off"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={setupRequired ? 'Choose a private username' : 'Enter admin username'}
                className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                style={{ color: 'var(--ng-text)' }}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold ng-muted">Admin Email</label>
              <input
                type="email"
                required
                autoComplete="off"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={setupRequired ? 'Enter your private admin email' : 'Enter admin email'}
                className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                style={{ color: 'var(--ng-text)' }}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold ng-muted">
                {setupRequired ? 'Current Account Password or New Admin Password' : 'Admin Password'}
              </label>
              <input
                type="password"
                required
                autoComplete="new-password"
                minLength={setupRequired ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={setupRequired ? 'Existing password to claim, or at least 8 characters for a new admin' : 'Enter admin password'}
                className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                style={{ color: 'var(--ng-text)' }}
              />
            </div>

            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-3 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-50 min-h-[46px]"
            >
              {authBusy ? 'Authenticating...' : setupRequired ? 'Claim & Lock Console' : 'Sign In'}
            </button>
          </form>

          <button
            type="button"
            onClick={() => onNavigate('/login')}
            className="w-full text-xs ng-muted hover:underline"
          >
            Return to public site
          </button>
        </div>
      </div>
    );
  }

  const normalizedUserQuery = userSearch.trim().toLowerCase();
  const filteredUsers = normalizedUserQuery
    ? users.filter(
        (u) =>
          u.username.toLowerCase().includes(normalizedUserQuery) ||
          u.displayName.toLowerCase().includes(normalizedUserQuery) ||
          u.email.toLowerCase().includes(normalizedUserQuery) ||
          (u.phoneNumber || '').toLowerCase().includes(normalizedUserQuery)
      )
    : users;

  return (
    <div className="min-h-screen flex flex-col lg:flex-row">
      {/* Admin Sidebar */}
      <aside className="lg:w-[240px] border-b lg:border-b-0 lg:border-r ng-border ng-surface p-4 lg:p-5 flex flex-col justify-between gap-4 shrink-0">
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <span className="font-display text-lg font-bold tracking-tight">Nanogram Admin</span>
            <button
              type="button"
              onClick={() => {
                setAdminToken(null);
                setAuthed(false);
                onNavigate('/marnmin/login');
              }}
              aria-label="Sign out admin"
              className="lg:hidden p-2 ng-muted"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>

          <nav className="flex lg:flex-col gap-1 overflow-x-auto no-scrollbar">
            {[
              { id: 'overview' as const, label: 'Overview', icon: Shield, badge: 0 },
              { id: 'users' as const, label: 'Users', icon: Users, badge: 0 },
              { id: 'ads' as const, label: 'Ads Manager', icon: Megaphone, badge: 0 },
              { id: 'reposts' as const, label: 'Reposts & Attribution', icon: Repeat2, badge: 0 },
              { id: 'badges' as const, label: 'Verified Badges', icon: BadgeCheck, badge: badgeRequests.filter((r) => r.status === 'pending').length },
              { id: 'monetization' as const, label: 'Monetization', icon: Coins, badge: redemptions.filter((r) => r.status === 'pending').length },
              { id: 'reports' as const, label: 'Reports', icon: Flag, badge: reports.filter((report) => report.status === 'open').length },
              { id: 'resets' as const, label: 'Reset Requests', icon: Mail, badge: stats?.pendingResets || 0 },
              { id: 'content' as const, label: 'Moderation', icon: Video, badge: 0 },
              { id: 'backup' as const, label: 'Backup & Restore', icon: Database, badge: 0 },
              { id: 'updates' as const, label: 'App Updates', icon: Rocket, badge: 0 },
              { id: 'notify' as const, label: 'Notify Users', icon: Bell, badge: 0 },
              { id: 'logs' as const, label: 'Activity Logs', icon: Activity, badge: 0 },
            ].map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap shrink-0"
                  style={{
                    backgroundColor: active ? 'var(--ng-accent-soft)' : 'transparent',
                    color: 'var(--ng-text)',
                    fontWeight: active ? 700 : 500,
                  }}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </span>
                  {item.badge > 0 && (
                    <span
                      className="text-[11px] font-mono-num font-bold px-1.5 py-0.5 rounded-full text-white"
                      style={{ backgroundColor: 'var(--ng-brand-blue)' }}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <button
          type="button"
          onClick={() => {
            setAdminToken(null);
            setAuthed(false);
            onNavigate('/marnmin/login');
          }}
          className="hidden lg:flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm ng-muted hover:opacity-80"
        >
          <LogOut className="w-4 h-4" />
          Sign out
        </button>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-5 lg:p-8 max-w-6xl space-y-6 overflow-x-hidden">
        {tab === 'overview' && stats && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold">Platform Overview</h1>
                <p className="text-sm ng-muted">
                  {currentAdmin ? `Signed in as @${currentAdmin.username} · ` : ''}
                  {stats.totalLogs} logged events · Email delivery: {smtpConfigured ? 'SMTP Configured' : 'Console Mode fallback'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab('users')}
                className="px-4 py-2 rounded-xl text-xs font-semibold ng-btn-primary"
              >
                Manage Verified Badges
              </button>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: 'Total Users', value: stats.totalUsers },
                { label: 'Verified Badges', value: stats.verifiedBadges },
                { label: 'Restricted Accounts', value: stats.bannedUsers },
                { label: 'Feed Posts', value: stats.totalPosts },
                { label: 'Insights Videos', value: stats.totalInsights },
                { label: 'Active Chronicles', value: stats.activeChronicles },
                { label: 'Direct Messages', value: stats.totalMessages },
                { label: 'Logged Events', value: stats.totalLogs },
              ].map((metric) => (
                <div key={metric.label} className="ng-surface border rounded-2xl p-4 space-y-1">
                  <div className="text-xs ng-muted">{metric.label}</div>
                  <div className="font-mono-num text-2xl font-bold">{metric.value}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'users' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold">Users & Verified Badges</h1>
                <p className="text-sm ng-muted">
                  Manage administrator access, verified badges, active sessions, and account moderation.
                </p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 ng-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Filter users..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border ng-border ng-surface text-xs outline-none min-h-[38px]"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>
            </div>

            {notice && (
              <div
                className="text-xs font-medium px-4 py-2.5 rounded-xl border ng-border"
                style={{
                  backgroundColor: notice.type === 'error' ? 'var(--ng-danger-bg)' : 'var(--ng-accent-soft)',
                  color: notice.type === 'error' ? 'var(--ng-danger)' : 'var(--ng-text)',
                }}
              >
                {notice.text}
              </div>
            )}

            <div className="ng-surface border rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-sm min-w-[920px]">
                <thead className="border-b ng-border text-xs ng-muted">
                  <tr>
                    <th className="py-3 px-4 font-semibold">User</th>
                    <th className="py-3 px-4 font-semibold">Contact</th>
                    <th className="py-3 px-4 font-semibold">Authority</th>
                    <th className="py-3 px-4 font-semibold">Activity</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--ng-border)' }}>
                  {filteredUsers.map((u) => {
                    const isSelf = currentAdmin?.id === u.id;
                    const isBusy = busyUserId === u.id;
                    const confirmingDelete = confirmDeleteId === u.id;
                    return (
                      <tr key={u.id}>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <Avatar src={u.avatarUrl} name={u.displayName} size="xs" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1 font-semibold text-xs">
                                <span className="truncate">{u.displayName}</span>
                                {u.hasBadge && <VerifiedBadge size="xs" />}
                              </div>
                              <div className="text-[11px] ng-muted">
                                @{u.username}
                                {isSelf ? ' · You' : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs ng-muted">
                          <div className="truncate max-w-[180px]">{u.email}</div>
                          {u.phoneNumber && (
                            <div className="text-[11px] font-mono-num">{u.phoneNumber}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          <div className="font-semibold" style={{ color: u.role === 'admin' ? 'var(--ng-brand-blue)' : 'var(--ng-text)' }}>
                            {u.role === 'admin' ? 'Administrator' : 'Member'}
                          </div>
                          <div className="text-[11px] ng-muted">
                            {u.hasBadge ? 'Blue badge' : 'No badge'}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs font-mono-num ng-muted whitespace-nowrap">
                          {u.postsCount} posts · {u.chroniclesCount} active
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          {u.isBanned ? (
                            <span style={{ color: 'var(--ng-danger)' }}>Restricted</span>
                          ) : (
                            <span style={{ color: 'var(--ng-ok)' }}>Active</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy || isSelf}
                              onClick={() => toggleAdminRole(u)}
                              title={u.role === 'admin' ? 'Revoke administrator access' : 'Grant administrator access'}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border ng-border text-xs font-semibold disabled:opacity-45 whitespace-nowrap"
                              style={{ color: u.role === 'admin' ? 'var(--ng-danger)' : 'var(--ng-brand-blue)' }}
                            >
                              <Shield className="w-3.5 h-3.5" />
                              {u.role === 'admin' ? 'Remove Admin' : 'Make Admin'}
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => toggleBadge(u)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border ng-border text-xs font-semibold disabled:opacity-45 whitespace-nowrap"
                              style={{
                                color: u.hasBadge ? 'var(--ng-brand-blue)' : 'var(--ng-text)',
                                backgroundColor: u.hasBadge ? 'var(--ng-accent-soft)' : 'transparent',
                              }}
                            >
                              <BadgeCheck className="w-3.5 h-3.5" />
                              {u.hasBadge ? 'Remove Badge' : 'Give Badge'}
                            </button>


                            {!isSelf && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openResetModal({ id: u.id, username: u.username, email: u.email })}
                                title="Generate a new temporary password for this user"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border ng-border text-xs font-semibold disabled:opacity-45 whitespace-nowrap"
                                style={{ color: 'var(--ng-brand-blue)' }}
                              >
                                <RefreshCw className="w-3.5 h-3.5" />
                                Reset Password
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => revokeSessions(u)}
                              title="Force sign out all active sessions"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border ng-border text-xs font-semibold ng-muted disabled:opacity-45 whitespace-nowrap"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              Sign out
                            </button>

                            {!isSelf && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => toggleBan(u)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border ng-border text-xs font-semibold disabled:opacity-45 whitespace-nowrap"
                                style={{
                                  color: u.isBanned ? 'var(--ng-ok)' : 'var(--ng-danger)',
                                }}
                              >
                                {u.isBanned ? (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Unban
                                  </>
                                ) : (
                                  <>
                                    <Ban className="w-3.5 h-3.5" />
                                    Restrict
                                  </>
                                )}
                              </button>
                            )}

                            {!isSelf &&
                              (confirmingDelete ? (
                                <span className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => deleteUser(u)}
                                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-45 whitespace-nowrap"
                                    style={{ backgroundColor: 'var(--ng-danger)' }}
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-2 py-1.5 rounded-lg border ng-border text-xs font-semibold ng-muted"
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteId(u.id)}
                                  aria-label={`Delete @${u.username}`}
                                  title="Delete account"
                                  className="p-1.5 rounded-lg border ng-border disabled:opacity-45"
                                  style={{ color: 'var(--ng-danger)' }}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredUsers.length === 0 && (
                <p className="text-xs ng-muted text-center py-8">
                  No users matched "{userSearch}".
                </p>
              )}
            </div>
          </div>
        )}

        {tab === 'content' && (
          <div className="space-y-6">
            <h1 className="font-display text-2xl font-bold">Content Moderation</h1>

            <section className="space-y-3">
              <h2 className="text-sm font-semibold ng-muted">Posts & Insights ({posts.length})</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {posts.map((p) => (
                  <div key={p.id} className="ng-surface border rounded-2xl overflow-hidden flex flex-col">
                    <div className="aspect-[4/3] bg-black/10">
                      <MediaFrame src={p.mediaUrl} kind={p.mediaKind} alt={p.caption} controls={false} />
                    </div>
                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                      <div className="space-y-1">
                        <div className="text-xs font-semibold">
                          @{p.username} · <span className="ng-muted">{p.postType === 'insight' ? 'Insight' : 'Post'}</span>
                        </div>
                        <p className="text-xs ng-muted line-clamp-2">{p.caption || 'No caption'}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => deletePost(p.id)}
                        className="w-full py-2 rounded-xl border ng-border text-xs font-semibold flex items-center justify-center gap-1.5"
                        style={{ color: 'var(--ng-danger)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete {p.postType === 'insight' ? 'Insight' : 'Post'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-semibold ng-muted">Chronicles ({chronicles.length})</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {chronicles.map((c) => (
                  <div key={c.id} className="ng-surface border rounded-2xl p-3.5 flex items-center gap-3">
                    <div className="w-16 h-16 rounded-xl overflow-hidden shrink-0 bg-black/10">
                      <MediaFrame src={c.mediaUrl} kind={c.mediaKind} alt={c.caption} controls={false} />
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="text-xs font-semibold truncate">@{c.username}</div>
                      <p className="text-xs ng-muted truncate">{c.caption || 'No caption'}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteChronicle(c.id)}
                      aria-label="Delete Chronicle"
                      className="p-2 rounded-lg border ng-border shrink-0"
                      style={{ color: 'var(--ng-danger)' }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {tab === 'logs' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="font-display text-2xl font-bold">System & Activity Logs</h1>
              <div className="flex items-center gap-2">
                <select
                  value={logCategory}
                  onChange={(e) => setLogCategory(e.target.value)}
                  className="px-3 py-2 rounded-xl border ng-border ng-surface text-xs font-medium outline-none"
                  style={{ color: 'var(--ng-text)' }}
                >
                  <option value="all">All Categories</option>
                  <option value="auth">Auth</option>
                  <option value="otp">OTP</option>
                  <option value="content">Content</option>
                  <option value="social">Social</option>
                  <option value="message">Messages</option>
                  <option value="admin">Admin</option>
                  <option value="system">System</option>
                </select>
                <select
                  value={logLevel}
                  onChange={(e) => setLogLevel(e.target.value)}
                  className="px-3 py-2 rounded-xl border ng-border ng-surface text-xs font-medium outline-none"
                  style={{ color: 'var(--ng-text)' }}
                >
                  <option value="all">All Levels</option>
                  <option value="info">Info</option>
                  <option value="warning">Warning</option>
                  <option value="error">Error</option>
                </select>
              </div>
            </div>

            <div className="ng-surface border rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[740px]">
                <thead className="border-b ng-border ng-muted">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Timestamp</th>
                    <th className="py-3 px-4 font-semibold">Level</th>
                    <th className="py-3 px-4 font-semibold">Category</th>
                    <th className="py-3 px-4 font-semibold">Action</th>
                    <th className="py-3 px-4 font-semibold">Actor</th>
                    <th className="py-3 px-4 font-semibold">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--ng-border)' }}>
                  {logs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 px-4 font-mono-num ng-muted whitespace-nowrap">
                        {formatExactTimestamp(log.createdAt)}
                      </td>
                      <td className="py-2.5 px-4 font-semibold whitespace-nowrap">
                        <span
                          style={{
                            color:
                              log.level === 'error'
                                ? 'var(--ng-danger)'
                                : log.level === 'warning'
                                  ? 'var(--ng-warn)'
                                  : 'var(--ng-ok)',
                          }}
                        >
                          {log.level}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 ng-muted">{log.category}</td>
                      <td className="py-2.5 px-4 font-medium">{log.action}</td>
                      <td className="py-2.5 px-4 ng-muted">{log.actorUsername || '—'}</td>
                      <td className="py-2.5 px-4 ng-muted max-w-xs truncate">
                        {log.targetLabel ? `[${log.targetLabel}] ` : ''}
                        {log.details}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'updates' && (
          <div className="space-y-4 max-w-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="font-display text-2xl font-bold">App Updates</h1>
                <p className="text-xs ng-muted mt-0.5">
                  Publish a new version link and message. Signed-in users see a compact popup with an X button to dismiss or open the download link.
                </p>
              </div>
              {updatePublished && updateVersion && (
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                  Live: v{updateVersion}
                </span>
              )}
            </div>

            {updateNotice && (
              <div
                className="px-4 py-2.5 rounded-xl border text-xs font-medium"
                style={{
                  borderColor: updateNotice.type === 'ok' ? 'var(--ng-ok)' : 'var(--ng-danger)',
                  color: updateNotice.type === 'ok' ? 'var(--ng-ok)' : 'var(--ng-danger)',
                  backgroundColor: 'var(--ng-surface)',
                }}
              >
                {updateNotice.text}
              </div>
            )}

            <form onSubmit={(e) => void handleSaveAppUpdate(e)} className="ng-surface border ng-border rounded-2xl p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1.5 block">
                  <span className="text-xs font-semibold ng-muted">App version</span>
                  <input
                    type="text"
                    value={updateVersion}
                    onChange={(e) => setUpdateVersion(e.target.value)}
                    placeholder="e.g. 2.4.0"
                    maxLength={40}
                    className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
                    style={{ color: 'var(--ng-text)' }}
                  />
                </label>

                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt self-end">
                  <div>
                    <div className="text-xs font-semibold">Publish to users</div>
                    <div className="text-[11px] ng-muted">Show popup on app load</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={updatePublished}
                    onClick={() => setUpdatePublished((v) => !v)}
                    className="w-11 h-6 rounded-full p-0.5 transition-colors flex items-center"
                    style={{
                      backgroundColor: updatePublished ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                      justifyContent: updatePublished ? 'flex-end' : 'flex-start',
                    }}
                  >
                    <span className="w-5 h-5 rounded-full bg-white shadow" />
                  </button>
                </div>
              </div>

              <label className="space-y-1.5 block">
                <span className="text-xs font-semibold ng-muted">Download / update link (https://...)</span>
                <input
                  type="url"
                  value={updateUrl}
                  onChange={(e) => setUpdateUrl(e.target.value)}
                  placeholder="https://example.com/nanogram-latest.apk"
                  maxLength={500}
                  className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none"
                  style={{ color: 'var(--ng-text)' }}
                />
              </label>

              <label className="space-y-1.5 block">
                <span className="text-xs font-semibold ng-muted">Update message</span>
                <textarea
                  value={updateMessage}
                  onChange={(e) => setUpdateMessage(e.target.value)}
                  rows={3}
                  maxLength={500}
                  placeholder="What's new in this release? e.g. Faster low-data feed, screen livestreaming, and quick notification replies."
                  className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none resize-none"
                  style={{ color: 'var(--ng-text)' }}
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-[11px] ng-muted">
                  {updateUpdatedAt ? `Last updated ${formatExactTimestamp(updateUpdatedAt)}` : 'Not published yet'}
                </span>
                <div className="flex items-center gap-2">
                  {updateUrl.trim() && (
                    <a
                      href={updateUrl.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border ng-border text-xs font-semibold hover:opacity-85"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Test link
                    </a>
                  )}
                  <button
                    type="submit"
                    disabled={updateBusy}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold ng-btn-primary disabled:opacity-50"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    <span>{updateBusy ? 'Saving...' : updatePublished ? 'Publish update' : 'Save draft'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}

        {tab === 'notify' && (
          <div className="space-y-5 max-w-2xl">
            <div>
              <h1 className="font-display text-2xl font-bold">Send Official Nanogram Notification</h1>
              <p className="text-sm ng-muted">
                Send policy warnings, login security alerts, or announcements directly to a user or everyone. Recipients always see it as sent from <strong className="text-current">Nanogram</strong> — never your personal account.
              </p>
            </div>

            {notifyNotice && (
              <div
                className="px-4 py-3 rounded-xl border text-sm font-medium"
                style={{
                  backgroundColor: notifyNotice.type === 'ok' ? 'var(--ng-ok-bg)' : 'var(--ng-danger-bg)',
                  color: notifyNotice.type === 'ok' ? 'var(--ng-ok)' : 'var(--ng-danger)',
                  borderColor: notifyNotice.type === 'ok' ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)',
                }}
              >
                {notifyNotice.text}
              </div>
            )}

            <form
              onSubmit={async (e: FormEvent) => {
                e.preventDefault();
                setNotifyNotice(null);
                if (notifyMode === 'single' && !notifyTargetId) {
                  setNotifyNotice({ type: 'error', text: 'Select a recipient user first.' });
                  return;
                }
                if (notifyMode === 'multiple' && notifySelectedIds.length === 0) {
                  setNotifyNotice({ type: 'error', text: 'Check at least one user to notify.' });
                  return;
                }
                if (!notifyTitle.trim() || notifyMessage.trim().length < 4) {
                  setNotifyNotice({ type: 'error', text: 'Enter both a title and a clear message.' });
                  return;
                }
                setNotifyBusy(true);
                try {
                  const res = await apiRequest<{ ok: boolean; delivered: number; targetLabel: string }>(
                    '/api/admin/notifications/send',
                    {
                      method: 'POST',
                      useAdminToken: true,
                      body: {
                        mode: notifyMode,
                        targetUserId: notifyMode === 'single' ? Number(notifyTargetId) : undefined,
                        targetUserIds: notifyMode === 'multiple' ? notifySelectedIds : undefined,
                        category: notifyCategory,
                        title: notifyTitle.trim(),
                        message: notifyMessage.trim(),
                      },
                    }
                  );
                  setNotifyMessage('');
                  if (notifyMode === 'multiple') setNotifySelectedIds([]);
                  setNotifyNotice({
                    type: 'ok',
                    text: `Official Nanogram notification sent to ${res.targetLabel} (${res.delivered} delivered).`,
                  });
                } catch (err) {
                  setNotifyNotice({
                    type: 'error',
                    text: (err as Error).message || 'Could not send notification.',
                  });
                } finally {
                  setNotifyBusy(false);
                }
              }}
              className="ng-surface border rounded-2xl p-5 space-y-4"
              style={{ borderColor: 'var(--ng-border)' }}
            >
              {/* Recipient Mode Toggle */}
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider ng-muted">Recipient</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setNotifyMode('single')}
                    className={`py-2.5 px-2.5 rounded-xl text-xs font-bold border transition-colors ${
                      notifyMode === 'single'
                        ? 'bg-[#4f6ef7] text-white border-transparent'
                        : 'ng-surface-alt ng-border ng-muted'
                    }`}
                  >
                    One user
                  </button>
                  <button
                    type="button"
                    onClick={() => setNotifyMode('multiple')}
                    className={`py-2.5 px-2.5 rounded-xl text-xs font-bold border transition-colors ${
                      notifyMode === 'multiple'
                        ? 'bg-[#4f6ef7] text-white border-transparent'
                        : 'ng-surface-alt ng-border ng-muted'
                    }`}
                  >
                    Select many{notifySelectedIds.length > 0 ? ` (${notifySelectedIds.length})` : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNotifyMode('broadcast')}
                    className={`py-2.5 px-2.5 rounded-xl text-xs font-bold border transition-colors ${
                      notifyMode === 'broadcast'
                        ? 'bg-[#4f6ef7] text-white border-transparent'
                        : 'ng-surface-alt ng-border ng-muted'
                    }`}
                  >
                    All ({users.filter((u) => !u.isBanned).length})
                  </button>
                </div>
              </div>

              {notifyMode === 'single' && (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={notifyUserQuery}
                    onChange={(e) => setNotifyUserQuery(e.target.value)}
                    placeholder="Filter users by @username or name..."
                    className="w-full px-3.5 py-2.5 rounded-xl ng-surface-alt border text-sm outline-none"
                    style={{ borderColor: 'var(--ng-border)' }}
                  />
                  <select
                    value={notifyTargetId}
                    onChange={(e) => setNotifyTargetId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl ng-surface-alt border text-sm outline-none"
                    style={{ borderColor: 'var(--ng-border)' }}
                  >
                    <option value="">Choose a user...</option>
                    {users
                      .filter((u) => {
                        const q = notifyUserQuery.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          u.username.toLowerCase().includes(q) ||
                          u.displayName.toLowerCase().includes(q)
                        );
                      })
                      .map((u) => (
                        <option key={u.id} value={String(u.id)}>
                          @{u.username} — {u.displayName}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              {notifyMode === 'multiple' && (() => {
                const q = notifyUserQuery.trim().toLowerCase();
                const visibleUsers = users.filter((u) =>
                  !q
                    ? true
                    : u.username.toLowerCase().includes(q) || u.displayName.toLowerCase().includes(q)
                );
                return (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={notifyUserQuery}
                        onChange={(e) => setNotifyUserQuery(e.target.value)}
                        placeholder="Search users to check..."
                        className="flex-1 px-3.5 py-2 rounded-xl ng-surface-alt border text-sm outline-none"
                        style={{ borderColor: 'var(--ng-border)' }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const merged = Array.from(
                            new Set([...notifySelectedIds, ...visibleUsers.map((u) => u.id)])
                          );
                          setNotifySelectedIds(merged);
                        }}
                        className="px-2.5 py-2 rounded-xl text-[11px] font-semibold ng-surface-alt border ng-border whitespace-nowrap"
                      >
                        Select visible
                      </button>
                      {notifySelectedIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setNotifySelectedIds([])}
                          className="px-2.5 py-2 rounded-xl text-[11px] font-semibold text-rose-400 ng-surface-alt border ng-border whitespace-nowrap"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div
                      className="max-h-56 overflow-y-auto rounded-xl border divide-y ng-surface-alt"
                      style={{ borderColor: 'var(--ng-border)' }}
                    >
                      {visibleUsers.length === 0 ? (
                        <p className="py-6 text-center text-xs ng-muted">No matching users.</p>
                      ) : (
                        visibleUsers.map((u) => {
                          const checked = notifySelectedIds.includes(u.id);
                          return (
                            <label
                              key={u.id}
                              className="flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setNotifySelectedIds((prev) =>
                                    prev.includes(u.id)
                                      ? prev.filter((id) => id !== u.id)
                                      : [...prev, u.id]
                                  )
                                }
                                className="w-4 h-4 accent-[#4f6ef7] rounded"
                              />
                              <Avatar src={u.avatarUrl} name={u.displayName} size="xs" />
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold truncate flex items-center gap-1">
                                  <span>{u.displayName}</span>
                                  {u.hasBadge && <VerifiedBadge size="xs" />}
                                </div>
                                <div className="text-[11px] ng-muted truncate">@{u.username}</div>
                              </div>
                              {u.isBanned && (
                                <span className="text-[10px] font-semibold text-rose-400">Banned</span>
                              )}
                            </label>
                          );
                        })
                      )}
                    </div>
                    <p className="text-[11px] ng-muted">
                      {notifySelectedIds.length === 0
                        ? 'Check the users you want to notify.'
                        : `${notifySelectedIds.length} ${notifySelectedIds.length === 1 ? 'user' : 'users'} selected.`}
                    </p>
                  </div>
                );
              })()}

              {/* Quick Preset Templates */}
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider ng-muted">Quick presets</label>
                <div className="flex flex-wrap gap-2">
                  {[
                    {
                      category: 'warning' as const,
                      label: 'Policy Warning',
                      title: 'Policy Warning',
                      body: 'Your recent activity violated Nanogram community guidelines. Please review our policy to avoid account restrictions.',
                    },
                    {
                      category: 'security' as const,
                      label: 'New Login Alert',
                      title: 'Security Alert',
                      body: 'A new login was detected on your Nanogram account. If this was not you, change your password right away in Settings.',
                    },
                    {
                      category: 'account' as const,
                      label: 'Account Notice',
                      title: 'Account Notice',
                      body: 'We have an important update regarding your Nanogram account. Please check your profile settings.',
                    },
                    {
                      category: 'announcement' as const,
                      label: 'Announcement',
                      title: 'Community Update',
                      body: 'Thank you for being part of Nanogram! Check out the latest improvements in the app.',
                    },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setNotifyCategory(preset.category);
                        setNotifyTitle(preset.title);
                        setNotifyMessage(preset.body);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                        notifyCategory === preset.category
                          ? 'bg-[#4f6ef7]/15 border-[#4f6ef7] text-[#5b9bff]'
                          : 'ng-surface-alt ng-border ng-muted hover:opacity-100'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Title Input */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider ng-muted">Alert title</label>
                <input
                  type="text"
                  maxLength={100}
                  value={notifyTitle}
                  onChange={(e) => setNotifyTitle(e.target.value)}
                  placeholder="e.g. Policy Warning or Security Alert"
                  className="w-full px-3.5 py-2.5 rounded-xl ng-surface-alt border text-sm outline-none"
                  style={{ borderColor: 'var(--ng-border)' }}
                />
              </div>

              {/* Message Input */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider ng-muted">Message</label>
                  <span className="text-[11px] ng-muted font-mono-num">{notifyMessage.length}/240</span>
                </div>
                <textarea
                  rows={4}
                  maxLength={240}
                  value={notifyMessage}
                  onChange={(e) => setNotifyMessage(e.target.value)}
                  placeholder="Write the official message the user will receive from Nanogram..."
                  className="w-full px-3.5 py-2.5 rounded-xl ng-surface-alt border text-sm outline-none resize-none"
                  style={{ borderColor: 'var(--ng-border)' }}
                />
              </div>

              {/* Live Preview */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider ng-muted">Recipient preview</label>
                <div
                  className="flex items-center gap-3 p-3.5 rounded-xl border bg-[#0095f6]/[0.05] dark:bg-[#5b9bff]/[0.07]"
                  style={{ borderColor: 'var(--ng-border)' }}
                >
                  <span className="w-10 h-10 rounded-full bg-gradient-to-br from-[#5b9bff] via-[#a855f7] to-[#ec4899] flex items-center justify-center text-white font-display font-extrabold text-sm shrink-0">
                    N
                  </span>
                  <div className="min-w-0 flex-1 text-[13px] leading-snug">
                    <span className="font-bold mr-1 inline-flex items-center gap-0.5">
                      <span>Nanogram</span>
                      <VerifiedBadge size="xs" />
                    </span>
                    <span className="font-semibold mr-1">{notifyTitle.trim() || 'Notice'}:</span>
                    <span className="opacity-90">
                      {notifyMessage.trim() || 'Your message preview will appear here.'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={notifyBusy}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold ng-btn-primary disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{notifyBusy ? 'Sending...' : 'Send as Nanogram'}</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {tab === 'reports' && (
          <div className="space-y-4">
            <div>
              <h1 className="font-display text-2xl font-bold">Account reports</h1>
              <p className="text-sm ng-muted">Review member reports. Dismissing a report does not automatically block or restrict an account.</p>
            </div>
            <div className="ng-surface border rounded-2xl divide-y" style={{ borderColor: 'var(--ng-border)' }}>
              {reports.length === 0 ? (
                <p className="text-sm ng-muted text-center py-10">No account reports.</p>
              ) : (
                reports.map((report) => (
                  <div key={report.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="text-sm font-semibold">
                        @{report.target.username} · {report.reason.replaceAll('_', ' ')}
                      </div>
                      <div className="text-xs ng-muted">
                        Reported by @{report.reporterUsername} · {formatExactTimestamp(report.createdAt)} · {report.status}
                      </div>
                    </div>
                    {report.status === 'open' && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busyUserId === report.target.id}
                          onClick={() => resolveReport(report, 'reviewed')}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold ng-btn-primary disabled:opacity-50"
                        >
                          Mark reviewed
                        </button>
                        <button
                          type="button"
                          disabled={busyUserId === report.target.id}
                          onClick={() => resolveReport(report, 'dismissed')}
                          className="px-3 py-1.5 rounded-lg border ng-border text-xs font-semibold disabled:opacity-50"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'resets' && (
          <div className="space-y-4">
            <div>
              <h1 className="font-display text-2xl font-bold">Password Reset Requests</h1>
              <p className="text-sm ng-muted">
                For user safety, existing passwords are encrypted and never readable. Generate a one-time temporary password to email back to any verified user.
              </p>
            </div>

            <div className="ng-surface border rounded-2xl overflow-hidden divide-y" style={{ borderColor: 'var(--ng-border)' }}>
              {resetRequests.length === 0 ? (
                <div className="p-10 text-center text-sm ng-muted">
                  No password reset requests yet.
                </div>
              ) : (
                resetRequests.map((reqItem) => (
                  <div key={reqItem.id} className="p-4 flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold">{reqItem.contactEmail}</span>
                        <span
                          className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
                          style={{
                            backgroundColor: reqItem.status === 'pending' ? 'var(--ng-warn-bg)' : 'var(--ng-ok-bg)',
                            color: reqItem.status === 'pending' ? 'var(--ng-warn)' : 'var(--ng-ok)',
                          }}
                        >
                          {reqItem.status === 'pending' ? 'Pending' : 'Resolved'}
                        </span>
                      </div>
                      <div className="text-xs ng-muted">
                        Entered identifier: <span className="font-mono-num">{reqItem.identifier}</span>
                        {reqItem.matchedUser ? ` · Matched account: @${reqItem.matchedUser.username}` : ' · No matching account found'}
                      </div>
                      {reqItem.note && <p className="text-xs ng-muted">Note: {reqItem.note}</p>}
                      <div className="text-[11px] ng-muted font-mono-num">
                        {formatExactTimestamp(reqItem.createdAt)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {reqItem.matchedUser && (
                        <button
                          type="button"
                          onClick={() =>
                            openResetModal({
                              id: reqItem.matchedUser!.id,
                              username: reqItem.matchedUser!.username,
                              email: reqItem.contactEmail || reqItem.matchedUser!.email,
                            })
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold ng-btn-primary"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Reset Password
                        </button>
                      )}
                      <a
                        href={`mailto:${reqItem.contactEmail}?subject=${encodeURIComponent('Your Nanogram Password Help')}`}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border ng-border text-xs font-semibold"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Email
                      </a>
                      {reqItem.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => handleResolveResetRequest(reqItem.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border ng-border text-xs font-semibold ng-muted"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Mark Resolved
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'backup' && (
          <div className="space-y-5">
            <div>
              <h1 className="font-display text-2xl font-bold">Account Backup & Persistence</h1>
              <p className="text-sm ng-muted">
                Protect member accounts, verified badges, posts, chronicles, comments, and messages across app updates and redeploys.
              </p>
            </div>

            {storageInfo && (
              <div
                className="rounded-2xl border p-4 space-y-1.5 text-sm"
                style={{
                  borderColor: 'var(--ng-border)',
                  backgroundColor: storageInfo.isCustomPersistentPath ? 'var(--ng-ok-bg)' : 'var(--ng-warn-bg)',
                  color: storageInfo.isCustomPersistentPath ? 'var(--ng-ok)' : 'var(--ng-warn)',
                }}
              >
                <div className="font-bold">
                  {storageInfo.isCustomPersistentPath
                    ? 'Persistent disk path detected'
                    : 'Temporary container storage active'}
                </div>
                <p className="text-xs leading-relaxed">
                  {storageInfo.isCustomPersistentPath
                    ? 'Your database and uploads are stored outside the app build folder so updates keep accounts safe.'
                    : 'On free hosting tiers (like Render Free), every redeploy wipes the local disk. Download a backup below before updating—and restore it right after—or attach a Persistent Disk mounted at /var/data with DATABASE_PATH=/var/data/nanogram.db and UPLOADS_DIR=/var/data/uploads.'}
                </p>
              </div>
            )}

            {backupNotice && (
              <div
                className="text-xs font-medium px-4 py-2.5 rounded-xl border ng-border"
                style={{
                  backgroundColor: backupNotice.type === 'error' ? 'var(--ng-danger-bg)' : 'var(--ng-ok-bg)',
                  color: backupNotice.type === 'error' ? 'var(--ng-danger)' : 'var(--ng-ok)',
                }}
              >
                {backupNotice.text}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="ng-surface border rounded-2xl p-5 space-y-3">
                <div className="flex items-center gap-2 font-semibold">
                  <Download className="w-4 h-4" />
                  Export Backup
                </div>
                <p className="text-xs ng-muted leading-relaxed">
                  Saves all user accounts (including their encrypted login hashes and verified badges), posts, chronicles, comments, reactions, messages, and reset requests to a JSON file.
                </p>
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={handleDownloadBackup}
                  className="w-full py-2.5 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-50 min-h-[44px]"
                >
                  {backupBusy ? 'Preparing backup...' : 'Download Backup (.json)'}
                </button>
              </div>

              <div className="ng-surface border rounded-2xl p-5 space-y-3">
                <div className="flex items-center gap-2 font-semibold">
                  <Upload className="w-4 h-4" />
                  Restore Backup
                </div>
                <p className="text-xs ng-muted leading-relaxed">
                  Upload a previously downloaded Nanogram backup file to restore missing accounts and content safely without overwriting your owner admin login.
                </p>
                <label className="w-full py-2.5 rounded-xl border ng-border text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer hover:opacity-80 min-h-[44px]">
                  <Upload className="w-4 h-4" />
                  <span>{restoreBusy ? 'Restoring...' : 'Choose Backup File (.json)'}</span>
                  <input
                    type="file"
                    accept="application/json,.json"
                    disabled={restoreBusy}
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      e.target.value = '';
                      handleRestoreFile(f);
                    }}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="ng-surface border rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 font-semibold">
                    <Cloud className="w-4 h-4" style={{ color: 'var(--ng-brand-blue)' }} />
                    Cloud SQL PostgreSQL Snapshots
                  </div>
                  <p className="text-xs ng-muted">
                    Trigger an immediate permanent backup snapshot of all Nanogram tables to Cloud SQL for PostgreSQL.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={() => void handleSaveCloudSnapshot()}
                  className="px-4 py-2 rounded-xl text-xs font-semibold ng-btn-primary disabled:opacity-50 min-h-[40px]"
                >
                  {cloudBusy ? 'Syncing...' : 'Sync Cloud SQL Now'}
                </button>
              </div>

              {cloudNotice && (
                <div
                  className="text-xs font-medium px-3.5 py-2 rounded-xl border ng-border"
                  style={{
                    backgroundColor: cloudNotice.type === 'error' ? 'var(--ng-danger-bg)' : 'var(--ng-ok-bg)',
                    color: cloudNotice.type === 'error' ? 'var(--ng-danger)' : 'var(--ng-ok)',
                  }}
                >
                  {cloudNotice.text}
                </div>
              )}
            </div>

            <div className="ng-surface border rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 font-semibold">
                    <Database className="w-4 h-4" style={{ color: 'var(--ng-brand-blue)' }} />
                    MEGA Cloud Media Storage
                  </div>
                  <p className="text-xs ng-muted">
                    Store Chronicles, songs, posts, insights, avatars, and chat media in your MEGA drive without editing Render environment variables. Credentials are verified live and encrypted on the server.
                  </p>
                </div>

                {megaStatus?.configured && megaStatus.source === 'admin' && (
                  <button
                    type="button"
                    disabled={megaBusy}
                    onClick={() => void handleClearMegaConfig()}
                    className="px-3.5 py-2 rounded-xl border ng-border text-xs font-semibold disabled:opacity-50 min-h-[38px]"
                  >
                    Disconnect MEGA
                  </button>
                )}
              </div>

              {megaStatus?.configured && (
                <div
                  className="text-xs font-medium px-3.5 py-2.5 rounded-xl border ng-border flex flex-wrap items-center justify-between gap-2"
                  style={{
                    backgroundColor: megaStatus.healthy === false ? 'var(--ng-danger-bg)' : 'var(--ng-ok-bg)',
                    color: megaStatus.healthy === false ? 'var(--ng-danger)' : 'var(--ng-ok)',
                  }}
                >
                  <span>
                    {megaStatus.healthy === false
                      ? `MEGA sign-in failed (${megaStatus.emailMasked || 'MEGA'}): ${megaStatus.lastError || 'Using local file fallback.'}`
                      : (
                        <>
                          Connected to {megaStatus.emailMasked || 'MEGA'} · Folder: <strong>{megaStatus.folder}</strong>
                        </>
                      )}
                  </span>
                  <span className="opacity-80">
                    {megaStatus.source === 'env' ? 'Configured via environment variable' : 'Saved securely in Admin Panel'}
                  </span>
                </div>
              )}

              {megaNotice && (
                <div
                  className="text-xs font-medium px-3.5 py-2 rounded-xl border ng-border"
                  style={{
                    backgroundColor: megaNotice.type === 'error' ? 'var(--ng-danger-bg)' : 'var(--ng-ok-bg)',
                    color: megaNotice.type === 'error' ? 'var(--ng-danger)' : 'var(--ng-ok)',
                  }}
                >
                  {megaNotice.text}
                </div>
              )}

              {(megaStatus?.source !== 'env' || megaStatus?.healthy === false) && (
                <form onSubmit={(e) => void handleSaveMegaConfig(e)} className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold ng-muted">MEGA Email</label>
                    <input
                      type="email"
                      required
                      value={megaEmail}
                      onChange={(e) => setMegaEmail(e.target.value)}
                      placeholder="you@example.com"
                      autoComplete="off"
                      className="w-full px-3 py-2.5 rounded-xl border ng-input text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold ng-muted">MEGA Password</label>
                    <input
                      type="password"
                      required
                      value={megaPassword}
                      onChange={(e) => setMegaPassword(e.target.value)}
                      placeholder="Enter MEGA password"
                      autoComplete="new-password"
                      className="w-full px-3 py-2.5 rounded-xl border ng-input text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold ng-muted">Folder Name</label>
                    <input
                      type="text"
                      value={megaFolder}
                      onChange={(e) => setMegaFolder(e.target.value)}
                      placeholder="Nanogram"
                      maxLength={40}
                      className="w-full px-3 py-2.5 rounded-xl border ng-input text-sm"
                    />
                  </div>
                  <div className="md:col-span-3 flex items-center gap-3">
                    <button
                      type="submit"
                      disabled={megaBusy}
                      className="px-4 py-2.5 rounded-xl text-xs font-semibold ng-btn-primary disabled:opacity-50 min-h-[40px]"
                    >
                      {megaBusy ? 'Verifying & saving...' : 'Connect & Save MEGA'}
                    </button>
                    <span className="text-[11px] ng-muted">
                      Your password is never shown back or sent to visitors.
                    </span>
                  </div>
                </form>
              )}

              <div className="border-t pt-4 space-y-3" style={{ borderColor: 'var(--ng-border)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Lock className="w-4 h-4" style={{ color: 'var(--ng-brand-blue)' }} />
                      Encrypted Database Backups on MEGA
                    </div>
                    <p className="text-xs ng-muted">
                      Stores an AES-256-GCM encrypted snapshot of all accounts, posts, chronicles, and messages in MEGA{' '}
                      <strong>{megaStatus?.folder || 'Nanogram'}/backups/</strong>. Keep your passphrase safe to restore after a redeploy.
                    </p>
                  </div>
                  {cloudBackupStatus?.mega.storageConnected && (
                    <button
                      type="button"
                      disabled={megaBackupBusy}
                      onClick={() => void handleToggleMegaAutoBackup()}
                      className="px-3 py-1.5 rounded-xl border ng-border text-xs font-semibold disabled:opacity-50"
                    >
                      {cloudBackupStatus.mega.autoBackupEnabled ? 'Auto-backup: ON (6h)' : 'Auto-backup: OFF'}
                    </button>
                  )}
                </div>

                {cloudBackupStatus?.mega.lastBackupAt && cloudBackupStatus.mega.lastSummary && (
                  <div className="text-[11px] ng-muted font-mono-num">
                    Last MEGA backup: {formatExactTimestamp(cloudBackupStatus.mega.lastBackupAt)} ·{' '}
                    {cloudBackupStatus.mega.lastSummary.users} users · {cloudBackupStatus.mega.lastSummary.posts} posts ·{' '}
                    {cloudBackupStatus.mega.lastSummary.messages} messages
                  </div>
                )}

                {megaBackupNotice && (
                  <div
                    className="text-xs font-medium px-3.5 py-2 rounded-xl border ng-border"
                    style={{
                      backgroundColor: megaBackupNotice.type === 'error' ? 'var(--ng-danger-bg)' : 'var(--ng-ok-bg)',
                      color: megaBackupNotice.type === 'error' ? 'var(--ng-danger)' : 'var(--ng-ok)',
                    }}
                  >
                    {megaBackupNotice.text}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="password"
                    value={megaBackupPassphrase}
                    onChange={(e) => setMegaBackupPassphrase(e.target.value)}
                    placeholder={
                      cloudBackupStatus?.hasSavedPassphrase
                        ? 'Passphrase saved (leave blank to reuse, or enter new)'
                        : 'Set encryption passphrase (min 8 characters)'
                    }
                    autoComplete="new-password"
                    className="flex-1 px-3 py-2.5 rounded-xl border ng-input text-sm"
                  />
                  <button
                    type="button"
                    disabled={megaBackupBusy || !megaStatus?.configured}
                    onClick={() => void handleSaveMegaEncryptedBackup()}
                    className="px-4 py-2.5 rounded-xl text-xs font-semibold ng-btn-primary disabled:opacity-50 min-h-[42px] whitespace-nowrap"
                  >
                    {megaBackupBusy ? 'Working...' : 'Save DB to MEGA'}
                  </button>
                  <button
                    type="button"
                    disabled={megaBackupBusy || !megaStatus?.configured}
                    onClick={() => void handleRestoreMegaEncryptedBackup()}
                    className="px-4 py-2.5 rounded-xl border ng-border text-xs font-semibold disabled:opacity-50 min-h-[42px] whitespace-nowrap"
                  >
                    Restore from MEGA
                  </button>
                </div>
              </div>
            </div>

            <div className="ng-surface border rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 font-semibold">
                    <Shield className="w-4 h-4" style={{ color: 'var(--ng-brand-blue)' }} />
                    Private GitHub Encrypted Snapshots
                  </div>
                  <p className="text-xs ng-muted">
                    Save AES-256-GCM encrypted database snapshots to a <strong>private</strong> GitHub repository without editing Render variables. Public repositories are automatically blocked, and plain-text user data is never pushed.
                  </p>
                </div>

                {cloudBackupStatus?.github.configured && (
                  <button
                    type="button"
                    disabled={ghBusy}
                    onClick={() => void handleClearGithubConfig()}
                    className="px-3.5 py-2 rounded-xl border ng-border text-xs font-semibold disabled:opacity-50 min-h-[38px]"
                  >
                    Disconnect
                  </button>
                )}
              </div>

              {cloudBackupStatus?.github.configured && (
                <div
                  className="text-xs font-medium px-3.5 py-2.5 rounded-xl border ng-border flex flex-wrap items-center justify-between gap-2"
                  style={{ backgroundColor: 'var(--ng-ok-bg)', color: 'var(--ng-ok)' }}
                >
                  <span>
                    Connected private repo: <strong>{cloudBackupStatus.github.repo}</strong> ({cloudBackupStatus.github.branch}) ·{' '}
                    <span className="font-mono">{cloudBackupStatus.github.filePath}</span>
                  </span>
                  {cloudBackupStatus.github.lastBackupAt && cloudBackupStatus.github.lastSummary && (
                    <span className="font-mono-num opacity-90">
                      Last pushed {formatExactTimestamp(cloudBackupStatus.github.lastBackupAt)} ({cloudBackupStatus.github.lastSummary.users} users)
                    </span>
                  )}
                </div>
              )}

              {ghNotice && (
                <div
                  className="text-xs font-medium px-3.5 py-2 rounded-xl border ng-border"
                  style={{
                    backgroundColor: ghNotice.type === 'error' ? 'var(--ng-danger-bg)' : 'var(--ng-ok-bg)',
                    color: ghNotice.type === 'error' ? 'var(--ng-danger)' : 'var(--ng-ok)',
                  }}
                >
                  {ghNotice.text}
                </div>
              )}

              <form onSubmit={(e) => void handleSaveGithubConfig(e)} className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold ng-muted">Private Repository (owner/repo)</label>
                  <input
                    type="text"
                    required
                    value={ghRepo}
                    onChange={(e) => setGhRepo(e.target.value)}
                    placeholder="arnold6001/nanogram-backups"
                    autoComplete="off"
                    className="w-full px-3 py-2.5 rounded-xl border ng-input text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold ng-muted">Branch</label>
                    <input
                      type="text"
                      value={ghBranch}
                      onChange={(e) => setGhBranch(e.target.value)}
                      placeholder="main"
                      autoComplete="off"
                      className="w-full px-3 py-2.5 rounded-xl border ng-input text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold ng-muted">Snapshot Path</label>
                    <input
                      type="text"
                      value={ghFilePath}
                      onChange={(e) => setGhFilePath(e.target.value)}
                      placeholder="backups/nanogram-db.ngbak.json"
                      autoComplete="off"
                      className="w-full px-3 py-2.5 rounded-xl border ng-input text-sm"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold ng-muted">
                    GitHub Fine-Grained Token (Contents: Read & Write)
                  </label>
                  <input
                    type="password"
                    required={!cloudBackupStatus?.github.configured}
                    value={ghToken}
                    onChange={(e) => setGhToken(e.target.value)}
                    placeholder={
                      cloudBackupStatus?.github.configured
                        ? 'Token saved (paste new token only to replace)'
                        : 'github_pat_...'
                    }
                    autoComplete="new-password"
                    className="w-full px-3 py-2.5 rounded-xl border ng-input text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold ng-muted">
                    Backup Encryption Passphrase (min 8 chars)
                  </label>
                  <input
                    type="password"
                    value={ghPassphrase}
                    onChange={(e) => setGhPassphrase(e.target.value)}
                    placeholder={
                      cloudBackupStatus?.hasSavedPassphrase
                        ? 'Passphrase saved (leave blank to reuse)'
                        : 'Keep this safe to decrypt after redeploys'
                    }
                    autoComplete="new-password"
                    className="w-full px-3 py-2.5 rounded-xl border ng-input text-sm"
                  />
                </div>
                <div className="md:col-span-2 flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="submit"
                    disabled={ghBusy}
                    className="px-4 py-2.5 rounded-xl text-xs font-semibold border ng-border disabled:opacity-50 min-h-[40px]"
                  >
                    {ghBusy ? 'Checking repo...' : 'Verify & Connect Private Repo'}
                  </button>
                  <button
                    type="button"
                    disabled={ghBusy || !cloudBackupStatus?.github.configured}
                    onClick={() => void handlePushGithubSnapshot()}
                    className="px-4 py-2.5 rounded-xl text-xs font-semibold ng-btn-primary disabled:opacity-50 min-h-[40px]"
                  >
                    Push Encrypted Snapshot
                  </button>
                  <button
                    type="button"
                    disabled={ghBusy || !cloudBackupStatus?.github.configured}
                    onClick={() => void handleRestoreGithubSnapshot()}
                    className="px-4 py-2.5 rounded-xl text-xs font-semibold border ng-border disabled:opacity-50 min-h-[40px]"
                  >
                    Restore from GitHub
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {tab === 'badges' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold">Verified Badge Requests</h1>
                <p className="text-sm ng-muted">
                  Review M-Pesa confirmation messages and screenshots. Approving activates the blue badge for 30 days and sends a notification from <strong className="text-current">Nanogram</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadDashboard()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border ng-border text-xs font-semibold hover:opacity-85"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh
              </button>
            </div>

            {badgeNotice && (
              <div
                className="px-4 py-3 rounded-xl border text-sm font-medium"
                style={{
                  backgroundColor: badgeNotice.type === 'ok' ? 'var(--ng-ok-bg)' : 'var(--ng-danger-bg)',
                  color: badgeNotice.type === 'ok' ? 'var(--ng-ok)' : 'var(--ng-danger)',
                  borderColor: badgeNotice.type === 'ok' ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)',
                }}
              >
                {badgeNotice.text}
              </div>
            )}

            {badgeRequests.length === 0 ? (
              <div className="ng-surface border ng-border rounded-2xl p-8 text-center text-sm ng-muted">
                No verified badge purchase requests yet.
              </div>
            ) : (
              <div className="space-y-4">
                {badgeRequests.map((reqItem) => {
                  const busy = badgeBusyId === reqItem.id;
                  const statusColor =
                    reqItem.status === 'approved'
                      ? { bg: 'rgba(16,185,129,0.14)', fg: '#10B981', label: 'Approved' }
                      : reqItem.status === 'rejected'
                        ? { bg: 'rgba(239,68,68,0.14)', fg: '#EF4444', label: 'Declined' }
                        : { bg: 'rgba(245,158,11,0.14)', fg: '#F59E0B', label: 'Pending' };

                  return (
                    <div key={reqItem.id} className="ng-surface border ng-border rounded-2xl p-4 sm:p-5 space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar src={reqItem.avatarUrl} name={reqItem.displayName} size="md" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-sm truncate">{reqItem.displayName}</span>
                              {reqItem.hasBadge && <VerifiedBadge size="sm" />}
                              <span className="text-xs ng-muted">@{reqItem.username}</span>
                            </div>
                            <div className="text-[11px] ng-muted mt-0.5">
                              {reqItem.email}
                              {reqItem.phoneNumber ? ` · ${reqItem.phoneNumber}` : ''}
                              {' · '}
                              {formatExactTimestamp(reqItem.createdAt)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                          {(reqItem.quotedAmount || reqItem.selectedCurrency) && (
                            <span
                              className="text-[11px] font-semibold px-2.5 py-1 rounded-full font-mono-num border"
                              style={{
                                backgroundColor: 'rgba(0,212,255,0.12)',
                                borderColor: 'rgba(0,212,255,0.32)',
                                color: '#00D4FF',
                              }}
                              title="Quoted badge fee in user's selected currency"
                            >
                              {reqItem.quotedAmount || `$1.00 USD (${reqItem.selectedCurrency})`}
                            </span>
                          )}
                          <span
                            className="text-[11px] font-semibold px-2.5 py-1 rounded-full uppercase tracking-wide"
                            style={{ backgroundColor: statusColor.bg, color: statusColor.fg }}
                          >
                            {statusColor.label}
                          </span>
                          <span className="text-[11px] ng-muted uppercase font-mono-num">
                            {reqItem.paymentMethod}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-[1fr_200px] gap-4 items-start">
                        <div className="space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wide ng-muted">
                            M-Pesa confirmation message
                          </div>
                          <div className="p-3 rounded-xl ng-surface-alt border ng-border text-xs leading-relaxed whitespace-pre-wrap break-words">
                            {reqItem.confirmationMessage}
                          </div>
                          {reqItem.adminNote && reqItem.status !== 'pending' && (
                            <div className="text-xs ng-muted">
                              Sent note: <span className="text-current">{reqItem.adminNote}</span>
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => setPreviewScreenshot({ url: reqItem.screenshotUrl, username: reqItem.username })}
                          className="group relative rounded-xl overflow-hidden border ng-border bg-black/20 aspect-[4/3] w-full flex items-center justify-center hover:opacity-95"
                          title="Open full screenshot"
                        >
                          <img
                            src={reqItem.screenshotUrl}
                            alt={`M-Pesa screenshot from @${reqItem.username}`}
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-black/70 text-white">
                            View proof
                          </span>
                        </button>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center pt-1">
                        <input
                          type="text"
                          value={badgeNotes[reqItem.id] || ''}
                          onChange={(e) => setBadgeNotes((prev) => ({ ...prev, [reqItem.id]: e.target.value }))}
                          placeholder="Optional message sent from Nanogram..."
                          className="flex-1 h-10 px-3 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          {reqItem.status !== 'approved' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleReviewBadgeRequest(reqItem, 'approve')}
                              className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              {busy ? 'Saving...' : 'Approve (30 days)'}
                            </button>
                          )}
                          {reqItem.status === 'pending' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleReviewBadgeRequest(reqItem, 'reject')}
                              className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl text-xs font-semibold border ng-border hover:opacity-85 disabled:opacity-50"
                              style={{ color: 'var(--ng-danger)' }}
                            >
                              <X className="w-3.5 h-3.5" />
                              Decline
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              jumpToNotifyUser(
                                reqItem.userId,
                                'Verified Badge Update',
                                reqItem.status === 'approved'
                                  ? 'Your verified badge payment has been confirmed. Your blue badge is now active for 30 days!'
                                  : `Hi @${reqItem.username}, regarding your verified badge request: `
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl text-xs font-semibold border ng-border hover:opacity-85"
                          >
                            <Bell className="w-3.5 h-3.5" />
                            Notify user
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'monetization' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold">Monetization Payouts</h1>
                <p className="text-sm ng-muted">
                  Review NanoCredits redemption requests. Credits are already deducted when a user submits. Marking a request paid sends a notification from <strong className="text-current">Nanogram</strong>; declining refunds their credits.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadDashboard()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border ng-border text-xs font-semibold hover:opacity-85"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh
              </button>
            </div>

            {payoutNotice && (
              <div
                className="px-4 py-3 rounded-xl border text-sm font-medium"
                style={{
                  backgroundColor: payoutNotice.type === 'ok' ? 'var(--ng-ok-bg)' : 'var(--ng-danger-bg)',
                  color: payoutNotice.type === 'ok' ? 'var(--ng-ok)' : 'var(--ng-danger)',
                  borderColor: payoutNotice.type === 'ok' ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)',
                }}
              >
                {payoutNotice.text}
              </div>
            )}

            {redemptions.length === 0 ? (
              <div className="ng-surface border ng-border rounded-2xl p-8 text-center text-sm ng-muted">
                No monetization redemption requests yet.
              </div>
            ) : (
              <div className="space-y-4">
                {redemptions.map((item) => {
                  const busy = payoutBusyId === item.id;
                  const statusColor =
                    item.status === 'paid'
                      ? { bg: 'rgba(16,185,129,0.14)', fg: '#10B981', label: 'Paid' }
                      : item.status === 'rejected'
                        ? { bg: 'rgba(239,68,68,0.14)', fg: '#EF4444', label: 'Refunded' }
                        : { bg: 'rgba(245,158,11,0.14)', fg: '#F59E0B', label: 'Pending' };

                  return (
                    <div key={item.id} className="ng-surface border ng-border rounded-2xl p-4 sm:p-5 space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar src={item.avatarUrl} name={item.displayName} size="md" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-sm truncate">{item.displayName}</span>
                              <span className="text-xs ng-muted">@{item.username}</span>
                            </div>
                            <div className="text-[11px] ng-muted mt-0.5">
                              Requested {formatExactTimestamp(item.createdAt)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold font-mono-num">
                            {item.creditsAmount} credit{item.creditsAmount === 1 ? '' : 's'}
                          </span>
                          <span
                            className="text-[11px] font-semibold px-2.5 py-1 rounded-full uppercase tracking-wide"
                            style={{ backgroundColor: statusColor.bg, color: statusColor.fg }}
                          >
                            {statusColor.label}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-xl ng-surface-alt border ng-border text-xs">
                        <div>
                          <div className="ng-muted text-[11px]">Method</div>
                          <div className="font-semibold uppercase mt-0.5">{item.paymentMethod}</div>
                        </div>
                        <div>
                          <div className="ng-muted text-[11px]">Full name</div>
                          <div className="font-semibold mt-0.5">{item.fullName}</div>
                        </div>
                        <div>
                          <div className="ng-muted text-[11px]">Phone number</div>
                          <div className="font-semibold font-mono-num mt-0.5">{item.phoneNumber}</div>
                        </div>
                      </div>

                      {item.adminNote && item.status !== 'pending' && (
                        <div className="text-xs ng-muted">
                          Sent note: <span className="text-current">{item.adminNote}</span>
                        </div>
                      )}

                      <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
                        <input
                          type="text"
                          value={payoutNotes[item.id] || ''}
                          onChange={(e) => setPayoutNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                          placeholder="You have been paid..."
                          className="flex-1 h-10 px-3 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          {item.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleReviewRedemption(item, 'paid')}
                                className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50"
                              >
                                <Check className="w-3.5 h-3.5" />
                                {busy ? 'Saving...' : 'Mark Paid'}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleReviewRedemption(item, 'reject')}
                                className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl text-xs font-semibold border ng-border hover:opacity-85 disabled:opacity-50"
                                style={{ color: 'var(--ng-danger)' }}
                              >
                                <X className="w-3.5 h-3.5" />
                                Reject (refund)
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              jumpToNotifyUser(
                                item.userId,
                                'You Have Been Paid',
                                `You have been paid for ${item.creditsAmount} NanoCredit${item.creditsAmount === 1 ? '' : 's'} via M-Pesa (${item.phoneNumber}). Thank you for creating on Nanogram!`
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl text-xs font-semibold border ng-border hover:opacity-85"
                          >
                            <Bell className="w-3.5 h-3.5" />
                            Notify user
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
        {tab === 'ads' && <AdminAdsTab />}
        {tab === 'reposts' && <AdminRepostsTab />}
      </main>

      {previewScreenshot && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPreviewScreenshot(null)}
        >
          <div
            className="relative max-w-2xl w-full ng-surface border ng-border rounded-2xl p-3 space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold">
                Payment proof from @{previewScreenshot.username}
              </span>
              <button
                type="button"
                onClick={() => setPreviewScreenshot(null)}
                aria-label="Close screenshot preview"
                className="p-1.5 rounded-lg ng-muted hover:opacity-80"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewScreenshot.url}
              alt={`M-Pesa payment proof from @${previewScreenshot.username}`}
              className="w-full max-h-[75vh] object-contain rounded-xl bg-black"
            />
          </div>
        </div>
      )}

      {/* One-time Temporary Password Reset Modal */}
      {resetModalTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setResetModalTarget(null)}
        >
          <div
            className="w-full max-w-md ng-surface border rounded-3xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold">
                  Reset Password for @{resetModalTarget.username}
                </h2>
                <p className="text-xs ng-muted mt-0.5">
                  Existing passwords stay encrypted and unreadable. This sets a new temporary password and signs out old sessions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetModalTarget(null)}
                aria-label="Close reset dialog"
                className="p-1.5 rounded-lg ng-muted hover:opacity-80"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!issuedReset ? (
              <form onSubmit={handleIssueTempPassword} className="space-y-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold ng-muted">
                    Optional custom temporary password (leave blank to auto-generate)
                  </label>
                  <input
                    type="text"
                    minLength={6}
                    maxLength={128}
                    value={customResetPassword}
                    onChange={(e) => setCustomResetPassword(e.target.value)}
                    placeholder="Leave blank for a strong random password"
                    className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none min-h-[44px]"
                    style={{ color: 'var(--ng-text)' }}
                  />
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setResetModalTarget(null)}
                    className="px-4 py-2.5 rounded-xl border ng-border text-xs font-semibold ng-muted"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={resetBusy}
                    className="px-4 py-2.5 rounded-xl text-xs font-semibold ng-btn-primary disabled:opacity-50"
                  >
                    {resetBusy ? 'Resetting...' : 'Generate Temporary Password'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="rounded-2xl border ng-border ng-surface-alt p-4 space-y-2">
                  <div className="text-xs ng-muted">
                    Temporary password (shown once — copy it now):
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-num text-lg font-bold tracking-wider select-all">
                      {issuedReset.temporaryPassword}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyTempPassword}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border ng-border text-xs font-semibold shrink-0"
                    >
                      {copiedTempPassword ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedTempPassword ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2">
                  <a
                    href={`mailto:${issuedReset.email}?subject=${encodeURIComponent('Your new Nanogram temporary password')}&body=${encodeURIComponent(`Hi @${issuedReset.username},\n\nYour Nanogram password has been reset.\nYour temporary password is: ${issuedReset.temporaryPassword}\n\nPlease sign in and update your password from Settings right away.\n\n— Arnold, Nanogram`)}`}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold ng-btn-primary"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    Email @{issuedReset.username}
                  </a>
                  <button
                    type="button"
                    onClick={() => setResetModalTarget(null)}
                    className="px-4 py-2.5 rounded-xl border ng-border text-xs font-semibold"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
