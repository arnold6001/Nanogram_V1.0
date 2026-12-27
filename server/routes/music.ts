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
  trackExplicitness?: string;
}

export interface SafeMusicTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  coverUrl: string;
  previewUrl: string;
  durationSec: number;
  isExplicit: boolean;
}

function toSafeHttpsUrl(raw: unknown, allowedHosts?: string[]): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return '';
    if (
      allowedHosts &&
      !allowedHosts.some((host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`))
    ) {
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

function mapItunesTrack(item: ItunesTrack): SafeMusicTrack | null {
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
    isExplicit: item.trackExplicitness === 'explicit',
  };
}

async function fetchItunesTracks(query: string, limit = 15): Promise<SafeMusicTrack[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const upstream = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=${limit}`,
      { signal: controller.signal, headers: { Accept: 'application/json' } }
    );
    if (!upstream.ok) return [];
    const payload = (await upstream.json()) as { results?: ItunesTrack[] };
    const results = Array.isArray(payload.results) ? payload.results : [];
    return results.map(mapItunesTrack).filter((t): t is SafeMusicTrack => Boolean(t));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const FEED_CACHE_TTL_MS = 30 * 60 * 1000;
const feedCache = new Map<string, { at: number; tracks: SafeMusicTrack[] }>();

const FEED_SEEDS: Record<'for_you' | 'trending', string[]> = {
  for_you: [
    'Sean Paul Temperature',
    'The Weeknd Hardest To Love',
    'Ne-Yo Miss Independent',
    'Michael Jackson Human Nature',
    'twenty one pilots Stressed Out',
    'Burna Boy Last Last',
    'Michael Jackson Man in the Mirror',
    'Old Man Canyon It Just Comes and Goes',
  ],
  trending: [
    'Tyla Water',
    'Rema Calm Down',
    'Asake Lonely At The Top',
    'SZA Snooze',
    'Kendrick Lamar Luther',
    'Sabrina Carpenter Espresso',
    'Ayra Starr Rush',
    'Drake One Dance',
  ],
};

// GET /api/music/feed?tab=for_you|trending
// Returns real cached iTunes tracks with artwork & 30s playable previews for instant picker browsing
router.get('/feed', requireAuth, async (req, res) => {
  const tab = req.query.tab === 'trending' ? 'trending' : 'for_you';
  const cached = feedCache.get(tab);
  if (cached && Date.now() - cached.at < FEED_CACHE_TTL_MS && cached.tracks.length > 0) {
    res.json({ tracks: cached.tracks });
    return;
  }

  const seeds = FEED_SEEDS[tab];
  const batches = await Promise.all(seeds.map((seed) => fetchItunesTracks(seed, 3)));
  const seen = new Set<string>();
  const tracks: SafeMusicTrack[] = [];

  for (const batch of batches) {
    for (const track of batch) {
      const dedupeKey = `${track.title.toLowerCase()}::${track.artist.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      tracks.push(track);
      break;
    }
  }
  // Fill remaining slots up to 14 with extra results from the batches
  if (tracks.length < 12) {
    for (const batch of batches) {
      for (const track of batch) {
        const dedupeKey = `${track.title.toLowerCase()}::${track.artist.toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        tracks.push(track);
        if (tracks.length >= 14) break;
      }
      if (tracks.length >= 14) break;
    }
  }

  if (tracks.length > 0) {
    feedCache.set(tab, { at: Date.now(), tracks });
  }
  res.json({ tracks });
});

// GET /api/music/search?q=<query>
// Proxies iTunes Search API for real 30-second song previews (no API key needed)
router.get('/search', requireAuth, async (req, res) => {
  const query = String(req.query.q || '').trim().slice(0, 100);
  if (query.length < 2) {
    res.json({ tracks: [] });
    return;
  }

  try {
    const tracks = await fetchItunesTracks(query, 20);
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
