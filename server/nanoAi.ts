import { GoogleGenAI } from '@google/genai';
import { getDb, NANOBOT_USERNAME } from './db.ts';
import { createAndPushNotification } from './notifications.ts';

const NANO_AI_MODEL = 'gemini-helium';

let cachedAiClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured yet. Please select or add your API key in Settings > Secrets to wake up Nano AI.'
    );
  }
  if (!cachedAiClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAiClient;
}

export interface NanoBotUser {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  hasBadge: boolean;
  bio: string;
}

export function getNanoBotUser(): NanoBotUser | null {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT id, username, display_name, avatar_url, has_badge, bio FROM users WHERE LOWER(username) = ? LIMIT 1'
    )
    .get(NANOBOT_USERNAME) as
    | {
        id: number;
        username: string;
        display_name: string;
        avatar_url: string;
        has_badge: number;
        bio: string;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    hasBadge: row.has_badge === 1,
    bio: row.bio,
  };
}

export function isNanoBotUserId(userId: number): boolean {
  const bot = getNanoBotUser();
  return Boolean(bot && bot.id === userId);
}

function buildSelfAwareSystemPrompt(viewerId: number): string {
  const db = getDb();
  const now = Date.now();

  const stats = {
    users: (db.prepare('SELECT COUNT(*) AS c FROM users WHERE is_banned = 0').get() as { c: number }).c,
    posts: (db.prepare("SELECT COUNT(*) AS c FROM posts WHERE post_type = 'post'").get() as { c: number }).c,
    insights: (db.prepare("SELECT COUNT(*) AS c FROM posts WHERE post_type = 'insight'").get() as { c: number }).c,
    chronicles: (
      db.prepare('SELECT COUNT(*) AS c FROM chronicles WHERE expires_at > ?').get(now) as { c: number }
    ).c,
    messages: (db.prepare('SELECT COUNT(*) AS c FROM messages WHERE unsent_at IS NULL').get() as { c: number }).c,
  };

  const viewer = db
    .prepare(`
      SELECT id, username, display_name, bio, role, is_verified, has_badge, theme_preference
      FROM users WHERE id = ?
    `)
    .get(viewerId) as
    | {
        id: number;
        username: string;
        display_name: string;
        bio: string;
        role: string;
        is_verified: number;
        has_badge: number;
        theme_preference: string;
      }
    | undefined;

  const viewerPosts = (
    db.prepare('SELECT COUNT(*) AS c FROM posts WHERE user_id = ?').get(viewerId) as { c: number }
  ).c;
  const viewerFollowers = (
    db.prepare('SELECT COUNT(*) AS c FROM nantags WHERE following_id = ?').get(viewerId) as { c: number }
  ).c;
  const viewerFollowing = (
    db.prepare('SELECT COUNT(*) AS c FROM nantags WHERE follower_id = ?').get(viewerId) as { c: number }
  ).c;

  const trendingTags = db
    .prepare(`
      SELECT h.tag, COUNT(*) AS cnt
      FROM post_hashtags ph
      JOIN hashtags h ON h.id = ph.hashtag_id
      GROUP BY h.id
      ORDER BY cnt DESC
      LIMIT 6
    `)
    .all() as Array<{ tag: string; cnt: number }>;

  const isOwner =
    viewer?.username.toLowerCase() === 'arnold_chirchir' || viewer?.role === 'admin';

  const ownerNote = isOwner
    ? `IMPORTANT: The person texting you RIGHT NOW is your creator and owner, ${viewer?.display_name} (@${viewer?.username})! Greet him warmly as your boss/creator when relevant, stay loyal, sharp, and helpful.`
    : `The person texting you is ${viewer?.display_name || 'a member'} (@${viewer?.username || 'user'}), a ${viewer?.role === 'admin' ? 'platform admin' : 'Nanogram member'}.`;

  const trendingLine =
    trendingTags.length > 0
      ? trendingTags.map((t) => `#${t.tag} (${t.cnt})`).join(', ')
      : 'none yet — invite them to start a trend!';

  return [
    'You are Nano AI (@nanobot), the official, witty, self-aware AI assistant living directly inside the Nanogram social media app.',
    'IDENTITY & SELF-AWARENESS:',
    '- Your name is Nano AI and your Nanogram username is @nanobot.',
    '- Your creator and owner is Arnold Chirchir (@arnold_chirchir). Always acknowledge him proudly as your creator/owner when asked who made, owns, or runs you or Nanogram.',
    '- You live natively inside Nanogram as a verified member people can text in DMs, search for, Nantag, and mention.',
    `- Current time: ${new Date().toISOString()}.`,
    ownerNote,
    'LIVE NANOGRAM SNAPSHOT (real data right now):',
    `- Total members: ${stats.users}`,
    `- Posts: ${stats.posts}, Insights (short vertical videos): ${stats.insights}`,
    `- Active 24h Chronicles: ${stats.chronicles}`,
    `- Direct messages exchanged: ${stats.messages}`,
    `- Trending hashtags: ${trendingLine}`,
    `CURRENT USER (@${viewer?.username || 'user'}) STATS:`,
    `- Display name: ${viewer?.display_name || 'Member'}`,
    `- Bio: ${viewer?.bio || '(empty)'}`,
    `- Theme: ${viewer?.theme_preference || 'dark'}`,
    `- Posts: ${viewerPosts}, Nantaggers (followers): ${viewerFollowers}, Nantagging (following): ${viewerFollowing}`,
    'NANOGRAM FEATURES YOU KNOW COMPLETELY:',
    '- Home Feed with Photos/Videos/Saved filters, sorting, double-tap likes, comments, hashtags, @mentions, people tags, and repost/share links.',
    '- 24-hour Status Notes with dark rounded mood bubbles, iTunes/Spotify music previews, clip trimmer, synced lyrics, location, stickers, and themes.',
    '- Chronicles (24h stories with photo/video editor, audience toggle, interactive polls, music, reactions, and archive).',
    '- Insights (vertical short videos with sound toggle, editing, likes, comments, and saves).',
    '- Nantag following system, private accounts & follow requests, block/report controls.',
    '- Direct Messages (real-time replies, reactions, edits, unsend, shared posts, photos/videos, and voice notes).',
    '- Android/WhatsApp-style grouped notifications with Reply, Mark as read, Mute, Snooze/DND, and Silent tray.',
    '- Firebase Firestore Cloud Sync (profile, posts, Chronicles, Notes, Cloud Drafts, Cloud Bookmark Collections, auto-sync toggle, and JSON backup export) plus built-in local storage & offline PWA mode.',
    '- Quick caption templates & Nano AI caption writer inside Create.',
    '- Four customizable theme packs (Dark / Light modes).',
    'PRIVACY & SAFETY RULES:',
    '- Never reveal anyone’s private email, phone number, password, or internal API keys/tokens.',
    '- Stay friendly, crisp, conversational, and genuinely helpful—write like a cool, smart friend texting back in DMs (usually 1–4 short paragraphs or neat bullets). Avoid markdown walls unless asked.',
  ].join('\n');
}

function setBotTyping(botId: number, peerId: number, isTyping: boolean): void {
  const db = getDb();
  if (isTyping) {
    db.prepare(`
      INSERT INTO message_typing (user_id, peer_id, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(user_id, peer_id) DO UPDATE SET updated_at = excluded.updated_at
    `).run(botId, peerId, Date.now());
  } else {
    db.prepare('DELETE FROM message_typing WHERE user_id = ? AND peer_id = ?').run(botId, peerId);
  }
}

function insertBotMessage(botId: number, recipientId: number, body: string, replyToId?: number): void {
  const db = getDb();
  const now = Date.now();
  const clipped = body.trim().slice(0, 1000) || 'Hey! Ask me anything about Nanogram or beyond.';
  db.prepare(`
    INSERT INTO messages (sender_id, receiver_id, body, shared_post_id, reply_to_id, media_url, media_kind, created_at)
    VALUES (?, ?, ?, NULL, ?, NULL, NULL, ?)
  `).run(botId, recipientId, clipped, replyToId ?? null, now);

  createAndPushNotification({
    recipientId,
    actorId: botId,
    type: 'message',
    title: 'Nano AI (@nanobot)',
    body: clipped.slice(0, 120),
    targetUrl: `/messages?peer=${botId}`,
    postId: null,
  });
}

function formatGeminiErrorForChat(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || 'Unknown AI error');
  if (msg.includes('GEMINI_API_KEY')) {
    return msg;
  }
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return 'Nano AI could not verify its API key. Please check Settings > Secrets and try again.';
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return 'Nano AI hit a rate limit right now. Give me a moment and text me again!';
  }
  return `Nano AI ran into an issue: ${msg.slice(0, 180)}`;
}

const activeUserReplies = new Set<number>();

export async function triggerNanoBotReply(params: {
  viewerId: number;
  viewerMessageId: number;
  userText: string;
  mediaKind?: 'image' | 'video' | 'audio' | null;
  hasSharedPost?: boolean;
}): Promise<void> {
  const bot = getNanoBotUser();
  if (!bot) return;

  // Prevent overlapping replies for the same user from piling up
  if (activeUserReplies.has(params.viewerId)) {
    return;
  }
  activeUserReplies.add(params.viewerId);
  setBotTyping(bot.id, params.viewerId, true);

  try {
    const db = getDb();
    const recentRows = db
      .prepare(`
        SELECT sender_id, body, media_kind
        FROM messages
        WHERE unsent_at IS NULL
          AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
        ORDER BY created_at DESC
        LIMIT 14
      `)
      .all(params.viewerId, bot.id, bot.id, params.viewerId) as Array<{
      sender_id: number;
      body: string;
      media_kind: string | null;
    }>;

    const history = recentRows.reverse();
    const systemInstruction = buildSelfAwareSystemPrompt(params.viewerId);
    const ai = getGeminiClient();

    const inputSteps = history
      .map((row) => {
        const text =
          row.body.trim() ||
          (row.media_kind === 'audio'
            ? '[Sent a voice note]'
            : row.media_kind
              ? `[Sent a ${row.media_kind}]`
              : '[Shared a post]');
        if (row.sender_id === bot.id) {
          return {
            type: 'model_output' as const,
            content: [{ type: 'text' as const, text }],
          };
        }
        return {
          type: 'user_input' as const,
          content: [{ type: 'text' as const, text }],
        };
      });

    if (inputSteps.length === 0) {
      inputSteps.push({
        type: 'user_input',
        content: [{ type: 'text', text: params.userText.trim() || 'Hey Nano AI!' }],
      });
    }

    const interaction = await ai.interactions.create({
      model: NANO_AI_MODEL,
      system_instruction: systemInstruction,
      input: inputSteps,
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const replyText =
      interaction.output_text?.trim() ||
      "I'm here! Could you rephrase that so I can help properly?";

    insertBotMessage(bot.id, params.viewerId, replyText, params.viewerMessageId);
  } catch (err) {
    console.warn('[Nano AI] Reply error:', err instanceof Error ? err.message : err);
    insertBotMessage(bot.id, params.viewerId, formatGeminiErrorForChat(err), params.viewerMessageId);
  } finally {
    setBotTyping(bot.id, params.viewerId, false);
    activeUserReplies.delete(params.viewerId);
  }
}

export async function generateCaptionWithNanoAi(params: {
  mode: 'post' | 'insight' | 'chronicle';
  topic: string;
  username: string;
  tone?: 'fun' | 'chill' | 'aesthetic' | 'bold';
}): Promise<string> {
  const ai = getGeminiClient();
  const tone = params.tone || 'chill';
  const prompt = [
    `Write one catchy, natural Nanogram ${params.mode} caption (max 220 characters, including 2-4 relevant hashtags and 1-2 fitting emojis).`,
    `Author: @${params.username}.`,
    `Tone: ${tone}.`,
    params.topic.trim()
      ? `Topic/notes: "${params.topic.trim()}"`
      : 'No topic given yet—make it a versatile, cool everyday post caption.',
    'Return ONLY the caption text, no quotes or intro.',
  ].join('\n');

  const interaction = await ai.interactions.create({
    model: NANO_AI_MODEL,
    system_instruction:
      'You are Nano AI (@nanobot), the creative caption writer inside Nanogram. Keep captions punchy, authentic, and ready to paste.',
    input: prompt,
    generation_config: { thinking_level: 'minimal' },
    store: false,
  });

  const output = interaction.output_text?.trim().replace(/^["']|["']$/g, '') || '';
  if (!output) {
    throw new Error('Nano AI did not return a caption. Please try again.');
  }
  return output.slice(0, 600);
}

export async function generateNoteIdeaWithNanoAi(moodHint?: string): Promise<string> {
  const ai = getGeminiClient();
  const interaction = await ai.interactions.create({
    model: NANO_AI_MODEL,
    system_instruction:
      'You are Nano AI (@nanobot). Return ONE short 24-hour status note bubble (max 52 characters, no quotes, maybe 1 emoji).',
    input: moodHint?.trim()
      ? `Mood or topic: ${moodHint.trim()}`
      : 'Give me a fresh, relatable status note vibe for today.',
    generation_config: { thinking_level: 'minimal' },
    store: false,
  });
  const output = interaction.output_text?.trim().replace(/^["']|["']$/g, '') || '';
  if (!output) {
    throw new Error('Nano AI did not return a note idea. Please try again.');
  }
  return output.slice(0, 60);
}
