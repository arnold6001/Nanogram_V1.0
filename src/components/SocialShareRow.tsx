import { Check, Loader2, PlusCircle } from 'lucide-react';

interface SocialShareRowProps {
  url: string;
  text: string;
  onShareToChronicle?: () => void;
  chronicleBusy?: boolean;
  chronicleAdded?: boolean;
  onNotice?: (message: string) => void;
  onExternalClick?: (platform: string) => void;
}

function copyTextSilently(value: string) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(value).catch(() => {});
  }
}

export function SocialShareRow({
  url,
  text,
  onShareToChronicle,
  chronicleBusy = false,
  chronicleAdded = false,
  onNotice,
  onExternalClick,
}: SocialShareRowProps) {
  const combined = text ? `${text} ${url}` : url;

  const platforms: Array<{
    id: string;
    label: string;
    href: string;
    bg: string;
    copyFirst?: boolean;
    icon: React.ReactNode;
  }> = [
    {
      id: 'whatsapp',
      label: 'WhatsApp',
      href: `https://wa.me/?text=${encodeURIComponent(combined)}`,
      bg: '#25D366',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current" aria-hidden="true">
          <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38a9.9 9.9 0 0 0 4.79 1.22h.01c5.46 0 9.91-4.45 9.91-9.91C21.96 6.45 17.5 2 12.04 2Zm5.78 14.07c-.24.67-1.4 1.28-1.93 1.36-.49.07-1.12.1-1.81-.11-.42-.13-.95-.31-1.64-.61-2.88-1.24-4.76-4.14-4.9-4.33-.14-.19-1.17-1.56-1.17-2.97s.74-2.1 1-2.39c.26-.29.57-.36.76-.36h.55c.18 0 .41-.07.64.49.24.57.82 1.98.89 2.12.07.14.12.31.02.5-.1.19-.14.31-.29.48-.14.17-.3.38-.43.51-.14.14-.29.3-.12.59.17.29.74 1.22 1.59 1.98 1.09.97 2.01 1.27 2.3 1.42.29.14.46.12.62-.07.17-.19.72-.84.91-1.12.19-.29.38-.24.64-.14.26.1 1.67.79 1.96.93.29.14.48.22.55.34.07.12.07.7-.17 1.37Z" />
        </svg>
      ),
    },
    {
      id: 'instagram',
      label: 'Instagram',
      href: 'https://www.instagram.com/',
      bg: 'linear-gradient(135deg, #feda75 0%, #fa7e1e 25%, #d62976 60%, #962fbf 85%, #4f5bd5 100%)',
      copyFirst: true,
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5 fill-none stroke-current stroke-[2]" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.5" cy="6.5" r="1" className="fill-current stroke-none" />
        </svg>
      ),
    },
    {
      id: 'tiktok',
      label: 'TikTok',
      href: 'https://www.tiktok.com/',
      bg: '#010101',
      copyFirst: true,
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current" aria-hidden="true">
          <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 0 0-.79-.05A6.34 6.34 0 0 0 3.15 15.2 6.34 6.34 0 0 0 9.49 21.5a6.34 6.34 0 0 0 6.34-6.34V8.73a8.19 8.19 0 0 0 4.76 1.52V6.79a4.83 4.83 0 0 1-1-.1Z" />
        </svg>
      ),
    },
    {
      id: 'facebook',
      label: 'Facebook',
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`,
      bg: '#1877F2',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current" aria-hidden="true">
          <path d="M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14c-.326-.043-1.557-.14-2.857-.14C11.928 2 10 3.657 10 6.7v2.8H7v4h3V22h4v-8.5Z" />
        </svg>
      ),
    },
    {
      id: 'x',
      label: 'X',
      href: `https://twitter.com/intent/tweet?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text || 'Check this out on Nanogram')}`,
      bg: '#14171A',
      icon: (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
        </svg>
      ),
    },
    {
      id: 'telegram',
      label: 'Telegram',
      href: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text || 'Check this out on Nanogram')}`,
      bg: '#229ED9',
      icon: (
        <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current" aria-hidden="true">
          <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
        </svg>
      ),
    },
  ];

  return (
    <div className="space-y-2">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-white/50 px-1">
        Share to
      </div>
      <div className="flex items-start gap-2.5 overflow-x-auto no-scrollbar pb-1">
        {onShareToChronicle && (
          <button
            type="button"
            disabled={chronicleBusy || chronicleAdded}
            onClick={onShareToChronicle}
            className="flex flex-col items-center gap-1.5 w-[68px] shrink-0 text-center group disabled:opacity-90"
          >
            <span
              className="w-11 h-11 rounded-full flex items-center justify-center text-white shadow-md transition-transform group-active:scale-95"
              style={{
                background: chronicleAdded ? '#10b981' : 'var(--ng-ring)',
              }}
            >
              {chronicleBusy ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : chronicleAdded ? (
                <Check className="w-5 h-5" strokeWidth={2.5} />
              ) : (
                <PlusCircle className="w-5 h-5" />
              )}
            </span>
            <span className="text-[10.5px] leading-tight text-white/85">
              {chronicleBusy ? 'Adding...' : chronicleAdded ? 'Added!' : 'Chronicles'}
            </span>
          </button>
        )}
        {platforms.map((platform) => (
          <a
            key={platform.id}
            href={platform.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              if (platform.copyFirst) {
                copyTextSilently(url);
                onNotice?.(`Link copied — paste in ${platform.label}!`);
              }
              onExternalClick?.(platform.id);
            }}
            className="flex flex-col items-center gap-1.5 w-[64px] shrink-0 text-center group"
          >
            <span
              className="w-11 h-11 rounded-full flex items-center justify-center text-white border border-white/15 shadow-md transition-transform group-active:scale-95"
              style={{ background: platform.bg }}
            >
              {platform.icon}
            </span>
            <span className="text-[10.5px] leading-tight text-white/85">{platform.label}</span>
          </a>
        ))}
      </div>
    </div>
  );
}

export { Check };
