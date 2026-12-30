import { Router } from 'express';

const router = Router();

export interface GifResultItem {
  id: string;
  title: string;
  url: string;
  previewUrl: string;
  width: number;
  height: number;
  category: string;
  tags: string[];
}

// Rich built-in animated GIPHY library (works immediately with zero key required;
// automatically upgrades to live GIPHY Search/Trending when GIPHY_API_KEY is set in env)
const CURATED_GIFS: GifResultItem[] = [
  // TRENDING
  { id: 'cat-typing', title: 'Cat typing fast', url: 'https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif', previewUrl: 'https://media.giphy.com/media/JIX9t2j0ZTN9S/200w.gif', width: 200, height: 200, category: 'trending', tags: ['cat', 'typing', 'work', 'busy', 'trending', 'funny'] },
  { id: 'mind-blown', title: 'Mind blown', url: 'https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/giphy.gif', previewUrl: 'https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/200w.gif', width: 200, height: 150, category: 'trending', tags: ['wow', 'mind blown', 'shocked', 'crazy', 'trending'] },
  { id: 'popcorn-drama', title: 'Watching drama', url: 'https://media.giphy.com/media/guufsF0Az3Lpu/giphy.gif', previewUrl: 'https://media.giphy.com/media/guufsF0Az3Lpu/200w.gif', width: 200, height: 150, category: 'trending', tags: ['popcorn', 'drama', 'watching', 'movie', 'trending', 'funny'] },
  { id: 'vibing-cat', title: 'Vibing to music', url: 'https://media.giphy.com/media/GeimqsH0TLDt4tScGw/giphy.gif', previewUrl: 'https://media.giphy.com/media/GeimqsH0TLDt4tScGw/200w.gif', width: 200, height: 200, category: 'trending', tags: ['vibing', 'music', 'cat', 'nod', 'dance', 'song', 'trending'] },
  { id: 'fire-hype', title: 'On fire hype', url: 'https://media.giphy.com/media/nrXif9YExO9EI/giphy.gif', previewUrl: 'https://media.giphy.com/media/nrXif9YExO9EI/200w.gif', width: 200, height: 150, category: 'trending', tags: ['fire', 'lit', 'hot', 'panic', 'hype', 'trending'] },
  { id: 'siuuu-goal', title: 'Siuuu football celebration', url: 'https://media.giphy.com/media/hryis7A55UXZNCUTNA/giphy.gif', previewUrl: 'https://media.giphy.com/media/hryis7A55UXZNCUTNA/200w.gif', width: 200, height: 112, category: 'trending', tags: ['goal', 'football', 'soccer', 'win', 'ronaldo', 'celebrate', 'trending'] },
  { id: 'drake-yes', title: 'Approved vibe', url: 'https://media.giphy.com/media/7WvAUvZZTRpSuudobh/giphy.gif', previewUrl: 'https://media.giphy.com/media/7WvAUvZZTRpSuudobh/200w.gif', width: 200, height: 200, category: 'trending', tags: ['hype', 'yes', 'drake', 'party', 'music', 'trending'] },
  { id: 'shrek-smile', title: 'Cheeky smirk', url: 'https://media.giphy.com/media/TIGP3k4gNAqvza2KJK/giphy.gif', previewUrl: 'https://media.giphy.com/media/TIGP3k4gNAqvza2KJK/200w.gif', width: 200, height: 150, category: 'trending', tags: ['smile', 'funny', 'meme', 'smirk', 'trending'] },

  // FUNNY
  { id: 'dog-side-eye', title: 'Suspicious side eye', url: 'https://media.giphy.com/media/H5C8CevNMbpBqNqFjl/giphy.gif', previewUrl: 'https://media.giphy.com/media/H5C8CevNMbpBqNqFjl/200w.gif', width: 200, height: 200, category: 'funny', tags: ['side eye', 'awkward', 'dog', 'funny', 'suspicious', 'meme'] },
  { id: 'laugh-crying', title: 'Laughing so hard', url: 'https://media.giphy.com/media/10JhviFuU2gWD6/giphy.gif', previewUrl: 'https://media.giphy.com/media/10JhviFuU2gWD6/200w.gif', width: 200, height: 112, category: 'funny', tags: ['laugh', 'lol', 'funny', 'dead', 'haha', 'comedy'] },
  { id: 'kevin-hart-laugh', title: 'Wait what laugh', url: 'https://media.giphy.com/media/11mwI67GLeMvgA/giphy.gif', previewUrl: 'https://media.giphy.com/media/11mwI67GLeMvgA/200w.gif', width: 200, height: 150, category: 'funny', tags: ['laugh', 'funny', 'lol', 'hahaha'] },
  { id: 'blink-guy', title: 'Wait seriously blink', url: 'https://media.giphy.com/media/3o7527pa7qs9kCG78A/giphy.gif', previewUrl: 'https://media.giphy.com/media/3o7527pa7qs9kCG78A/200w.gif', width: 200, height: 150, category: 'funny', tags: ['confused', 'what', 'blink', 'dog', 'funny', 'meme'] },
  { id: 'elmo-fire', title: 'Chaos mood', url: 'https://media.giphy.com/media/P7JmDW7IkB7TW/giphy.gif', previewUrl: 'https://media.giphy.com/media/P7JmDW7IkB7TW/200w.gif', width: 200, height: 150, category: 'funny', tags: ['elmo', 'fire', 'chaos', 'funny', 'meme'] },
  { id: 'kermit-tea', title: 'Sipping tea', url: 'https://media.giphy.com/media/3o85xGocUH8RYoDKKs/giphy.gif', previewUrl: 'https://media.giphy.com/media/3o85xGocUH8RYoDKKs/200w.gif', width: 200, height: 150, category: 'funny', tags: ['tea', 'gossip', 'kermit', 'funny', 'drama'] },
  { id: 'cat-dance-stand', title: 'Dancing cat groove', url: 'https://media.giphy.com/media/l3vRlT2k2L35Cnn5C/giphy.gif', previewUrl: 'https://media.giphy.com/media/l3vRlT2k2L35Cnn5C/200w.gif', width: 200, height: 200, category: 'funny', tags: ['dance', 'party', 'funny', 'groove', 'music'] },
  { id: 'homer-bush', title: 'Quietly disappearing', url: 'https://media.giphy.com/media/jUwpNzg9IcyrK/giphy.gif', previewUrl: 'https://media.giphy.com/media/jUwpNzg9IcyrK/200w.gif', width: 200, height: 150, category: 'funny', tags: ['bye', 'hide', 'awkward', 'funny', 'meme'] },

  // LOVE
  { id: 'heart-eyes', title: 'Heart eyes love', url: 'https://media.giphy.com/media/26FLdmIp6wJr91JAI/giphy.gif', previewUrl: 'https://media.giphy.com/media/26FLdmIp6wJr91JAI/200w.gif', width: 200, height: 200, category: 'love', tags: ['love', 'heart', 'cute', 'crush', 'kiss', 'happy'] },
  { id: 'cat-love', title: 'Sending love', url: 'https://media.giphy.com/media/M90mJvfWfd5mbUuULX/giphy.gif', previewUrl: 'https://media.giphy.com/media/M90mJvfWfd5mbUuULX/200w.gif', width: 200, height: 200, category: 'love', tags: ['love', 'heart', 'hug', 'sweet', 'sending love'] },
  { id: 'warm-hug', title: 'Warm hug', url: 'https://media.giphy.com/media/3M4NpbLCTxBqU/giphy.gif', previewUrl: 'https://media.giphy.com/media/3M4NpbLCTxBqU/200w.gif', width: 200, height: 200, category: 'love', tags: ['hug', 'love', 'friends', 'care', 'heart'] },
  { id: 'blowing-kiss', title: 'Blowing a kiss', url: 'https://media.giphy.com/media/G3va31oEEnIkM/giphy.gif', previewUrl: 'https://media.giphy.com/media/G3va31oEEnIkM/200w.gif', width: 200, height: 150, category: 'love', tags: ['kiss', 'love', 'cute', 'heart'] },
  { id: 'love-you-heart', title: 'Big red heart', url: 'https://media.giphy.com/media/l4pTdcifPZLpDjL1e/giphy.gif', previewUrl: 'https://media.giphy.com/media/l4pTdcifPZLpDjL1e/200w.gif', width: 200, height: 200, category: 'love', tags: ['heart', 'love', 'romance', 'sweet'] },
  { id: 'blushing-cute', title: 'Blushing shy', url: 'https://media.giphy.com/media/rkIFgAYXw1HnG/giphy.gif', previewUrl: 'https://media.giphy.com/media/rkIFgAYXw1HnG/200w.gif', width: 200, height: 200, category: 'love', tags: ['cute', 'love', 'blush', 'shy'] },

  // SAD
  { id: 'sad-rain', title: 'Sad in the rain', url: 'https://media.giphy.com/media/d2lcHJTG5Tscg/giphy.gif', previewUrl: 'https://media.giphy.com/media/d2lcHJTG5Tscg/200w.gif', width: 200, height: 138, category: 'sad', tags: ['sad', 'cry', 'crying', 'hurt', 'mood', 'alone'] },
  { id: 'sad-puppy', title: 'Sad puppy eyes', url: 'https://media.giphy.com/media/9Y5BbDSkSTiY8/giphy.gif', previewUrl: 'https://media.giphy.com/media/9Y5BbDSkSTiY8/200w.gif', width: 200, height: 150, category: 'sad', tags: ['sad', 'puppy', 'sorry', 'please', 'aww'] },
  { id: 'crying-tears', title: 'Waterfall tears', url: 'https://media.giphy.com/media/OPU6wzx8JrHna/giphy.gif', previewUrl: 'https://media.giphy.com/media/OPU6wzx8JrHna/200w.gif', width: 200, height: 150, category: 'sad', tags: ['sad', 'cry', 'patrick', 'tears'] },
  { id: 'sad-cat', title: 'Heartbroken mood', url: 'https://media.giphy.com/media/7SF5scGB2AFrgsXP63/giphy.gif', previewUrl: 'https://media.giphy.com/media/7SF5scGB2AFrgsXP63/200w.gif', width: 200, height: 150, category: 'sad', tags: ['sad', 'pikachu', 'tired', 'mood'] },
  { id: 'tired-sigh', title: 'Done for today', url: 'https://media.giphy.com/media/l22ysLe54hZP0wubek/giphy.gif', previewUrl: 'https://media.giphy.com/media/l22ysLe54hZP0wubek/200w.gif', width: 200, height: 150, category: 'sad', tags: ['sad', 'tired', 'mood', 'exhausted'] },
  { id: 'miss-you', title: 'Missing you', url: 'https://media.giphy.com/media/ISOckXUybVfQ4/giphy.gif', previewUrl: 'https://media.giphy.com/media/ISOckXUybVfQ4/200w.gif', width: 200, height: 150, category: 'sad', tags: ['sad', 'alone', 'thinking', 'waiting'] },

  // THUMBS / REACTIONS
  { id: 'thumbs-up-brent', title: 'Nice thumbs up', url: 'https://media.giphy.com/media/111ebonMs90YLu/giphy.gif', previewUrl: 'https://media.giphy.com/media/111ebonMs90YLu/200w.gif', width: 200, height: 150, category: 'thumbs', tags: ['thumbs up', 'ok', 'nice', 'approved', 'cool', 'good', 'yes'] },
  { id: 'rock-on', title: 'Respect thumbs up', url: 'https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif', previewUrl: 'https://media.giphy.com/media/3o7abKhOpu0NwenH3O/200w.gif', width: 200, height: 150, category: 'thumbs', tags: ['thumbs up', 'yes', 'great', 'agree', 'awesome'] },
  { id: 'clap-bravo', title: 'Slow clap bravo', url: 'https://media.giphy.com/media/l3q2XhfQ8oCkm1Ts4/giphy.gif', previewUrl: 'https://media.giphy.com/media/l3q2XhfQ8oCkm1Ts4/200w.gif', width: 200, height: 140, category: 'thumbs', tags: ['clap', 'bravo', 'respect', 'amazing', 'well done', 'thumbs'] },
  { id: 'nod-yes', title: 'Exact agreement', url: 'https://media.giphy.com/media/NEvPzZ8bd1V4Y/giphy.gif', previewUrl: 'https://media.giphy.com/media/NEvPzZ8bd1V4Y/200w.gif', width: 200, height: 200, category: 'thumbs', tags: ['yes', 'nod', 'agree', 'respect', 'cool'] },
  { id: 'you-got-this', title: 'Got this!', url: 'https://media.giphy.com/media/tIeCLkB8geYtW/giphy.gif', previewUrl: 'https://media.giphy.com/media/tIeCLkB8geYtW/200w.gif', width: 200, height: 150, category: 'thumbs', tags: ['thumbs up', 'good', 'yes', 'ok'] },
  { id: 'salute-respect', title: 'Respect salute', url: 'https://media.giphy.com/media/rHR8qP1mC5V3G/giphy.gif', previewUrl: 'https://media.giphy.com/media/rHR8qP1mC5V3G/200w.gif', width: 200, height: 150, category: 'thumbs', tags: ['respect', 'salute', 'ok', 'bye', 'thanks'] },

  // CELEBRATE
  { id: 'leonardo-toast', title: 'Cheers to that', url: 'https://media.giphy.com/media/g9582DNuQppxC/giphy.gif', previewUrl: 'https://media.giphy.com/media/g9582DNuQppxC/200w.gif', width: 200, height: 112, category: 'celebrate', tags: ['cheers', 'party', 'celebrate', 'congrats', 'drink', 'toast'] },
  { id: 'confetti-party', title: 'Confetti celebration', url: 'https://media.giphy.com/media/artj92V8o75VPL7AeQ/giphy.gif', previewUrl: 'https://media.giphy.com/media/artj92V8o75VPL7AeQ/200w.gif', width: 200, height: 200, category: 'celebrate', tags: ['party', 'confetti', 'win', 'celebrate', 'birthday', 'yay'] },
  { id: 'happy-dance', title: 'Victory dance', url: 'https://media.giphy.com/media/blSTtZehjAZ8I/giphy.gif', previewUrl: 'https://media.giphy.com/media/blSTtZehjAZ8I/200w.gif', width: 200, height: 200, category: 'celebrate', tags: ['dance', 'party', 'happy', 'celebrate', 'music'] },
  { id: 'fireworks-boom', title: 'Fireworks night', url: 'https://media.giphy.com/media/peAFQfg7Ol6IE/giphy.gif', previewUrl: 'https://media.giphy.com/media/peAFQfg7Ol6IE/200w.gif', width: 200, height: 150, category: 'celebrate', tags: ['fireworks', 'party', 'celebrate', 'new year', 'win'] },
  { id: 'goal-crowd', title: 'Champion win', url: 'https://media.giphy.com/media/26u4cqiYI30juCOGY/giphy.gif', previewUrl: 'https://media.giphy.com/media/26u4cqiYI30juCOGY/200w.gif', width: 200, height: 150, category: 'celebrate', tags: ['win', 'champion', 'celebrate', 'congrats', 'party'] },
  { id: 'champagne-pop', title: 'Lets gooo', url: 'https://media.giphy.com/media/IwAZ6dvvvaTtdI8SD5/giphy.gif', previewUrl: 'https://media.giphy.com/media/IwAZ6dvvvaTtdI8SD5/200w.gif', width: 200, height: 150, category: 'celebrate', tags: ['party', 'celebrate', 'office', 'dance', 'happy'] },
];

// GET /api/gifs?q=&category=trending|funny|love|sad|thumbs|celebrate
router.get('/', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const category = String(req.query.category || 'trending').trim().toLowerCase();
  const giphyKey = process.env.GIPHY_API_KEY?.trim() || '';

  if (giphyKey) {
    try {
      const searchQuery = q || (category === 'trending' ? '' : category);
      const endpoint = searchQuery
        ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(giphyKey)}&q=${encodeURIComponent(searchQuery)}&limit=24&rating=pg-13`
        : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(giphyKey)}&limit=24&rating=pg-13`;
      const upstream = await fetch(endpoint);
      if (upstream.ok) {
        const json = (await upstream.json()) as {
          data?: Array<{
            id: string;
            title: string;
            images?: {
              fixed_width?: { url: string; width: string; height: string };
              original?: { url: string };
            };
          }>;
        };
        const gifs: GifResultItem[] = (json.data || [])
          .filter((item) => item.images?.fixed_width?.url)
          .map((item) => ({
            id: item.id,
            title: item.title || 'GIF',
            url: item.images?.fixed_width?.url || item.images?.original?.url || '',
            previewUrl: item.images?.fixed_width?.url || '',
            width: Number(item.images?.fixed_width?.width) || 200,
            height: Number(item.images?.fixed_width?.height) || 200,
            category,
            tags: [],
          }));
        if (gifs.length > 0) {
          res.json({ source: 'giphy', gifs });
          return;
        }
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

  res.json({ source: 'curated', gifs: filtered.length > 0 ? filtered : CURATED_GIFS });
});

export default router;
