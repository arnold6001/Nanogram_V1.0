import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Database, Download, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';

interface CloudStatus {
  engine: string;
  region: string;
  permanent: boolean;
  configured: boolean;
  lastSyncedAt: string | null;
  globalCounts: {
    users: number;
    posts: number;
    messages: number;
  };
  userCounts: {
    posts: number;
    insights: number;
    chronicles: number;
    saved: number;
    drafts: number;
    echoes: number;
    messages: number;
    memories: number;
  };
}

export function CloudVaultPanel() {
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadStatus = useCallback(async () => {
    setError('');
    try {
      const data = await apiRequest<CloudStatus>('/api/cloud/status');
      setStatus(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load database status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleSyncNow = async () => {
    setSyncing(true);
    setNotice('');
    setError('');
    try {
      const res = await apiRequest<{ ok: boolean; engine: string; syncedAt: string }>(
        '/api/cloud/sync',
        { method: 'POST' }
      );
      setNotice(
        res.ok
          ? `Synced permanently to ${res.engine}.`
          : 'Saved locally and queued for permanent Cloud SQL backup.'
      );
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sync right now.');
    } finally {
      setSyncing(false);
    }
  };

  const handleDownloadBackup = async () => {
    setDownloading(true);
    setError('');
    setNotice('');
    try {
      const resp = await fetch('/api/cloud/export', { credentials: 'include' });
      if (!resp.ok) throw new Error('Could not export your backup.');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `nanogram-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice('Personal JSON backup downloaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not download backup.');
    } finally {
      setDownloading(false);
    }
  };

  const stats = status
    ? [
        { label: 'Posts', value: status.userCounts.posts },
        { label: 'Insights', value: status.userCounts.insights },
        { label: 'Chronicles', value: status.userCounts.chronicles },
        { label: 'Saved', value: status.userCounts.saved },
        { label: 'Drafts', value: status.userCounts.drafts },
        { label: 'Echoes', value: status.userCounts.echoes },
        { label: 'Messages', value: status.userCounts.messages },
        { label: 'AI Memory', value: status.userCounts.memories },
      ]
    : [];

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl border ng-border ng-surface space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl ng-surface-alt border ng-border flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" style={{ color: 'var(--ng-brand-blue)' }} />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold flex items-center gap-1.5 flex-wrap">
                <span>{status?.engine || 'Cloud SQL for PostgreSQL'}</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              </div>
              <p className="text-xs ng-muted mt-0.5 leading-relaxed">
                All Nanogram profiles, posts, Chronicles, Echoes, Saved Collections, Drafts, messages, and Nano AI memories are saved permanently in {status?.engine || 'Cloud SQL for PostgreSQL'}
                {status?.region && status.region !== 'local' ? ` (${status.region})` : ''} — no popups or third-party logins required.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-emerald-500 font-medium">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          <span>
            Permanent auto-sync enabled
            {status?.lastSyncedAt
              ? ` · Last snapshot ${new Date(status.lastSyncedAt).toLocaleString()}`
              : ''}
          </span>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 text-xs ng-muted py-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Checking Cloud SQL vault...</span>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
            {stats.map((item) => (
              <div
                key={item.label}
                className="rounded-xl border ng-border ng-surface-alt px-3 py-2.5 text-center"
              >
                <div className="text-base font-bold font-mono-num">{item.value}</div>
                <div className="text-[11px] ng-muted">{item.label}</div>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSyncNow()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl ng-btn-primary text-xs font-semibold min-h-[38px] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing...' : 'Sync to Cloud SQL now'}</span>
          </button>
          <button
            type="button"
            disabled={downloading}
            onClick={() => void handleDownloadBackup()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border ng-border ng-surface-alt text-xs font-semibold min-h-[38px] disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{downloading ? 'Preparing...' : 'Download JSON backup'}</span>
          </button>
        </div>

        {notice && <p className="text-xs text-emerald-500 font-medium">{notice}</p>}
        {error && (
          <p className="text-xs font-medium" style={{ color: 'var(--ng-danger)' }}>
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
