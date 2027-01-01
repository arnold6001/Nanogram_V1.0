import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BadgeCheck,
  Check,
  Clock,
  Copy,
  ImagePlus,
  Loader2,
  ShieldCheck,
  Smartphone,
  Wallet,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { VerifiedBadge } from './VerifiedBadge';

interface BadgeRequestItem {
  id: number;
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

interface BadgeStatusResponse {
  hasBadge: boolean;
  badgeExpiresAt: number | null;
  daysRemaining: number | null;
  priceUsd?: number;
  durationDays: number;
  mpesa: {
    paybill: string;
    accountNumber: string;
  };
  pendingRequest: BadgeRequestItem | null;
  requests: BadgeRequestItem[];
}

export interface BadgeCurrency {
  code: string;
  name: string;
  symbol: string;
  flag: string;
  ratePerUsd: number;
  format: (amount: number) => string;
}

export const BADGE_CURRENCIES: BadgeCurrency[] = [
  { code: 'KES', name: 'Kenya (Shilling)', symbol: 'KSh', flag: '🇰🇪', ratePerUsd: 130.08, format: (n) => `KSh ${n.toFixed(2)}` },
  { code: 'USD', name: 'United States (Dollar)', symbol: '$', flag: '🇺🇸', ratePerUsd: 1.0, format: (n) => `$${n.toFixed(2)}` },
  { code: 'UGX', name: 'Uganda (Shilling)', symbol: 'USh', flag: '🇺🇬', ratePerUsd: 4170.44, format: (n) => `USh ${Math.round(n).toLocaleString()}` },
  { code: 'TZS', name: 'Tanzania (Shilling)', symbol: 'TSh', flag: '🇹🇿', ratePerUsd: 2808.33, format: (n) => `TSh ${Math.round(n).toLocaleString()}` },
  { code: 'NGN', name: 'Nigeria (Naira)', symbol: '₦', flag: '🇳🇬', ratePerUsd: 1388.94, format: (n) => `₦${Math.round(n).toLocaleString()}` },
  { code: 'GHS', name: 'Ghana (Cedi)', symbol: 'GH₵', flag: '🇬🇭', ratePerUsd: 12.02, format: (n) => `GH₵ ${n.toFixed(2)}` },
  { code: 'ZAR', name: 'South Africa (Rand)', symbol: 'R', flag: '🇿🇦', ratePerUsd: 18.02, format: (n) => `R ${n.toFixed(2)}` },
  { code: 'GBP', name: 'United Kingdom (Pound)', symbol: '£', flag: '🇬🇧', ratePerUsd: 0.79, format: (n) => `£${n.toFixed(2)}` },
  { code: 'EUR', name: 'Eurozone (Euro)', symbol: '€', flag: '🇪🇺', ratePerUsd: 0.95, format: (n) => `€${n.toFixed(2)}` },
  { code: 'INR', name: 'India (Rupee)', symbol: '₹', flag: '🇮🇳', ratePerUsd: 93.63, format: (n) => `₹${n.toFixed(2)}` },
  { code: 'RWF', name: 'Rwanda (Franc)', symbol: 'FRw', flag: '🇷🇼', ratePerUsd: 1350, format: (n) => `FRw ${Math.round(n).toLocaleString()}` },
  { code: 'CAD', name: 'Canada (Dollar)', symbol: 'CA$', flag: '🇨🇦', ratePerUsd: 1.38, format: (n) => `CA$ ${n.toFixed(2)}` },
  { code: 'AUD', name: 'Australia (Dollar)', symbol: 'A$', flag: '🇦🇺', ratePerUsd: 1.55, format: (n) => `A$ ${n.toFixed(2)}` },
  { code: 'AED', name: 'UAE (Dirham)', symbol: 'AED', flag: '🇦🇪', ratePerUsd: 3.67, format: (n) => `${n.toFixed(2)} AED` },
];

export function VerifiedBadgePanel() {
  const [status, setStatus] = useState<BadgeStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [method, setMethod] = useState<'mpesa' | 'binance'>('mpesa');
  const [step, setStep] = useState<'method' | 'proof'>('method');
  const [currencyCode, setCurrencyCode] = useState<string>(() => {
    try {
      return localStorage.getItem('nanogram_badge_currency') || 'KES';
    } catch {
      return 'KES';
    }
  });
  const [confirmationMessage, setConfirmationMessage] = useState('');
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const [screenshotPreview, setScreenshotPreview] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copiedField, setCopiedField] = useState<'paybill' | 'account' | 'amount' | null>(null);
  const [liveRates, setLiveRates] = useState<Record<string, number> | null>(null);
  const [ratesLiveLabel, setRatesLiveLabel] = useState<'live' | 'fallback'>('fallback');
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const baseUsd = status?.priceUsd && status.priceUsd > 0 ? status.priceUsd : 1.0;

  const selectedCurrency =
    BADGE_CURRENCIES.find((c) => c.code === currencyCode) || BADGE_CURRENCIES[0];

  const getRate = useCallback(
    (code: string, fallback: number) => {
      const live = liveRates?.[code];
      return typeof live === 'number' && Number.isFinite(live) && live > 0 ? live : fallback;
    },
    [liveRates]
  );

  const activeRate = getRate(selectedCurrency.code, selectedCurrency.ratePerUsd);
  const formattedLocalAmount = selectedCurrency.format(activeRate * baseUsd);
  const kesRate = getRate('KES', 130.08);
  const kesExact = kesRate * baseUsd;

  const handleSelectCurrency = (code: string) => {
    setCurrencyCode(code);
    try {
      localStorage.setItem('nanogram_badge_currency', code);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    let active = true;
    fetch('https://open.er-api.com/v6/latest/USD')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { rates?: Record<string, number> } | null) => {
        if (!active || !data?.rates || typeof data.rates !== 'object') return;
        setLiveRates(data.rates);
        setRatesLiveLabel('live');
      })
      .catch(() => {
        // silently use exact fallback rates
      });
    return () => {
      active = false;
    };
  }, []);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<BadgeStatusResponse>('/api/badges/status');
      setStatus(res);
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message || 'Could not load badge status.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    return () => {
      if (screenshotPreview) URL.revokeObjectURL(screenshotPreview);
    };
  }, [screenshotPreview]);

  const copyValue = async (field: 'paybill' | 'account' | 'amount', val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setNotice({ type: 'error', text: 'Please select an image screenshot (JPG, PNG, or WEBP).' });
      return;
    }
    if (screenshotPreview) URL.revokeObjectURL(screenshotPreview);
    setScreenshotFile(file);
    setScreenshotPreview(URL.createObjectURL(file));
    setNotice(null);
  };

  const handleSubmitProof = async (e: FormEvent) => {
    e.preventDefault();
    if (confirmationMessage.trim().length < 8) {
      setNotice({ type: 'error', text: 'Paste your full M-Pesa confirmation message.' });
      return;
    }
    if (!screenshotFile) {
      setNotice({ type: 'error', text: 'Upload a screenshot of your M-Pesa confirmation message.' });
      return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      const formData = new FormData();
      formData.append('paymentMethod', 'mpesa');
      formData.append('confirmationMessage', confirmationMessage.trim());
      formData.append('selectedCurrency', selectedCurrency.code);
      formData.append('quotedAmount', formattedLocalAmount);
      formData.append('screenshot', screenshotFile);
      await apiRequest('/api/badges/request', {
        method: 'POST',
        body: formData,
      });
      setConfirmationMessage('');
      setScreenshotFile(null);
      if (screenshotPreview) URL.revokeObjectURL(screenshotPreview);
      setScreenshotPreview('');
      setStep('method');
      setNotice({
        type: 'ok',
        text: 'Payment proof submitted! Nanogram will verify your M-Pesa confirmation and notify you.',
      });
      await loadStatus();
    } catch (err) {
      setNotice({ type: 'error', text: (err as Error).message || 'Could not submit request.' });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !status) {
    return (
      <div className="p-8 text-center ng-muted flex flex-col items-center gap-2">
        <Loader2 className="w-5 h-5 animate-spin" />
        <p className="text-sm">Loading verified badge status…</p>
      </div>
    );
  }

  const paybill = status?.mpesa.paybill || '522522';
  const accountNumber = status?.mpesa.accountNumber || '6234870026939877';

  return (
    <div className="space-y-4 pb-6">
      {/* Status Banner */}
      <div
        className="rounded-2xl border p-4 flex items-start gap-3"
        style={{ backgroundColor: 'var(--ng-surface)', borderColor: 'var(--ng-border)' }}
      >
        <div
          className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0"
          style={{
            background: 'linear-gradient(135deg, rgba(29,99,255,0.24), rgba(0,212,255,0.18))',
            boxShadow: '0 0 22px rgba(0,212,255,0.28)',
            border: '1px solid rgba(0,212,255,0.3)',
          }}
        >
          <VerifiedBadge className="w-6 h-6" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-base font-bold inline-flex items-center gap-1.5">
              <span>Verified Blue Badge</span>
              <BadgeCheck className="w-4 h-4 text-[#00D4FF]" />
            </h3>
            {status?.hasBadge ? (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-400">
                Active
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-white/10 ng-muted">
                Not verified
              </span>
            )}
          </div>
          {status?.hasBadge ? (
            <p className="text-xs ng-muted leading-relaxed">
              {status.badgeExpiresAt && status.daysRemaining
                ? `Your verified badge is active for ${status.daysRemaining} more day${status.daysRemaining === 1 ? '' : 's'} (resets automatically after 30 days so you can renew).`
                : 'Your account displays the blue verified badge across Nanogram.'}
            </p>
          ) : (
            <p className="text-xs ng-muted leading-relaxed">
              Stand out with the official blue checkmark on your profile, posts, and chats. Each purchase lasts{' '}
              <strong className="text-white">30 days</strong> and then resets so you can purchase again.
            </p>
          )}
        </div>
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

      {/* Pending Review Card */}
      {status?.pendingRequest && (
        <div
          className="rounded-2xl border p-4 space-y-2"
          style={{ backgroundColor: 'rgba(245, 158, 11, 0.08)', borderColor: 'rgba(245, 158, 11, 0.35)' }}
        >
          <div className="flex items-center gap-2 text-amber-300 text-sm font-semibold">
            <Clock className="w-4 h-4 shrink-0" />
            <span>Verification request pending review</span>
          </div>
          <p className="text-xs ng-muted leading-relaxed">
            Your M-Pesa confirmation message and screenshot were received. Once confirmed, Nanogram will approve your
            30-day badge and notify you right away.
          </p>
        </div>
      )}

      {/* Purchase / Renew Flow */}
      {!status?.pendingRequest && (
        <div
          className="rounded-2xl border p-4 space-y-4"
          style={{ backgroundColor: 'var(--ng-surface)', borderColor: 'var(--ng-border)' }}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-sm font-bold">
              {status?.hasBadge ? 'Renew or extend verified badge' : 'Choose payment method'}
            </h4>
            <span className="text-[11px] font-semibold text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20">
              $1.00 USD / 30 Days
            </span>
          </div>

          {/* Currency Selector & Price Box */}
          <div className="rounded-2xl border border-white/10 bg-black/20 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <span className="text-[11px] ng-muted block">Selected currency</span>
                <span className="text-xs font-semibold text-white">Choose your country's currency</span>
              </div>
              <div className="relative">
                <select
                  value={currencyCode}
                  onChange={(e) => handleSelectCurrency(e.target.value)}
                  className="rounded-xl bg-white/[0.08] hover:bg-white/[0.12] border border-white/15 px-3 py-1.5 text-xs font-semibold text-white outline-none cursor-pointer pr-7"
                >
                  {BADGE_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code} className="bg-neutral-900 text-white">
                      {c.flag} {c.code} · {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-baseline justify-between gap-2 rounded-xl bg-white/[0.04] p-3 border border-white/5">
              <div>
                <p className="text-[11px] ng-muted">
                  Badge Fee (30 Days){' '}
                  <span className="text-[10px] text-[#00D4FF]">
                    · {ratesLiveLabel === 'live' ? 'Live rate' : 'Est. rate'}
                  </span>
                </p>
                <p className="text-xl font-bold font-mono-num text-[#00D4FF] tracking-tight">
                  {formattedLocalAmount}
                </p>
              </div>
              <div className="text-right">
                <span className="text-[11px] ng-muted block">Standard base</span>
                <span className="text-xs font-semibold text-neutral-200 font-mono-num inline-flex items-center gap-1">
                  ${baseUsd.toFixed(2)} USD
                  <VerifiedBadge className="w-3.5 h-3.5" />
                </span>
              </div>
            </div>
          </div>

          {step === 'method' ? (
            <div className="space-y-3">
              {/* M-Pesa option */}
              <button
                type="button"
                onClick={() => setMethod('mpesa')}
                className={`w-full rounded-2xl border p-3.5 text-left transition-colors flex items-center justify-between gap-3 ${
                  method === 'mpesa'
                    ? 'border-emerald-500 bg-emerald-500/10'
                    : 'ng-border hover:bg-white/[0.04]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                    <Smartphone className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-bold">M-Pesa</div>
                    <div className="text-xs ng-muted">Pay via Paybill · Instant review</div>
                  </div>
                </div>
                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                    method === 'mpesa' ? 'border-emerald-500 bg-emerald-500 text-black' : 'border-white/25'
                  }`}
                >
                  {method === 'mpesa' && <Check className="w-3.5 h-3.5" />}
                </span>
              </button>

              {/* Binance coming soon */}
              <div
                aria-disabled="true"
                className="w-full rounded-2xl border p-3.5 flex items-center justify-between gap-3 opacity-60 cursor-not-allowed"
                style={{ borderColor: 'var(--ng-border)' }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                    <Wallet className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-bold">Binance</div>
                    <div className="text-xs ng-muted">Crypto checkout</div>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-amber-500/15 text-amber-300 shrink-0">
                  Coming soon
                </span>
              </div>

              {/* M-Pesa Payment Details */}
              {method === 'mpesa' && (
                <div className="rounded-2xl bg-black/25 border border-white/10 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-emerald-400 text-xs font-bold uppercase tracking-wider">
                    <ShieldCheck className="w-4 h-4" />
                    <span>M-Pesa Paybill Instructions</span>
                  </div>

                  {/* Amount to pay row */}
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-emerald-500/[0.08] border border-emerald-500/20 px-3 py-2.5">
                    <div>
                      <p className="text-[11px] text-emerald-400 font-semibold">Amount to Pay ($1.00 Badge)</p>
                      <p className="text-base font-bold font-mono-num text-emerald-300">
                        {selectedCurrency.code === 'KES'
                          ? `KSh ${kesExact.toFixed(2)}`
                          : `${formattedLocalAmount} (KSh ${Math.round(kesExact)})`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void copyValue(
                          'amount',
                          selectedCurrency.code === 'KES'
                            ? String(Math.round(kesExact))
                            : String(Math.round(activeRate * baseUsd))
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                    >
                      {copiedField === 'amount' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedField === 'amount' ? 'Copied' : 'Copy'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-3 py-2.5">
                    <div>
                      <p className="text-[11px] ng-muted">Paybill Number</p>
                      <p className="text-base font-bold font-mono-num tracking-wide">{paybill}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyValue('paybill', paybill)}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                    >
                      {copiedField === 'paybill' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedField === 'paybill' ? 'Copied' : 'Copy'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-[11px] ng-muted">Account Number</p>
                      <p className="text-sm sm:text-base font-bold font-mono-num tracking-wide break-all">
                        {accountNumber}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyValue('account', accountNumber)}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                    >
                      {copiedField === 'account' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedField === 'account' ? 'Copied' : 'Copy'}
                    </button>
                  </div>

                  <p className="text-[11px] ng-muted leading-relaxed">
                    Once you complete payment via M-Pesa, tap <strong className="text-white">I sent it</strong> below
                    to submit your confirmation message and screenshot. The verified badge stays active for{' '}
                    <strong className="text-white">30 days</strong>.
                  </p>

                  <button
                    type="button"
                    onClick={() => {
                      setStep('proof');
                      setNotice(null);
                    }}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold transition-colors"
                  >
                    I sent it
                  </button>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmitProof(e)} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted block">
                  M-Pesa confirmation message
                </label>
                <textarea
                  rows={4}
                  value={confirmationMessage}
                  onChange={(e) => setConfirmationMessage(e.target.value)}
                  maxLength={1200}
                  required
                  placeholder="Paste the full M-Pesa SMS confirmation message here (e.g. TJK82AB123 Confirmed...)"
                  className="w-full rounded-xl bg-black/30 border border-white/15 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 resize-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold ng-muted block">
                  Screenshot of confirmation message
                </label>
                <label className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/25 bg-black/20 hover:bg-white/[0.04] p-4 cursor-pointer transition-colors">
                  {screenshotPreview ? (
                    <img
                      src={screenshotPreview}
                      alt="M-Pesa confirmation screenshot preview"
                      className="max-h-48 rounded-xl object-contain"
                    />
                  ) : (
                    <>
                      <ImagePlus className="w-6 h-6 ng-muted" />
                      <span className="text-xs font-semibold">Tap to upload screenshot</span>
                      <span className="text-[11px] ng-muted">JPG, PNG, or WEBP</span>
                    </>
                  )}
                  <input type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
                </label>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setStep('method')}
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
                  {submitting ? 'Submitting…' : 'Submit proof'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Request History */}
      {status && status.requests.length > 0 && (
        <div
          className="rounded-2xl border p-4 space-y-2.5"
          style={{ backgroundColor: 'var(--ng-surface)', borderColor: 'var(--ng-border)' }}
        >
          <h4 className="text-xs font-bold uppercase tracking-wider ng-muted">Badge Requests</h4>
          <div className="space-y-2">
            {status.requests.map((req) => (
              <div
                key={req.id}
                className="rounded-xl bg-black/20 border border-white/10 p-3 flex items-start justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-semibold truncate">
                    M-Pesa{req.quotedAmount ? ` · ${req.quotedAmount}` : ''} · {new Date(req.createdAt).toLocaleDateString()}
                  </p>
                  <p className="text-[11px] ng-muted line-clamp-2">{req.confirmationMessage}</p>
                  {req.adminNote && (
                    <p className="text-[11px] text-sky-300 mt-1">Nanogram: {req.adminNote}</p>
                  )}
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${
                    req.status === 'approved'
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : req.status === 'rejected'
                        ? 'bg-rose-500/15 text-rose-400'
                        : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {req.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
