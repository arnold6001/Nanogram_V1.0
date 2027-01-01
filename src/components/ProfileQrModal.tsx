import { useMemo, useState } from 'react';
import { Check, Copy, Download, QrCode, X } from 'lucide-react';
import { buildPublicUrl } from '../lib/appUrl';
import { generateQrMatrix } from './PostQrModal';

interface ProfileQrModalProps {
  username: string;
  displayName: string;
  onClose?: () => void;
  embedded?: boolean;
}

export function ProfileQrModal({
  username,
  displayName,
  onClose,
  embedded = false,
}: ProfileQrModalProps) {
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const shareUrl = buildPublicUrl(`/profile/${encodeURIComponent(username)}`);
  const matrix = useMemo(() => generateQrMatrix(shareUrl), [shareUrl]);

  const handleCopy = () => {
    void navigator.clipboard
      ?.writeText(shareUrl)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {});
  };

  const handleDownloadPng = () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const size = 640;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = 780;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#0b0d10';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = '#141922';
      ctx.beginPath();
      ctx.roundRect(40, 40, size - 80, canvas.height - 80, 36);
      ctx.fill();

      const qrBox = 400;
      const qrLeft = (size - qrBox) / 2;
      const qrTop = 148;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(qrLeft - 24, qrTop - 24, qrBox + 48, qrBox + 48, 28);
      ctx.fill();

      const modSize = qrBox / matrix.length;
      ctx.fillStyle = '#0b0d10';
      matrix.forEach((row, r) => {
        row.forEach((cell, c) => {
          if (cell) {
            ctx.fillRect(
              qrLeft + c * modSize,
              qrTop + r * modSize,
              Math.ceil(modSize),
              Math.ceil(modSize)
            );
          }
        });
      });

      ctx.fillStyle = '#5b9bff';
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('NANOGRAM PASS', size / 2, 96);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 30px system-ui, sans-serif';
      ctx.fillText(displayName || `@${username}`, size / 2, 636);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '20px system-ui, sans-serif';
      ctx.fillText(`@${username}`, size / 2, 672);

      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `nanogram-pass-${username}.png`;
      a.click();
    } finally {
      setDownloading(false);
    }
  };

  const card = (
    <div
      className={
        embedded
          ? 'w-full ng-surface border ng-border rounded-3xl p-5 space-y-4'
          : 'w-full max-w-sm bg-[#12161d] text-white border border-white/10 rounded-3xl p-5 space-y-4 shadow-2xl'
      }
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <QrCode className="w-5 h-5" style={{ color: 'var(--ng-brand-blue)' }} />
          <h2 className="font-display text-base font-bold">My Nanogram QR Pass</h2>
        </div>
        {!embedded && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR pass"
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="rounded-2xl bg-[#141a24] border border-white/10 p-5 flex flex-col items-center gap-3.5 text-white">
        <div className="p-3.5 rounded-2xl bg-white shadow-xl">
          <svg
            viewBox={`0 0 ${matrix.length} ${matrix.length}`}
            className="w-48 h-48 block"
            shapeRendering="crispEdges"
            role="img"
            aria-label={`QR pass for @${username}`}
          >
            <rect width={matrix.length} height={matrix.length} fill="#ffffff" />
            {matrix.map((row, r) =>
              row.map((cell, c) =>
                cell ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#0b0d10" /> : null
              )
            )}
          </svg>
        </div>
        <div className="text-center space-y-0.5 max-w-full">
          <div className="text-sm font-bold truncate">{displayName || `@${username}`}</div>
          <div className="text-xs text-white/60">@{username}</div>
          <div className="text-[11px] text-white/45 break-all pt-1">{shareUrl}</div>
        </div>
      </div>

      <p className="text-xs ng-muted text-center">
        Anyone can scan this QR pass with their camera to open your profile directly on Nanogram.
      </p>

      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center justify-center gap-1.5 py-3 rounded-2xl ng-surface-alt border ng-border text-xs font-semibold min-h-[44px]"
        >
          {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
          <span>{copied ? 'Link copied' : 'Copy link'}</span>
        </button>
        <button
          type="button"
          disabled={downloading}
          onClick={handleDownloadPng}
          className="inline-flex items-center justify-center gap-1.5 py-3 rounded-2xl ng-btn-primary text-xs font-semibold min-h-[44px]"
        >
          <Download className="w-4 h-4" />
          <span>Save PNG pass</span>
        </button>
      </div>
    </div>
  );

  if (embedded) return card;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      {card}
    </div>
  );
}
