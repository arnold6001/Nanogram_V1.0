import { useEffect, useState } from 'react';
import { AlertCircle, AtSign, CheckCircle2, Loader2 } from 'lucide-react';
import { apiRequest } from '../lib/api';

interface UsernameStatus {
  username: string;
  changesUsed: number;
  changesRemaining: number;
  maxChanges: number;
  nextAvailableAt: number | null;
}

interface CheckResponse {
  available: boolean;
  valid: boolean;
  normalized: string;
  message: string;
}

interface UsernameChangeControlProps {
  currentUsername: string;
  onUpdated?: (newUsername: string) => void;
}

export function UsernameChangeControl({ currentUsername, onUpdated }: UsernameChangeControlProps) {
  const [status, setStatus] = useState<UsernameStatus | null>(null);
  const [value, setValue] = useState(currentUsername);
  const [check, setCheck] = useState<CheckResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setValue(currentUsername);
  }, [currentUsername]);

  useEffect(() => {
    let active = true;
    apiRequest<UsernameStatus>('/api/profile/username-status')
      .then((res) => {
        if (active) setStatus(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [currentUsername]);

  useEffect(() => {
    const trimmed = value.trim().toLowerCase().replace(/^@+/, '');
    setNotice(null);
    if (!trimmed || trimmed === currentUsername.toLowerCase()) {
      setCheck(null);
      setChecking(false);
      return;
    }
    setChecking(true);
    const timer = window.setTimeout(() => {
      apiRequest<CheckResponse>(`/api/users/check-username?username=${encodeURIComponent(trimmed)}`)
        .then((res) => setCheck(res))
        .catch(() => setCheck(null))
        .finally(() => setChecking(false));
    }, 320);
    return () => window.clearTimeout(timer);
  }, [value, currentUsername]);

  const trimmed = value.trim().toLowerCase().replace(/^@+/, '');
  const isUnchanged = trimmed === currentUsername.toLowerCase();
  const limitReached = Boolean(status && status.changesRemaining <= 0);
  const canSave = !limitReached && !isUnchanged && !checking && !saving && Boolean(check?.available);

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await apiRequest<UsernameStatus>('/api/profile/username', {
        method: 'PATCH',
        body: { username: trimmed },
      });
      setStatus(res);
      setCheck(null);
      setNotice({ type: 'ok', text: `Username updated to @${res.username}` });
      onUpdated?.(res.username);
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message || 'Could not update username.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="rounded-2xl border p-3.5 space-y-2.5"
      style={{ backgroundColor: 'var(--ng-surface-alt)', borderColor: 'var(--ng-border)' }}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <label className="text-xs font-semibold ng-muted">Username</label>
        {status && (
          <span
            className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
            style={{
              backgroundColor: status.changesRemaining > 0 ? 'rgba(0,212,255,0.12)' : 'rgba(239,68,68,0.14)',
              color: status.changesRemaining > 0 ? '#00D4FF' : '#F87171',
            }}
          >
            {status.changesRemaining} of {status.maxChanges} username changes remaining this month
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <AtSign className="w-3.5 h-3.5 ng-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={value}
            disabled={limitReached || saving}
            maxLength={30}
            onChange={(e) => setValue(e.target.value)}
            placeholder="your_username"
            className="w-full pl-8 pr-8 py-2 rounded-xl border ng-border bg-black/15 text-sm outline-none disabled:opacity-55 min-h-[42px]"
            style={{ color: 'var(--ng-text)' }}
          />
          {!isUnchanged && (
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2">
              {checking ? (
                <Loader2 className="w-4 h-4 animate-spin ng-muted" />
              ) : check?.available ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              ) : check ? (
                <AlertCircle className="w-4 h-4 text-rose-400" />
              ) : null}
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={!canSave}
          onClick={() => void handleSave()}
          className="px-3.5 py-2 rounded-xl text-xs font-bold ng-btn-primary disabled:opacity-40 min-h-[42px] shrink-0"
        >
          {saving ? 'Saving…' : 'Change'}
        </button>
      </div>

      {!isUnchanged && !checking && check && (
        <p className={`text-[11px] font-medium ${check.available ? 'text-emerald-400' : 'text-rose-400'}`}>
          {check.message}
        </p>
      )}

      {limitReached && status?.nextAvailableAt && (
        <p className="text-[11px] text-amber-300">
          Monthly limit reached. Your next username change unlocks on{' '}
          {new Date(status.nextAvailableAt).toLocaleDateString()}.
        </p>
      )}

      {notice && (
        <p
          className="text-[11px] font-medium"
          style={{ color: notice.type === 'ok' ? 'var(--ng-ok)' : 'var(--ng-danger)' }}
        >
          {notice.text}
        </p>
      )}
    </div>
  );
}
