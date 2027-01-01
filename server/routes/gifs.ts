import { Router } from 'express';

const router = Router();

export type GifMediaType = 'gifs' | 'stickers';

export interface GifResultItem {
  id: string;
  title: string;
  url: string;
  previewUrl: string;
  width: number;
  height: number;
  category: string;
  tags: string[];
  type?: GifMediaType;
}

// Built-in animated GIPHY fallback library used only when live GIPHY API is unreachable
const CURATED_GIFS: GifResultItem[] = [
  // TRENDING
  { id: 'cat-typing', title: 'Cat typing fast', url: 'https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif', previewUrl: 'https://media.giphy.com/media/JIX9t2j0ZTN9S/200w.gif', width: 200, height: 200, category: 'trending', tags: ['cat', 'typing', 'work', 'busy', 'trending', 'funny', 'animals'] },
  { id: 'mind-blown', title: 'Mind blown', url: 'https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/giphy.gif', previewUrl: 'https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/200w.gif', width: 200, height: 150, category: 'trending', tags: ['wow', 'mind blown', 'shocked', 'crazy', 'trending', 'reactions'] },
  { id: 'popcorn-drama', title: 'Watching drama', url: 'https://media.giphy.com/media/guufsF0Az3Lpu/giphy.gif', previewUrl: 'https://media.giphy.com/media/guufsF0Az3Lpu/200w.gif', width: 200, height: 150, category: 'trending', tags: ['popcorn', 'drama', 'watching', 'movie', 'trending', 'funny', 'memes'] },
  { id: 'vibing-cat', title: 'Vibing to music', url: 'https://media.giphy.com/media/GeimqsH0TLDt4tScGw/giphy.gif', previewUrl: 'https://media.giphy.com/media/GeimqsH0TLDt4tScGw/200w.gif', width: 200, height: 200, category: 'trending', tags: ['vibing', 'music', 'cat', 'nod', 'dance', 'song', 'trending', 'animals'] },
  { id: 'fire-hype', title: 'On fire hype', url: 'https://media.giphy.com/media/nrXif9YExO9EI/giphy.gif', previewUrl: 'https://media.giphy.com/media/nrXif9YExO9EI/200w.gif', width: 200, height: 150, category: 'trending', tags: ['fire', 'lit', 'hot', 'panic', 'hype', 'trending', 'memes'] },
  { id: 'siuuu-goal', title: 'Siuuu football celebration', url: 'https://media.giphy.com/media/hryis7A55UXZNCUTNA/giphy.gif', previewUrl: 'https://media.giphy.com/media/hryis7A55UXZNCUTNA/200w.gif', width: 200, height: 112, category: 'trending', tags: ['goal', 'football', 'soccer', 'win', 'ronaldo', 'celebrate', 'trending', 'sports'] },
  { id: 'drake-yes', title: 'Approved vibe', url: 'https://media.giphy.com/media/7WvAUvZZTRpSuudobh/giphy.gif', previewUrl: 'https://media.giphy.com/media/7WvAUvZZTRpSuudobh/200w.gif', width: 200, height: 200, category: 'trending', tags: ['hype', 'yes', 'drake', 'party', 'music', 'trending', 'memes'] },
  { id: 'shrek-smile', title: 'Cheeky smirk', url: 'https://media.giphy.com/media/TIGP3k4gNAqvza2KJK/giphy.gif', previewUrl: 'https://media.giphy.com/media/TIGP3k4gNAqvza2KJK/200w.gif', width: 200, height: 150, category: 'trending', tags: ['smile', 'funny', 'meme', 'smirk', 'trending', 'memes'] },

  // FUNNY
  { id: 'dog-side-eye', title: 'Suspicious side eye', url: 'https://media.giphy.com/media/H5C8CevNMbpBqNqFjl/giphy.gif', previewUrl: 'https://media.giphy.com/media/H5C8CevNMbpBqNqFjl/200w.gif', width: 200, height: 200, category: 'funny', tags: ['side eye', 'awkward', 'dog', 'funny', 'suspicious', 'meme', 'animals', 'memes'] },
  { id: 'laugh-crying', title: 'Laughing so hard', url: 'https://media.giphy.com/media/10JhviFuU2gWD6/giphy.gif', previewUrl: 'https://media.giphy.com/media/10JhviFuU2gWD6/200w.gif', width: 200, height: 112, category: 'funny', tags: ['laugh', 'lol', 'funny', 'dead', 'haha', 'comedy', 'reactions'] },
  { id: 'kevin-hart-laugh', title: 'Wait what laugh', url: 'https://media.giphy.com/media/11mwI67GLeMvgA/giphy.gif', previewUrl: 'https://media.giphy.com/media/11mwI67GLeMvgA/200w.gif', width: 200, height: 150, category: 'funny', tags: ['laugh', 'funny', 'lol', 'hahaha', 'reactions'] },
  { id: 'blink-guy', title: 'Wait seriously blink', url: 'https://media.giphy.com/media/3o7527pa7qs9kCG78A/giphy.gif', previewUrl: 'https://media.giphy.com/media/3o7527pa7qs9kCG78A/200w.gif', width: 200, height: 150, category: 'funny', tags: ['confused', 'what', 'blink', 'dog', 'funny', 'meme', 'animals'] },
  { id: 'elmo-fire', title: 'Chaos mood', url: 'https://media.giphy.com/media/P7JmDW7IkB7TW/giphy.gif', previewUrl: 'https://media.giphy.com/media/P7JmDW7IkB7TW/200w.gif', width: 200, height: 150, category: 'funny', tags: ['elmo', 'fire', 'chaos', 'funny', 'meme', 'memes'] },
  { id: 'kermit-tea', title: 'Sipping tea', url: 'https://media.giphy.com/media/3o85xGocUH8RYoDKKs/giphy.gif', previewUrl: 'https://media.giphy.com/media/3o85xGocUH8RYoDKKs/200w.gif', width: 200, height: 150, category: 'funny', tags: ['tea', 'gossip', 'kermit', 'funny', 'drama', 'memes'] },
  { id: 'cat-dance-stand', title: 'Dancing cat groove', url: 'https://media.giphy.com/media/l3vRlT2k2L35Cnn5C/giphy.gif', previewUrl: 'https://media.giphy.com/media/l3vRlT2k2L35Cnn5C/200w.gif', width: 200, height: 200, category: 'funny', tags: ['dance', 'party', 'funny', 'groove', 'music'] },
  { id: 'homer-bush', title: 'Quietly disappearing', url: 'https://media.giphy.com/media/jUwpNzg9IcyrK/giphy.gif', previewUrl: 'https://media.giphy.com/media/jUwpNzg9IcyrK/200w.gif', width: 200, height: 150, category: 'funny', tags: ['bye', 'hide', 'awkward', 'funny', 'meme', 'greetings', 'memes'] },

  // LOVE
  { id: 'heart-eyes', title: 'Heart eyes love', url: 'https://media.giphy.com/media/26FLdmIp6wJr91JAI/giphy.gif', previewUrl: 'https://media.giphy.com/media/26FLdmIp6wJr91JAI/200w.gif', width: 200, height: 200, category: 'love', tags: ['love', 'heart', 'cute', 'crush', 'kiss', 'happy'] },
  { id: 'cat-love', title: 'Sending love', url: 'https://media.giphy.com/media/M90mJvfWfd5mbUuULX/giphy.gif', previewUrl: 'https://media.giphy.com/media/M90mJvfWfd5mbUuULX/200w.gif', width: 200, height: 200, category: 'love', tags: ['love', 'heart', 'hug', 'sweet', 'sending love', 'greetings'] },
  { id: 'warm-hug', title: 'Warm hug', url: 'https://media.giphy.com/media/3M4NpbLCTxBqU/giphy.gif', previewUrl: 'https://media.giphy.com/media/3M4NpbLCTxBqU/200w.gif', width: 200, height: 200, category: 'love', tags: ['hug', 'love', 'friends', 'care', 'heart'] },
  { id: 'blowing-kiss', title: 'Blowing a kiss', url: 'https://media.giphy.com/media/G3va31oEEnIkM/giphy.gif', previewUrl: 'https://media.giphy.com/media/G3va31oEEnIkM/200w.gif', width: 200, height: 150, category: 'love', tags: ['kiss', 'love', 'cute', 'heart'] },
  { id: 'love-you-heart', title: 'Big red heart', url: 'https://media.giphy.com/media/l4pTdcifPZLpDjL1e/giphy.gif', previewUrl: 'https://media.giphy.com/media/l4pTdcifPZLpDjL1e/200w.gif', width: 200, height: 200, category: 'love', tags: ['heart', 'love', 'romance', 'sweet'] },
  { id: 'blushing-cute', title: 'Blushing shy', url: 'https://media.giphy.com/media/rkIFgAYXw1HnG/giphy.gif', previewUrl: 'https://media.giphy.com/media/rkIFgAYXw1HnG/200w.gif', width: 200, height: 200, category: 'love', tags: ['cute', 'love', 'blush', 'shy'] },

  // SAD
  { id: 'sad-rain', title: 'Sad in the rain', url: 'https://media.giphy.com/media/d2lcHJTG5Tscg/giphy.gif', previewUrl: 'https://media.giphy.com/media/d2lcHJTG5Tscg/200w.gif', width: 200, height: 138, category: 'sad', tags: ['sad', 'cry', 'crying', 'hurt', 'mood', 'alone'] },
  { id: 'sad-puppy', title: 'Sad puppy eyes', url: 'https://media.giphy.com/media/9Y5BbDSkSTiY8/giphy.gif', previewUrl: 'https://media.giphy.com/media/9Y5BbDSkSTiY8/200w.gif', width: 200, height: 150, category: 'sad', tags: ['sad', 'puppy', 'sorry', 'please', 'aww', 'animals'] },
  { id: 'crying-tears', title: 'Waterfall tears', url: 'https://media.giphy.com/media/OPU6wzx8JrHna/giphy.gif', previewUrl: 'https://media.giphy.com/media/OPU6wzx8JrHna/200w.gif', width: 200, height: 150, category: 'sad', tags: ['sad', 'cry', 'patrick', 'tears'] },
  { id: 'sad-cat', title: 'Heartbroken mood', url: 'https://media.giphy.com/media/7SF5scGB2AFrgsXP63/giphy.gif', previewUrl: 'https://media.giphy.com/media/7SF5scGB2AFrgsXP63/200w.gif', width: 200, height: 150, category: 'sad', tags: ['sad', 'pikachu', 'tired', 'mood', 'anime'] },
  { id: 'tired-sigh', title: 'Done for today', url: 'https://media.giphy.com/media/l22ysLe54hZP0wubek/giphy.gif', previewUrl: 'https://media.giphy.com/media/l22ysLe54hZP0wubek/200w.gif', width: 200, height: 150, category: 'sad', tags: ['sad', 'tired', 'mood', 'exhausted'] },
  { id: 'miss-you', title: 'Missing you', url: 'https://media.giphy.com/media/ISOckXUybVfQ4/giphy.gif', previewUrl: 'https://media.giphy.com/media/ISOckXUybVfQ4/200w.gif', width: 200, height: 150, category: 'sad', tags: ['sad', 'alone', 'thinking', 'waiting'] },

  // THUMBS / REACTIONS
  { id: 'thumbs-up-brent', title: 'Nice thumbs up', url: 'https://media.giphy.com/media/111ebonMs90YLu/giphy.gif', previewUrl: 'https://media.giphy.com/media/111ebonMs90YLu/200w.gif', width: 200, height: 150, category: 'thumbs', tags: ['thumbs up', 'ok', 'nice', 'approved', 'cool', 'good', 'yes', 'reactions'] },
  { id: 'rock-on', title: 'Respect thumbs up', url: 'https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif', previewUrl: 'https://media.giphy.com/media/3o7abKhOpu0NwenH3O/200w.gif', width: 200, height: 150, category: 'thumbs', tags: ['thumbs up', 'yes', 'great', 'agree', 'awesome', 'reactions'] },
  { id: 'clap-bravo', title: 'Slow clap bravo', url: 'https://media.giphy.com/media/l3q2XhfQ8oCkm1Ts4/giphy.gif', previewUrl: 'https://media.giphy.com/media/l3q2XhfQ8oCkm1Ts4/200w.gif', width: 200, height: 140, category: 'thumbs', tags: ['clap', 'bravo', 'respect', 'amazing', 'well done', 'thumbs', 'reactions'] },
  { id: 'nod-yes', title: 'Exact agreement', url: 'https://media.giphy.com/media/NEvPzZ8bd1V4Y/giphy.gif', previewUrl: 'https://media.giphy.com/media/NEvPzZ8bd1V4Y/200w.gif', width: 200, height: 200, category: 'thumbs', tags: ['yes', 'nod', 'agree', 'respect', 'cool', 'reactions'] },
  { id: 'you-got-this', title: 'Got this!', url: 'https://media.giphy.com/media/tIeCLkB8geYtW/giphy.gif', previewUrl: 'https://media.giphy.com/media/tIeCLkB8geYtW/200w.gif', width: 200, height: 150, category: 'thumbs', tags: ['thumbs up', 'good', 'yes', 'ok', 'reactions'] },
  { id: 'salute-respect', title: 'Respect salute', url: 'https://media.giphy.com/media/rHR8qP1mC5V3G/giphy.gif', previewUrl: 'https://media.giphy.com/media/rHR8qP1mC5V3G/200w.gif', width: 200, height: 150, category: 'thumbs', tags: ['respect', 'salute', 'ok', 'bye', 'thanks', 'greetings'] },

  // CELEBRATE
  { id: 'leonardo-toast', title: 'Cheers to that', url: 'https://media.giphy.com/media/g9582DNuQppxC/giphy.gif', previewUrl: 'https://media.giphy.com/media/g9582DNuQppxC/200w.gif', width: 200, height: 112, category: 'celebrate', tags: ['cheers', 'party', 'celebrate', 'congrats', 'drink', 'toast'] },
  { id: 'confetti-party', title: 'Confetti celebration', url: 'https://media.giphy.com/media/artj92V8o75VPL7AeQ/giphy.gif', previewUrl: 'https://media.giphy.com/media/artj92V8o75VPL7AeQ/200w.gif', width: 200, height: 200, category: 'celebrate', tags: ['party', 'confetti', 'win', 'celebrate', 'birthday', 'yay'] },
  { id: 'happy-dance', title: 'Victory dance', url: 'https://media.giphy.com/media/blSTtZehjAZ8I/giphy.gif', previewUrl: 'https://media.giphy.com/media/blSTtZehjAZ8I/200w.gif', width: 200, height: 200, category: 'celebrate', tags: ['dance', 'party', 'happy', 'celebrate', 'music'] },
  { id: 'fireworks-boom', title: 'Fireworks night', url: 'https://media.giphy.com/media/peAFQfg7Ol6IE/giphy.gif', previewUrl: 'https://media.giphy.com/media/peAFQfg7Ol6IE/200w.gif', width: 200, height: 150, category: 'celebrate', tags: ['fireworks', 'party', 'celebrate', 'new year', 'win'] },
  { id: 'goal-crowd', title: 'Champion win', url: 'https://media.giphy.com/media/26u4cqiYI30juCOGY/giphy.gif', previewUrl: 'https://media.giphy.com/media/26u4cqiYI30juCOGY/200w.gif', width: 200, height: 150, category: 'celebrate', tags: ['win', 'champion', 'celebrate', 'congrats', 'party', 'sports'] },
  { id: 'champagne-pop', title: 'Lets gooo', url: 'https://media.giphy.com/media/IwAZ6dvvvaTtdI8SD5/giphy.gif', previewUrl: 'https://media.giphy.com/media/IwAZ6dvvvaTtdI8SD5/200w.gif', width: 200, height: 150, category: 'celebrate', tags: ['party', 'celebrate', 'office', 'dance', 'happy'] },
];

const CATEGORY_QUERY_MAP: Record<string, string> = {
  trending: '',
  funny: 'funny',
  reactions: 'reaction',
  thumbs: 'thumbs up reaction',
  love: 'love heart',
  memes: 'meme',
  celebrate: 'celebration party',
  sad: 'sad crying',
  angry: 'angry mad',
  dance: 'dance',
  music: 'music vibing',
  sports: 'sports goal',
  animals: 'cute animals',
  gaming: 'gaming',
  anime: 'anime',
  greetings: 'hello hi bye',
};

interface GiphyImageRendition {
  url?: string;
  width?: string;
  height?: string;
}

interface GiphyApiResponse {
  data?: Array<{
    id: string;
    title?: string;
    images?: {
      fixed_width?: GiphyImageRendition;
      fixed_width_small?: GiphyImageRendition;
      downsized_medium?: GiphyImageRendition;
      original?: GiphyImageRendition;
    };
  }>;
  pagination?: {
    total_count?: number;
    count?: number;
    offset?: number;
  };
}

// GET /api/gifs?q=&category=&type=gifs|stickers&limit=40&offset=0
router.get('/', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const category = String(req.query.category || 'trending').trim().toLowerCase();
  const type: GifMediaType =
    String(req.query.type || 'gifs').trim().toLowerCase() === 'stickers' ? 'stickers' : 'gifs';
  const rawLimit = Number(req.query.limit);
  const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.floor(rawLimit))) : 40;
  const rawOffset = Number(req.query.offset);
  const offset = Number.isFinite(rawOffset) ? Math.min(4999, Math.max(0, Math.floor(rawOffset))) : 0;

  const giphyKey = process.env.GIPHY_API_KEY?.trim() || '';

  if (giphyKey) {
    try {
      const searchQuery = q || (CATEGORY_QUERY_MAP[category] ?? (category === 'trending' ? '' : category));
      const base = `https://api.giphy.com/v1/${type}`;
      const params = new URLSearchParams({
        api_key: giphyKey,
        limit: String(limit),
        offset: String(offset),
        rating: 'pg-13',
      });
      if (searchQuery) {
        params.set('q', searchQuery);
        params.set('lang', 'en');
      }
      const endpoint = searchQuery
        ? `${base}/search?${params.toString()}`
        : `${base}/trending?${params.toString()}`;

      const upstream = await fetch(endpoint);
      if (upstream.ok) {
        const json = (await upstream.json()) as GiphyApiResponse;
        const gifs: GifResultItem[] = (json.data || [])
          .map((item) => {
            const thumb = item.images?.fixed_width || item.images?.fixed_width_small;
            const full = item.images?.downsized_medium || item.images?.fixed_width || item.images?.original;
            const previewUrl = thumb?.url || full?.url || '';
            const url = full?.url || previewUrl;
            if (!url) return null;
            return {
              id: item.id,
              title: item.title?.trim() || (type === 'stickers' ? 'Sticker' : 'GIF'),
              url,
              previewUrl,
              width: Number(thumb?.width || full?.width) || 200,
              height: Number(thumb?.height || full?.height) || 200,
              category,
              tags: [],
              type,
            } as GifResultItem;
          })
          .filter((item): item is GifResultItem => item !== null);

        const totalCount = Math.max(
          gifs.length + offset,
          Number(json.pagination?.total_count) || 0
        );
        const nextOffset = offset + (json.data?.length || gifs.length);
        const hasMore =
          (json.data?.length || 0) >= limit && nextOffset < Math.min(totalCount, 4999);

        res.json({
          source: 'giphy',
          type,
          gifs,
          offset,
          nextOffset,
          totalCount,
          hasMore,
        });
        return;
      }
    } catch {
      // fall through cleanly to built-in animated GIF library
    }
  }

  let filtered = CURATED_GIFS;
  if (q) {
    const needle = q.toLowerCase();
    filtered = CURATED_GIFS.filter(
      (g) =>
        g.title.toLowerCase().includes(needle) ||
        g.category.toLowerCase().includes(needle) ||
        g.tags.some((t) => t.includes(needle))
    );
  } else if (category && category !== 'trending') {
    filtered = CURATED_GIFS.filter((g) => g.category === category || g.tags.includes(category));
  }

  const pool = filtered.length > 0 ? filtered : CURATED_GIFS;
  const page = pool.slice(offset, offset + limit).map((g) => ({ ...g, type }));
  const nextOffset = offset + page.length;

  res.json({
    source: 'curated',
    type,
    gifs: page,
    offset,
    nextOffset,
    totalCount: pool.length,
    hasMore: nextOffset < pool.length,
  });
});

export default router;
