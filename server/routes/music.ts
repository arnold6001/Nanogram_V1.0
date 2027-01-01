import path from 'path';
import { Router } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { saveUploadedMedia } from '../megaStorage.ts';
import { uploadAudioTrack } from '../uploads.ts';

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
    // iTunes preview streams are 30-second AAC clips; keeping durationSec at 30 ensures
    // trimmer sliders always stay within playable audio bounds.
    durationSec: 30,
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

const FEED_CACHE_TTL_MS = 10 * 60 * 1000;
const feedCache = new Map<string, { at: number; tracks: SafeMusicTrack[] }>();

const FEED_SEEDS: Record<'for_you' | 'trending', string[]> = {
  for_you: [
    'Burna Boy Last Last',
    'Wizkid Essence',
    'Sauti Sol Suzanna',
    'Bien Inauma',
    'Nyashinski Malaika',
    'Otile Brown Chaguo La Moyo',
    'Omah Lay Soso',
    'Ruger Asiwaju',
    'The Weeknd Blinding Lights',
    'The Weeknd Hardest To Love',
    'Sean Paul Temperature',
    'Ne-Yo Miss Independent',
    'Michael Jackson Human Nature',
    'Michael Jackson Man in the Mirror',
    'Chris Brown Sensational',
    'Rihanna Diamonds',
    'twenty one pilots Stressed Out',
    'Diamond Platnumz Yatapita',
    'Harmonize Single Again',
    'Zuchu Sukari',
    'Fireboy DML Peru',
    'Crayon Ngozi',
    'Khaligraph Jones Yego',
    'Nviiri The Storyteller Pombe Sigara',
    'Bensoul Nairobi',
    'Drake Passionfruit',
    'Frank Ocean Pink + White',
    'SZA Kill Bill',
    'Daniel Caesar Best Part',
    'Giveon Heartbreak Anniversary',
  ],
  trending: [
    'Tyla Water',
    'Tyla Push 2 Start',
    'Rema Calm Down',
    'Rema Benin Boys',
    'Asake Lonely At The Top',
    'Asake Active',
    'Ayra Starr Rush',
    'Ayra Starr Commas',
    'SZA Snooze',
    'Kendrick Lamar Luther',
    'Kendrick Lamar Not Like Us',
    'Sabrina Carpenter Espresso',
    'Sabrina Carpenter Please Please Please',
    'Drake One Dance',
    'Billie Eilish Birds of a Feather',
    'Central Cee Sprinter',
    'Travis Scott FE!N',
    'Future Like That',
    'Doja Cat Agora Hills',
    'Davido Unavailable',
    'Davido Feel',
    'Tems Me & U',
    'Kizz Daniel Twe Twe',
    'Odumodublvck Declan Rice',
    'Bien Too Easy',
    'Diamond Platnumz Komasava',
    'Ariana Grande We Cant Be Friends',
    'Rosé APT',
  ],
};

function shuffleArray<T>(input: T[]): T[] {
  const arr = [...input];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

async function fetchItunesTracksWithOffset(
  query: string,
  limit = 6,
  offset = 0
): Promise<SafeMusicTrack[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const bust = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const upstream = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=${limit}&offset=${offset}&_=${bust}`,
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

// GET /api/music/feed?tab=for_you|trending&refresh=1&seed=<ts>
// Always returns a fresh, randomized mix across Afrobeats, hip-hop, pop, and regional favorites
router.get('/feed', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const tab = req.query.tab === 'trending' ? 'trending' : 'for_you';
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true' || Boolean(req.query.seed);

  if (!forceRefresh) {
    const cached = feedCache.get(tab);
    if (cached && Date.now() - cached.at < FEED_CACHE_TTL_MS && cached.tracks.length > 0) {
      res.json({ tracks: shuffleArray(cached.tracks) });
      return;
    }
  }

  const allSeeds = FEED_SEEDS[tab];
  // Pick 9 random seeds each refresh so every open feels completely fresh
  const pickedSeeds = shuffleArray(allSeeds).slice(0, 9);
  const batches = await Promise.all(
    pickedSeeds.map((seed) => {
      const randomOffset = Math.random() < 0.35 ? Math.floor(Math.random() * 4) : 0;
      return fetchItunesTracksWithOffset(seed, 5, randomOffset);
    })
  );

  const seen = new Set<string>();
  const tracks: SafeMusicTrack[] = [];

  for (const batch of batches) {
    const shuffledBatch = shuffleArray(batch);
    for (const track of shuffledBatch) {
      const dedupeKey = `${track.title.toLowerCase()}::${track.artist.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      tracks.push(track);
      break;
    }
  }

  if (tracks.length < 14) {
    for (const batch of batches) {
      for (const track of shuffleArray(batch)) {
        const dedupeKey = `${track.title.toLowerCase()}::${track.artist.toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        tracks.push(track);
        if (tracks.length >= 16) break;
      }
      if (tracks.length >= 16) break;
    }
  }

  const finalTracks = shuffleArray(tracks);
  if (finalTracks.length > 0) {
    feedCache.set(tab, { at: Date.now(), tracks: finalTracks });
  }
  res.json({ tracks: finalTracks });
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

// POST /api/music/upload — Upload a user audio file (.mp3, .m4a, .aac, .ogg, .wav, .webm, .flac)
router.post('/upload', requireAuth, uploadAudioTrack.single('audio'), async (req: AuthedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Choose an audio file to upload.' });
    return;
  }
  const previewUrl = await saveUploadedMedia('audio', req.file);
  const rawBaseName = path.basename(req.file.originalname || 'Track', path.extname(req.file.originalname || ''));
  const title = String(req.body?.title || rawBaseName || 'Original audio').trim().slice(0, 80);
  const artist = String(req.body?.artist || req.user?.display_name || req.user?.username || 'Original audio')
    .trim()
    .slice(0, 60);
  const parsedDuration = Number(req.body?.durationSec || 30);
  const durationSec = Number.isFinite(parsedDuration) && parsedDuration > 0
    ? Math.max(5, Math.min(600, Math.round(parsedDuration)))
    : 30;

  const track: SafeMusicTrack = {
    id: `upload-${Date.now()}`,
    title: title || 'Original audio',
    artist: artist || 'Original audio',
    album: 'Uploaded audio',
    coverUrl: '',
    previewUrl,
    durationSec,
    isExplicit: false,
  };

  res.status(201).json({ track });
});

// GET /api/music/stream?url=<encoded_itunes_url>
// Same-origin SSRF-safe Range proxy that normalizes `audio/x-m4p` -> `audio/mp4` so
// <audio> playback and timeline trimming/seeking work reliably on every browser.
router.get('/stream', async (req, res) => {
  const safeUrl = toSafeHttpsUrl(req.query.url, [
    'audio-ssl.itunes.apple.com',
    'audio.itunes.apple.com',
    'itunes.apple.com',
  ]);
  if (!safeUrl) {
    res.status(400).json({ error: 'Invalid or unsupported audio stream URL.' });
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const headers: Record<string, string> = {};
    if (typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/i.test(req.headers.range.trim())) {
      headers.Range = req.headers.range.trim();
    }
    const upstream = await fetch(safeUrl, { headers, signal: controller.signal });
    if (!upstream.ok && upstream.status !== 206) {
      res.status(upstream.status || 502).json({ error: 'Audio stream unavailable.' });
      return;
    }

    const rawType = (upstream.headers.get('content-type') || '').toLowerCase();
    let contentType = 'audio/mp4';
    if (rawType.includes('mpeg') || rawType.includes('mp3')) contentType = 'audio/mpeg';
    else if (rawType.includes('ogg')) contentType = 'audio/ogg';
    else if (rawType.includes('wav')) contentType = 'audio/wav';
    else if (rawType.includes('webm')) contentType = 'audio/webm';

    res.status(upstream.status === 206 ? 206 : 200);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Length', String(buf.length));
    res.send(buf);
  } catch {
    res.status(502).json({ error: 'Could not stream audio track.' });
  } finally {
    clearTimeout(timer);
  }
});

export default router;
