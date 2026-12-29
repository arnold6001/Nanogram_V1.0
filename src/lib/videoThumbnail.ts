import { useEffect, useState } from 'react';
import { isSafeUrl } from './format';

const MAX_CACHE_ENTRIES = 120;
const thumbnailCache = new Map<string, string>();
const inflightExtractions = new Map<string, Promise<string | null>>();

const queue: Array<() => void> = [];
let activeCount = 0;
const MAX_CONCURRENT = 2;

function runQueued<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeCount += 1;
      task()
        .then(resolve, reject)
        .finally(() => {
          activeCount = Math.max(0, activeCount - 1);
          const next = queue.shift();
          if (next) next();
        });
    };
    if (activeCount < MAX_CONCURRENT) {
      start();
    } else {
      queue.push(start);
    }
  });
}

function storeInCache(src: string, dataUrl: string): void {
  if (thumbnailCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = thumbnailCache.keys().next().value;
    if (oldestKey) thumbnailCache.delete(oldestKey);
  }
  thumbnailCache.set(src, dataUrl);
}

export function getCachedVideoThumbnail(src: string): string | null {
  return thumbnailCache.get(src) || null;
}

export function withInitialFrameHint(src: string): string {
  if (!src || src.startsWith('blob:') || src.startsWith('data:') || src.includes('#')) {
    return src;
  }
  return `${src}#t=0.1`;
}

export function extractVideoThumbnail(src: string): Promise<string | null> {
  if (typeof document === 'undefined' || !isSafeUrl(src)) {
    return Promise.resolve(null);
  }
  const cached = thumbnailCache.get(src);
  if (cached) return Promise.resolve(cached);

  const pending = inflightExtractions.get(src);
  if (pending) return pending;

  const job = runQueued<string | null>(
    () =>
      new Promise((resolve) => {
        const video = document.createElement('video');
        let settled = false;
        let timeoutId = 0;

        const finish = (result: string | null) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeoutId);
          video.onloadedmetadata = null;
          video.onloadeddata = null;
          video.onseeked = null;
          video.onerror = null;
          try {
            video.pause();
            video.removeAttribute('src');
            video.load();
          } catch {
            // ignore cleanup errors
          }
          if (result) storeInCache(src, result);
          resolve(result);
        };

        const captureFrame = () => {
          try {
            const vw = video.videoWidth;
            const vh = video.videoHeight;
            if (!vw || !vh) {
              finish(null);
              return;
            }
            const maxDim = 480;
            const scale = Math.min(1, maxDim / Math.max(vw, vh));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(vw * scale));
            canvas.height = Math.max(1, Math.round(vh * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              finish(null);
              return;
            }
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.74);
            finish(dataUrl && dataUrl.startsWith('data:image/') ? dataUrl : null);
          } catch {
            // Tainted cross-origin canvas or unsupported codec; fall back gracefully
            finish(null);
          }
        };

        timeoutId = window.setTimeout(() => {
          if (video.readyState >= 2) {
            captureFrame();
          } else {
            finish(null);
          }
        }, 4500);

        if (src.startsWith('http://') || src.startsWith('https://')) {
          try {
            const parsed = new URL(src, window.location.origin);
            if (parsed.origin !== window.location.origin) {
              video.crossOrigin = 'anonymous';
            }
          } catch {
            // ignore URL parse error
          }
        }

        video.muted = true;
        video.playsInline = true;
        video.preload = 'auto';

        video.onloadedmetadata = () => {
          const targetSec =
            Number.isFinite(video.duration) && video.duration > 0
              ? Math.min(0.2, Math.max(0.04, video.duration * 0.04))
              : 0.1;
          try {
            video.currentTime = targetSec;
          } catch {
            // wait for loadeddata if seek fails immediately
          }
        };

        video.onseeked = () => {
          captureFrame();
        };

        video.onloadeddata = () => {
          // If seeking wasn't needed or completed silently, capture current frame shortly
          window.setTimeout(() => {
            if (!settled && video.readyState >= 2) {
              captureFrame();
            }
          }, 120);
        };

        video.onerror = () => finish(null);
        video.src = src;
      })
  ).finally(() => {
    inflightExtractions.delete(src);
  });

  inflightExtractions.set(src, job);
  return job;
}

export function useVideoThumbnail(src: string, enabled: boolean): string | null {
  const [posterUrl, setPosterUrl] = useState<string | null>(() =>
    enabled ? getCachedVideoThumbnail(src) : null
  );

  useEffect(() => {
    if (!enabled || !src) {
      setPosterUrl(null);
      return;
    }
    const cached = getCachedVideoThumbnail(src);
    if (cached) {
      setPosterUrl(cached);
      return;
    }
    let cancelled = false;
    void extractVideoThumbnail(src).then((result) => {
      if (!cancelled && result) {
        setPosterUrl(result);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [src, enabled]);

  return posterUrl;
}
