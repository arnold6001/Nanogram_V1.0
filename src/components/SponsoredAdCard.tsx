import { useEffect, useRef } from 'react';
import { ArrowUpRight, Megaphone, Pin } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AdItem, PublicAdSettings } from '../types';
import { Avatar } from './Avatar';
import { MediaFrame } from './MediaFrame';
import { RichText } from './RichText';
import { VerifiedBadge } from './VerifiedBadge';

interface SponsoredAdCardProps {
  ad: AdItem;
  variant?: 'post' | 'insight';
  onNavigate: (path: string) => void;
}

export function SponsoredAdCard({ ad, variant = 'post', onNavigate }: SponsoredAdCardProps) {
  const impressionLoggedRef = useRef<number | null>(null);

  useEffect(() => {
    if (impressionLoggedRef.current === ad.id) return;
    impressionLoggedRef.current = ad.id;
    void apiRequest(`/api/ads/${ad.id}/impression`, { method: 'POST' }).catch(() => {});
  }, [ad.id]);

  const handleCtaClick = () => {
    void apiRequest(`/api/ads/${ad.id}/click`, { method: 'POST' }).catch(() => {});
    if (ad.targetUrl) {
      const anchor = document.createElement('a');
      anchor.href = ad.targetUrl;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } else {
      onNavigate(`/profile/${encodeURIComponent(ad.advertiser.username)}`);
    }
  };

  if (variant === 'insight') {
    return (
      <section className="relative h-full min-h-[70vh] w-full snap-start snap-always flex items-center justify-center bg-black overflow-hidden rounded-2xl">
        {ad.mediaKind === 'video' ? (
          <video
            src={ad.mediaUrl}
            autoPlay
            muted
            loop
            playsInline
            className="w-full h-full object-cover"
          />
        ) : (
          <img
            src={ad.mediaUrl}
            alt={ad.caption || `Sponsored by ${ad.advertiser.displayName}`}
            className="w-full h-full object-cover"
          />
        )}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-black/35" />

        <div className="absolute top-4 left-4 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/65 backdrop-blur-sm border border-white/15 text-[11px] font-bold text-white">
          <Megaphone className="w-3.5 h-3.5 text-amber-400" />
          <span>Sponsored</span>
        </div>

        <div className="absolute bottom-5 inset-x-4 space-y-3 text-white">
          <button
            type="button"
            onClick={() => onNavigate(`/profile/${encodeURIComponent(ad.advertiser.username)}`)}
            className="flex items-center gap-2.5 text-left"
          >
            <Avatar src={ad.advertiser.avatarUrl} name={ad.advertiser.displayName} size="sm" />
            <div className="min-w-0">
              <div className="flex items-center gap-1 text-sm font-bold leading-tight">
                <span className="truncate">{ad.advertiser.displayName}</span>
                {ad.advertiser.hasBadge && <VerifiedBadge size="xs" />}
              </div>
              <div className="text-[11px] text-white/75">@{ad.advertiser.username} · Sponsored</div>
            </div>
          </button>

          {ad.caption && (
            <p className="text-xs leading-relaxed text-white/90 line-clamp-3">{ad.caption}</p>
          )}

          <button
            type="button"
            onClick={handleCtaClick}
            className="w-full py-3 px-4 rounded-xl bg-[#0095f6] hover:bg-[#1aa3ff] text-white text-sm font-bold flex items-center justify-between transition-colors shadow-lg"
          >
            <span>{ad.ctaLabel || 'Visit Site'}</span>
            <ArrowUpRight className="w-4 h-4 shrink-0" />
          </button>
        </div>
      </section>
    );
  }

  return (
    <article
      className="ng-surface border rounded-2xl overflow-hidden"
      style={{ borderColor: 'var(--ng-border)' }}
    >
      {/* Header */}
      <div className="px-4 py-3 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onNavigate(`/profile/${encodeURIComponent(ad.advertiser.username)}`)}
          className="flex items-center gap-2.5 min-w-0 text-left"
        >
          <Avatar src={ad.advertiser.avatarUrl} name={ad.advertiser.displayName} size="md" />
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-sm font-bold leading-tight">
              <span className="truncate">{ad.advertiser.username}</span>
              {ad.advertiser.hasBadge && <VerifiedBadge size="xs" />}
            </div>
            <div className="inline-flex items-center gap-1 text-[11px] font-semibold ng-muted">
              <Megaphone className="w-3 h-3 text-amber-400" />
              <span>Sponsored</span>
            </div>
          </div>
        </button>

        <span
          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide shrink-0"
          style={{
            backgroundColor: ad.isPinnedTop ? 'rgba(0,212,255,0.14)' : 'rgba(245,158,11,0.14)',
            color: ad.isPinnedTop ? '#00D4FF' : '#f59e0b',
          }}
        >
          {ad.isPinnedTop && <Pin className="w-2.5 h-2.5" />}
          {ad.isPinnedTop ? 'Pinned Sponsored' : 'Ad'}
        </span>
      </div>

      {/* Media */}
      {ad.mediaUrl && (
        <div className="bg-black">
          {ad.mediaKind === 'video' ? (
            <MediaFrame src={ad.mediaUrl} kind="video" alt={ad.caption || 'Sponsored video'} />
          ) : (
            <img
              src={ad.mediaUrl}
              alt={ad.caption || `Sponsored post by ${ad.advertiser.displayName}`}
              className="w-full max-h-[540px] object-cover"
              loading="lazy"
            />
          )}
        </div>
      )}

      {/* Action Button Bar */}
      <button
        type="button"
        onClick={handleCtaClick}
        className="w-full px-4 py-3 flex items-center justify-between gap-2 text-sm font-bold transition-opacity hover:opacity-90 border-y ng-border"
        style={{ backgroundColor: 'var(--ng-brand-blue)', color: '#ffffff' }}
      >
        <span className="truncate">{ad.ctaLabel || 'Visit Site'}</span>
        <span className="inline-flex items-center gap-1 text-xs font-semibold opacity-95 shrink-0">
          {ad.targetUrl ? (() => {
            try {
              return new URL(ad.targetUrl).hostname.replace(/^www\./, '');
            } catch {
              return 'Open';
            }
          })() : 'View profile'}
          <ArrowUpRight className="w-4 h-4" />
        </span>
      </button>

      {/* Caption */}
      {ad.caption && (
        <div className="px-4 py-3 text-sm leading-relaxed">
          <button
            type="button"
            onClick={() => onNavigate(`/profile/${encodeURIComponent(ad.advertiser.username)}`)}
            className="font-bold mr-1.5 hover:underline"
          >
            {ad.advertiser.username}
          </button>
          <RichText text={ad.caption} onNavigate={onNavigate} />
        </div>
      )}
    </article>
  );
}

interface AdBannerCardProps {
  settings: PublicAdSettings;
}

export function AdBannerCard({ settings }: AdBannerCardProps) {
  const insRef = useRef<HTMLModElement | null>(null);
  const hasAdsense = Boolean(settings.adsensePublisherId && settings.adsenseSlotId);
  const hasCustomBanner = Boolean(settings.customBannerUrl);

  useEffect(() => {
    if (!hasAdsense) return;
    const pubId = settings.adsensePublisherId;
    const scriptId = 'ng-adsense-script';
    if (!document.getElementById(scriptId)) {
      const s = document.createElement('script');
      s.id = scriptId;
      s.async = true;
      s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(pubId)}`;
      s.crossOrigin = 'anonymous';
      document.head.appendChild(s);
    }
    try {
      const w = window as unknown as { adsbygoogle?: unknown[] };
      (w.adsbygoogle = w.adsbygoogle || []).push({});
    } catch {
      // AdSense script blocked or not yet loaded
    }
  }, [hasAdsense, settings.adsensePublisherId, settings.adsenseSlotId]);

  if (!hasAdsense && !hasCustomBanner) return null;

  return (
    <article
      className="ng-surface border rounded-2xl overflow-hidden"
      style={{ borderColor: 'var(--ng-border)' }}
    >
      <div className="px-4 py-2 flex items-center justify-between border-b ng-border">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold ng-muted">
          <Megaphone className="w-3 h-3 text-amber-400" />
          <span>{settings.customBannerTitle || 'Sponsored'}</span>
        </span>
        <span
          className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide"
          style={{ backgroundColor: 'rgba(245,158,11,0.14)', color: '#f59e0b' }}
        >
          Ad
        </span>
      </div>

      {hasAdsense ? (
        <div className="p-3 min-h-[110px] flex items-center justify-center bg-black/10">
          <ins
            ref={insRef}
            className="adsbygoogle"
            style={{ display: 'block', width: '100%' }}
            data-ad-client={settings.adsensePublisherId}
            data-ad-slot={settings.adsenseSlotId}
            data-ad-format="auto"
            data-full-width-responsive="true"
          />
        </div>
      ) : (
        <a
          href={settings.customBannerTargetUrl || '#'}
          target={settings.customBannerTargetUrl ? '_blank' : undefined}
          rel={settings.customBannerTargetUrl ? 'noopener noreferrer' : undefined}
          className="block bg-black hover:opacity-95 transition-opacity"
        >
          <img
            src={settings.customBannerUrl}
            alt={settings.customBannerTitle || 'Sponsored banner'}
            className="w-full max-h-[320px] object-cover"
            loading="lazy"
          />
        </a>
      )}
    </article>
  );
}

