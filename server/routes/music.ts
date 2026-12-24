import { Router } from 'express';
import { requireAuth } from '../middleware.ts';

const router = Router();

interface ItunesTrack {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackTimeMillis?: number;
}

function toSafeHttpsUrl(raw: unknown, allowedHosts?: string[]): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return '';
    if (allowedHosts && !allowedHosts.some((host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`))) {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

function upgradeArtworkUrl(raw: unknown): string {
  const safe = toSafeHttpsUrl(raw, ['mzstatic.com', 'itunes.apple.com']);
  if (!safe) return '';
  return safe.replace(/\/100x100bb\.(jpg|png|webp)$/i, '/300x300bb.$1');
}

// GET /api/music/search?q=<query>
// Proxies iTunes Search API for real 30-second song previews (no API key needed)
router.get('/search', requireAuth, async (req, res) => {
  const query = String(req.query.q || '').trim().slice(0, 100);
  if (query.length < 2) {
    res.json({ tracks: [] });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const upstream = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=10`,
      { signal: controller.signal, headers: { Accept: 'application/json' } }
    );
    clearTimeout(timer);

    if (!upstream.ok) {
      res.status(502).json({ error: 'Music catalog is temporarily unavailable.' });
      return;
    }

    const payload = (await upstream.json()) as { results?: ItunesTrack[] };
    const results = Array.isArray(payload.results) ? payload.results : [];

    const tracks = results
      .map((item) => {
        const previewUrl = toSafeHttpsUrl(item.previewUrl, [
          'audio-ssl.itunes.apple.com',
          'audio.itunes.apple.com',
          'itunes.apple.com',
        ]);
        const title = String(item.trackName || '').trim().slice(0, 80);
        const artist = String(item.artistName || '').trim().slice(0, 60);
        if (!previewUrl || !title || !artist) return null;
        return {
          id: String(item.trackId || `${title}-${artist}`),
          title,
          artist,
          album: String(item.collectionName || '').trim().slice(0, 80),
          coverUrl: upgradeArtworkUrl(item.artworkUrl100),
          previewUrl,
          durationSec: Math.round((Number(item.trackTimeMillis) || 30000) / 1000),
        };
      })
      .filter((t): t is NonNullable<typeof t> => Boolean(t));

    res.json({ tracks });
  } catch {
    res.status(502).json({ error: 'Could not reach the music catalog right now.' });
  }
});

// GET /api/music/lyrics?artist=<artist>&title=<title>
// Fetches real plain or time-synced lyrics from LRCLIB (free, no API key needed)
router.get('/lyrics', requireAuth, async (req, res) => {
  const artist = String(req.query.artist || '').trim().slice(0, 60);
  const title = String(req.query.title || '').trim().slice(0, 80);
  if (!title) {
    res.json({ found: false, plainLyrics: '', syncedLyrics: '' });
    return;
  }

  const clampLyrics = (val: unknown): string => {
    if (typeof val !== 'string') return '';
    return val.trim().slice(0, 1180);
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);

    let data: { plainLyrics?: string; syncedLyrics?: string } | null = null;

    if (artist) {
      const exactRes = await fetch(
        `https://lrclib.net/api/get?artist_name=${encodeURIComponent(artist)}&track_name=${encodeURIComponent(title)}`,
        { signal: controller.signal, headers: { Accept: 'application/json' } }
      );
      if (exactRes.ok) {
        data = (await exactRes.json()) as { plainLyrics?: string; syncedLyrics?: string };
      }
    }

    if (!data || (!data.syncedLyrics && !data.plainLyrics)) {
      const q = `${title} ${artist}`.trim();
      const searchRes = await fetch(
        `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`,
        { signal: controller.signal, headers: { Accept: 'application/json' } }
      );
      if (searchRes.ok) {
        const list = (await searchRes.json()) as Array<{ plainLyrics?: string; syncedLyrics?: string }>;
        if (Array.isArray(list) && list.length > 0) {
          data = list.find((item) => item.syncedLyrics) || list.find((item) => item.plainLyrics) || null;
        }
      }
    }

    clearTimeout(timer);

    const syncedLyrics = clampLyrics(data?.syncedLyrics);
    const plainLyrics = clampLyrics(data?.plainLyrics);
    res.json({
      found: Boolean(syncedLyrics || plainLyrics),
      plainLyrics,
      syncedLyrics,
    });
  } catch {
    res.json({ found: false, plainLyrics: '', syncedLyrics: '' });
  }
});

export default router;
