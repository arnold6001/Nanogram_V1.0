import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Coins,
  Eye,
  Heart,
  Loader2,
  MessageCircle,
  RefreshCw,
  Share2,
  Smartphone,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatCount, formatRelativeTime } from '../lib/format';
import { subscribeRealtime } from '../lib/realtime';

interface RedemptionItem {
  id: number;
  creditsAmount: number;
  paymentMethod: 'mpesa' | 'binance';
  fullName: string;
  phoneNumber: string;
  status: 'pending' | 'paid' | 'rejected';
  adminNote: string;
  createdAt: number;
  reviewedAt: number | null;
}

interface MonetizationStatus {
  requirements: {
    nantaggers: number;
    posts: number;
    postsPerCredit: number;
  };
  isEligible: boolean;
  nantaggersCount: number;
  postsCount: number;
  earnedCredits: number;
  paidCredits: number;
  pendingCredits: number;
  redeemedCredits: number;
  availableCredits: number;
  nextCreditProgress?: {
    current: number;
    required: number;
    remaining: number;
  };
  lastPayoutDetails?: {
    fullName: string;
    phoneNumber: string;
  };
  engagement: {
    likes: number;
    comments: number;
    shares: number;
    views: number;
    total: number;
  };
  redemptions: RedemptionItem[];
}

interface MonetizationPanelProps {
  compact?: boolean;
}

export function MonetizationPanel({ compact = false }: MonetizationPanelProps) {
  const [data, setData] = useState<MonetizationStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [redeemOpen, setRedeemOpen] = useState(false);
  const [redeemStep, setRedeemStep] = useState<'method' | 'mpesa'>('method');
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [creditsAmount, setCreditsAmount] = useState('1');
  const [submitting, setSubmitting] = useState(false);
  const [confirmCancelId, setConfirmCancelId] = useState<number | null>(null);
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const loadStatus = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiRequest<MonetizationStatus>('/api/monetization/status');
      setData(res);
      if (res.lastPayoutDetails) {
        setFullName((prev) => prev || res.lastPayoutDetails!.fullName || '');
        setPhoneNumber((prev) => prev || res.lastPayoutDetails!.phoneNumber || '');
      }
      setCreditsAmount((prev) => {
        const num = Number(prev);
        if (!silent || !Number.isFinite(num) || num < 1) {
          return String(Math.max(1, res.availableCredits));
        }
        return String(Math.min(num, Math.max(1, res.availableCredits)));
      });
    } catch (err) {
      if (!silent) {
        setNotice({ type: 'error', text: (err as Error).message || 'Could not load monetization.' });
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus(false);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadStatus(true);
      }
    }, 5000);
    const unsubMonetization = subscribeRealtime('monetization:updated', () => {
      void loadStatus(true);
    });
    const unsubNotification = subscribeRealtime('notification:new', () => {
      void loadStatus(true);
    });
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadStatus(true);
      }
    };
    const handleFocus = () => void loadStatus(true);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    return () => {
      window.clearInterval(interval);
      unsubMonetization();
      unsubNotification();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [loadStatus]);

  const handleCancelPending = async (id: number) => {
    setCancellingId(id);
    setNotice(null);
    try {
      await apiRequest(`/api/monetization/redemptions/${id}`, { method: 'DELETE' });
      setConfirmCancelId(null);
      setNotice({
        type: 'ok',
        text: 'Pending payout cancelled and NanoCredits returned to your available balance.',
      });
      await loadStatus(true);
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message || 'Could not cancel payout request.' });
    } finally {
      setCancellingId(null);
    }
  };

  const handleSubmitRedeem = async (e: FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const amount = Number(creditsAmount);
    if (!Number.isInteger(amount) || amount < 1) {
      setNotice({ type: 'error', text: 'Enter a valid number of NanoCredits (at least 1).' });
      return;
    }
    if (amount > data.availableCredits) {
      setNotice({ type: 'error', text: `You only have ${data.availableCredits} available NanoCredits.` });
      return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      await apiRequest('/api/monetization/redeem', {
        method: 'POST',
        body: {
          paymentMethod: 'mpesa',
          fullName: fullName.trim(),
          phoneNumber: phoneNumber.trim(),
          creditsAmount: amount,
        },
      });
      setRedeemOpen(false);
      setRedeemStep('method');
      setNotice({
        type: 'ok',
        text: `Redemption request sent for ${amount} NanoCredit${amount === 1 ? '' : 's'}! Credits have been deducted and Nanogram will notify you once paid.`,
      });
      await loadStatus(true);
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message || 'Redemption failed.' });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="p-8 text-center ng-muted flex flex-col items-center gap-2">
        <Loader2 className="w-5 h-5 animate-spin" />
        <p className="text-sm">Loading creator monetization…</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="ng-surface border ng-border rounded-2xl p-6 text-center space-y-3">
        <Coins className="w-7 h-7 mx-auto ng-muted" />
        <div className="space-y-1">
          <p className="text-sm font-semibold">Could not load monetization</p>
          <p className="text-xs ng-muted">
            {notice?.text || 'Please check your connection and try again.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold ng-btn-primary"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  const nantagPct = Math.min(100, Math.round((data.nantaggersCount / data.requirements.nantaggers) * 100));
  const postsPct = Math.min(100, Math.round((data.postsCount / data.requirements.posts) * 100));

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4 pb-6'}>
      {/* NanoCredits Balance Hero */}
      <div
        className="rounded-2xl border p-5 space-y-4"
        style={{
          background:
            'linear-gradient(135deg, rgba(16,185,129,0.16) 0%, rgba(14,165,233,0.12) 60%, rgba(15,23,42,0.5) 100%)',
          borderColor: 'rgba(16,185,129,0.35)',
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
              Available NanoCredits
            </p>
            <div className="text-4xl font-extrabold font-mono-num mt-1 flex items-center gap-2">
              <Coins className="w-8 h-8 text-emerald-400" />
              <span>{data.availableCredits}</span>
            </div>
            <p className="text-xs ng-muted mt-1">
              Earn 1 NanoCredit for every 2 posts once eligible.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadStatus(true)}
              aria-label="Refresh monetization stats"
              title="Refresh live stats"
              className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/15 border border-white/10 flex items-center justify-center ng-muted transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1 ${
                data.isEligible
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                  : 'bg-white/10 ng-muted border border-white/10'
              }`}
            >
              {data.isEligible && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
              <span>{data.isEligible ? 'Eligible' : 'Not eligible yet'}</span>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-black/25 p-2.5">
            <p className="text-base font-bold font-mono-num">{data.earnedCredits}</p>
            <p className="text-[10px] ng-muted uppercase font-semibold">Earned</p>
          </div>
          <div className="rounded-xl bg-black/25 p-2.5">
            <p className="text-base font-bold font-mono-num">{data.pendingCredits}</p>
            <p className="text-[10px] ng-muted uppercase font-semibold">Pending</p>
          </div>
          <div className="rounded-xl bg-black/25 p-2.5">
            <p className="text-base font-bold font-mono-num">{data.paidCredits}</p>
            <p className="text-[10px] ng-muted uppercase font-semibold">Paid</p>
          </div>
        </div>

        {data.isEligible && data.nextCreditProgress && (
          <div className="rounded-xl bg-black/25 px-3 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-emerald-300">Next NanoCredit Progress</span>
              <span className="font-mono-num ng-muted">
                {data.nextCreditProgress.current} / {data.nextCreditProgress.required} posts
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all"
                style={{
                  width: `${Math.round(
                    (data.nextCreditProgress.current / data.nextCreditProgress.required) * 100
                  )}%`,
                }}
              />
            </div>
            <p className="text-[11px] ng-muted">
              Publish {data.nextCreditProgress.remaining} more post
              {data.nextCreditProgress.remaining === 1 ? '' : 's'} to earn +1 NanoCredit.
            </p>
          </div>
        )}

        <button
          type="button"
          disabled={!data.isEligible || data.availableCredits < 1}
          onClick={() => {
            setRedeemStep('method');
            setCreditsAmount(String(Math.max(1, data.availableCredits)));
            if (data.lastPayoutDetails) {
              setFullName((prev) => prev || data.lastPayoutDetails!.fullName || '');
              setPhoneNumber((prev) => prev || data.lastPayoutDetails!.phoneNumber || '');
            }
            setRedeemOpen(true);
            setNotice(null);
          }}
          className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {!data.isEligible
            ? 'Reach eligibility to redeem'
            : data.availableCredits < 1
              ? 'No NanoCredits available to redeem'
              : 'Redeem NanoCredits'}
        </button>
      </div>

      {notice && (
        <div
          className="rounded-xl border px-3.5 py-2.5 text-xs font-medium"
          style={{
            backgroundColor: notice.type === 'ok' ? 'var(--ng-ok-bg)' : 'var(--ng-danger-bg)',
            color: notice.type === 'ok' ? 'var(--ng-ok)' : 'var(--ng-danger)',
            borderColor: notice.type === 'ok' ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)',
          }}
        >
          {notice.text}
        </div>
      )}

      {/* Eligibility Progress */}
      <div
        className="rounded-2xl border p-4 space-y-3.5"
        style={{ backgroundColor: 'var(--ng-surface)', borderColor: 'var(--ng-border)' }}
      >
        <h4 className="text-sm font-bold">Monetization Eligibility</h4>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold inline-flex items-center gap-1.5">
              {data.nantaggersCount >= data.requirements.nantaggers && (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              )}
              Nantaggers
            </span>
            <span className="font-mono-num ng-muted">
              {data.nantaggersCount} / {data.requirements.nantaggers}
            </span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${nantagPct}%`,
                backgroundColor:
                  data.nantaggersCount >= data.requirements.nantaggers ? '#10b981' : 'var(--ng-brand-blue)',
              }}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold inline-flex items-center gap-1.5">
              {data.postsCount >= data.requirements.posts && (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              )}
              Published Posts
            </span>
            <span className="font-mono-num ng-muted">
              {data.postsCount} / {data.requirements.posts}
            </span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${postsPct}%`,
                backgroundColor:
                  data.postsCount >= data.requirements.posts ? '#10b981' : 'var(--ng-brand-blue)',
              }}
            />
          </div>
        </div>
      </div>

      {/* Engagement Overview (FB / IG Style) */}
      <div
        className="rounded-2xl border p-4 space-y-3"
        style={{ backgroundColor: 'var(--ng-surface)', borderColor: 'var(--ng-border)' }}
      >
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-bold">Creator Engagement</h4>
          <span className="text-xs font-mono-num text-emerald-400 font-semibold">
            {formatCount(data.engagement.total)} total
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl bg-black/20 border border-white/10 p-3 flex items-center gap-2.5">
            <Heart className="w-4 h-4 text-rose-400 shrink-0" />
            <div>
              <p className="text-base font-bold font-mono-num">{formatCount(data.engagement.likes)}</p>
              <p className="text-[11px] ng-muted">Likes</p>
            </div>
          </div>
          <div className="rounded-xl bg-black/20 border border-white/10 p-3 flex items-center gap-2.5">
            <MessageCircle className="w-4 h-4 text-sky-400 shrink-0" />
            <div>
              <p className="text-base font-bold font-mono-num">{formatCount(data.engagement.comments)}</p>
              <p className="text-[11px] ng-muted">Comments</p>
            </div>
          </div>
          <div className="rounded-xl bg-black/20 border border-white/10 p-3 flex items-center gap-2.5">
            <Share2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <div>
              <p className="text-base font-bold font-mono-num">{formatCount(data.engagement.shares)}</p>
              <p className="text-[11px] ng-muted">Shares</p>
            </div>
          </div>
          <div className="rounded-xl bg-black/20 border border-white/10 p-3 flex items-center gap-2.5">
            <Eye className="w-4 h-4 text-violet-400 shrink-0" />
            <div>
              <p className="text-base font-bold font-mono-num">{formatCount(data.engagement.views)}</p>
              <p className="text-[11px] ng-muted">Insight Views</p>
            </div>
          </div>
        </div>
      </div>

      {/* Redemption History */}
      {data.redemptions.length > 0 && (
        <div
          className="rounded-2xl border p-4 space-y-2.5"
          style={{ backgroundColor: 'var(--ng-surface)', borderColor: 'var(--ng-border)' }}
        >
          <h4 className="text-xs font-bold uppercase tracking-wider ng-muted">Payout History</h4>
          <div className="space-y-2">
            {data.redemptions.map((r) => (
              <div
                key={r.id}
                className="rounded-xl bg-black/20 border border-white/10 p-3 flex items-start justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5 flex-1">
                  <p className="text-xs font-bold">
                    {r.creditsAmount} NanoCredit{r.creditsAmount === 1 ? '' : 's'} · M-Pesa
                  </p>
                  <p className="text-[11px] ng-muted truncate">
                    {r.fullName} · {r.phoneNumber}
                  </p>
                  <p className="text-[10px] ng-muted">
                    Requested {formatRelativeTime(r.createdAt)}
                    {r.reviewedAt ? ` · Reviewed ${formatRelativeTime(r.reviewedAt)}` : ''}
                  </p>
                  {r.adminNote && (
                    <p className="text-[11px] text-emerald-300 mt-1">Nanogram: {r.adminNote}</p>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                      r.status === 'paid'
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : r.status === 'rejected'
                          ? 'bg-rose-500/15 text-rose-400'
                          : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {r.status}
                  </span>
                  {r.status === 'pending' && (
                    confirmCancelId === r.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={cancellingId === r.id}
                          onClick={() => void handleCancelPending(r.id)}
                          className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 disabled:opacity-50"
                        >
                          {cancellingId === r.id ? 'Cancelling…' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          disabled={cancellingId === r.id}
                          onClick={() => setConfirmCancelId(null)}
                          className="px-1.5 py-0.5 rounded text-[10px] font-semibold ng-muted hover:text-current"
                        >
                          Keep
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmCancelId(r.id)}
                        className="text-[10px] font-semibold text-rose-400 hover:underline"
                      >
                        Cancel
                      </button>
                    )
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Redeem Modal */}
      {redeemOpen && (
        <div
          className="fixed inset-0 z-[140] flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4"
          onClick={() => setRedeemOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Redeem NanoCredits"
        >
          <div
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-white/10 p-5 space-y-4 shadow-2xl"
            style={{ backgroundColor: 'var(--ng-surface, #1c1d21)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {redeemStep === 'method' ? 'Choose payout method' : 'Redeem to M-Pesa'}
              </h3>
              <button
                type="button"
                onClick={() => setRedeemOpen(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center ng-muted hover:bg-white/10"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {redeemStep === 'method' ? (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => setRedeemStep('mpesa')}
                  className="w-full rounded-2xl border border-emerald-500/50 bg-emerald-500/10 hover:bg-emerald-500/15 p-4 text-left flex items-center gap-3 transition-colors"
                >
                  <span className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                    <Smartphone className="w-5 h-5" />
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-bold">Redeem to M-Pesa</div>
                    <div className="text-xs ng-muted">Enter your full name &amp; M-Pesa phone number</div>
                  </div>
                </button>

                <div
                  aria-disabled="true"
                  className="w-full rounded-2xl border p-4 flex items-center justify-between gap-3 opacity-60 cursor-not-allowed"
                  style={{ borderColor: 'var(--ng-border)' }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                      <Wallet className="w-5 h-5" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-bold">Redeem to Binance</div>
                      <div className="text-xs ng-muted">Crypto payout</div>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-500/15 text-amber-300 shrink-0">
                    Coming soon
                  </span>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmitRedeem(e)} className="space-y-3.5">
                <div className="space-y-1">
                  <label className="text-xs font-semibold ng-muted block">Full Name</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Arnold Chirchir"
                    className="w-full rounded-xl bg-black/30 border border-white/15 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold ng-muted block">M-Pesa Phone Number</label>
                  <input
                    type="tel"
                    required
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="e.g. 0712345678"
                    className="w-full rounded-xl bg-black/30 border border-white/15 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold ng-muted block">
                      Credits to redeem (max {data.availableCredits})
                    </label>
                    {data.availableCredits > 1 && (
                      <div className="flex items-center gap-1">
                        {[
                          { label: '1', val: 1 },
                          ...(data.availableCredits >= 4
                            ? [{ label: 'Half', val: Math.floor(data.availableCredits / 2) }]
                            : []),
                          { label: 'All', val: data.availableCredits },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => setCreditsAmount(String(preset.val))}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
                              Number(creditsAmount) === preset.val
                                ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                : 'border-white/15 ng-muted hover:bg-white/5'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={data.availableCredits}
                    step={1}
                    required
                    value={creditsAmount}
                    onChange={(e) => setCreditsAmount(e.target.value)}
                    className="w-full rounded-xl bg-black/30 border border-white/15 px-3.5 py-2.5 text-sm font-mono-num outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setRedeemStep('method')}
                    className="flex-1 py-2.5 rounded-xl border border-white/15 text-sm font-semibold hover:bg-white/5"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold disabled:opacity-50 inline-flex items-center justify-center gap-2"
                  >
                    {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                    {submitting ? 'Submitting…' : 'Redeem now'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
