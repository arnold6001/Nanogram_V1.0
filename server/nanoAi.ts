import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { UPLOAD_SUBDIRS, UPLOADS_DIR } from './config.ts';
import { getDb, NANOBOT_USERNAME } from './db.ts';
import { createAndPushNotification } from './notifications.ts';
import { emitRealtimeEvent } from './realtime.ts';

const NANO_AI_MODEL = 'gemini-helium';
const NANO_AI_FALLBACK_MODEL = 'gemini-4-hydrogen';
const INVALID_KEY_COOLDOWN_MS = 60_000;

let cachedAiClient: GoogleGenAI | null = null;
let cachedApiKey = '';
let lastFailedApiKey = '';
let lastInvalidKeyAt = 0;
let lastKeyInvalidReason = '';

function getConfiguredApiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim();
}

export function isGeminiKeyUsable(): boolean {
  const key = getConfiguredApiKey();
  if (!key || key.length < 20) return false;
  if (key.startsWith('__AISTU') || key.includes('YOUR_') || key.includes('PLACEHOLDER')) return false;
  if (lastFailedApiKey && lastFailedApiKey === key) {
    if (Date.now() - lastInvalidKeyAt < INVALID_KEY_COOLDOWN_MS) {
      return false;
    }
    lastFailedApiKey = '';
    lastKeyInvalidReason = '';
  }
  return true;
}

function getGeminiClient(): GoogleGenAI | null {
  if (!isGeminiKeyUsable()) return null;
  const apiKey = getConfiguredApiKey();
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

export interface NanoAiMemoryRow {
  id: number;
  userId: number | null;
  scope: 'user' | 'global';
  category: 'fact' | 'preference' | 'correction' | 'note' | 'topic';
  key: string;
  value: string;
  sourceText: string;
  confidence: number;
  createdAt: number;
  updatedAt: number;
}

export function getNanoBotUser(): NanoBotUser | null {
  const db = getDb();
  const row = db
    .prepare(
      "SELECT id, username, display_name, avatar_url, has_badge, bio FROM users WHERE LOWER(username) IN (?, 'nanobot') ORDER BY CASE WHEN LOWER(username) = ? THEN 0 ELSE 1 END LIMIT 1"
    )
    .get(NANOBOT_USERNAME, NANOBOT_USERNAME) as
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
    displayName: 'Nano AI',
    avatarUrl: row.avatar_url || '/nanobot-avatar.svg',
    hasBadge: row.has_badge === 1,
    bio: row.bio,
  };
}

export function isNanoBotUserId(userId: number): boolean {
  const bot = getNanoBotUser();
  return Boolean(bot && bot.id === userId);
}

export function getNanoAiEngineStatus(): {
  mode: 'gemini' | 'self-aware-local';
  label: string;
  keyIssue?: string;
} {
  if (isGeminiKeyUsable()) {
    return { mode: 'gemini', label: 'Nano AI · Self-Aware + Gemini & Google Search' };
  }
  return {
    mode: 'self-aware-local',
    label: 'Nano AI · Self-Aware + Live Web Search',
    ...(lastKeyInvalidReason ? { keyIssue: lastKeyInvalidReason } : {}),
  };
}

interface LiveStats {
  users: number;
  posts: number;
  insights: number;
  chronicles: number;
  echoes: number;
  reposts: number;
  messages: number;
  trendingTags: Array<{ tag: string; cnt: number }>;
  newestMember: { username: string; displayName: string } | null;
  topCreators: Array<{ username: string; displayName: string; followers: number; posts: number }>;
  recentPosts: Array<{ username: string; caption: string; createdAt: number }>;
  unreadForViewer?: number;
}

interface ViewerContext {
  id: number;
  username: string;
  displayName: string;
  bio: string;
  role: string;
  isVerified: boolean;
  hasBadge: boolean;
  themePreference: string;
  postsCount: number;
  followersCount: number;
  followingCount: number;
  echoesCount: number;
  unreadNotifications: number;
  savedCount: number;
  draftsCount: number;
  chatTurnsWithBot: number;
  isOwner: boolean;
}

interface OwnerContext {
  displayName: string;
  username: string;
  bio: string;
  postsCount: number;
  followersCount: number;
  echoesCount: number;
  memberSince: number;
}

function getLiveStats(): LiveStats {
  const db = getDb();
  const now = Date.now();
  const count = (sql: string, ...args: unknown[]) => {
    try {
      return (db.prepare(sql).get(...args) as { c: number } | undefined)?.c ?? 0;
    } catch {
      return 0;
    }
  };
  let trendingTags: Array<{ tag: string; cnt: number }> = [];
  try {
    trendingTags = db
      .prepare(`
        SELECT h.tag, COUNT(*) AS cnt
        FROM post_hashtags ph
        JOIN hashtags h ON h.id = ph.hashtag_id
        GROUP BY h.id
        ORDER BY cnt DESC
        LIMIT 6
      `)
      .all() as Array<{ tag: string; cnt: number }>;
  } catch {
    trendingTags = [];
  }

  let newestMember: LiveStats['newestMember'] = null;
  try {
    const nm = db
      .prepare(
        "SELECT username, display_name FROM users WHERE is_banned = 0 AND LOWER(username) NOT IN ('nano_ai', 'nanobot') ORDER BY created_at DESC LIMIT 1"
      )
      .get() as { username: string; display_name: string } | undefined;
    if (nm) newestMember = { username: nm.username, displayName: nm.display_name || nm.username };
  } catch {
    newestMember = null;
  }

  let topCreators: LiveStats['topCreators'] = [];
  try {
    topCreators = db
      .prepare(`
        SELECT u.username,
               u.display_name AS displayName,
               (SELECT COUNT(*) FROM nantags n WHERE n.following_id = u.id) AS followers,
               (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id) AS posts
        FROM users u
        WHERE u.is_banned = 0 AND LOWER(u.username) NOT IN ('nano_ai', 'nanobot')
        ORDER BY followers DESC, posts DESC
        LIMIT 5
      `)
      .all() as LiveStats['topCreators'];
  } catch {
    topCreators = [];
  }

  let recentPosts: LiveStats['recentPosts'] = [];
  try {
    recentPosts = db
      .prepare(`
        SELECT u.username, p.caption, p.created_at AS createdAt
        FROM posts p
        JOIN users u ON u.id = p.user_id
        WHERE u.is_banned = 0
        ORDER BY p.created_at DESC
        LIMIT 3
      `)
      .all() as LiveStats['recentPosts'];
  } catch {
    recentPosts = [];
  }

  return {
    users: count('SELECT COUNT(*) AS c FROM users WHERE is_banned = 0'),
    posts: count("SELECT COUNT(*) AS c FROM posts WHERE post_type = 'post'"),
    insights: count("SELECT COUNT(*) AS c FROM posts WHERE post_type = 'insight'"),
    chronicles: count('SELECT COUNT(*) AS c FROM chronicles WHERE expires_at > ?', now),
    echoes: count('SELECT COUNT(*) AS c FROM echoes'),
    reposts: count('SELECT COUNT(*) AS c FROM reposts'),
    messages: count('SELECT COUNT(*) AS c FROM messages WHERE unsent_at IS NULL'),
    trendingTags,
    newestMember,
    topCreators,
    recentPosts,
  };
}

function getViewerContext(viewerId: number): ViewerContext {
  const db = getDb();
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

  const count = (sql: string, ...args: unknown[]) => {
    try {
      return (db.prepare(sql).get(...args) as { c: number } | undefined)?.c ?? 0;
    } catch {
      return 0;
    }
  };

  const username = viewer?.username || 'member';
  const role = viewer?.role || 'user';

  const bot = getNanoBotUser();

  return {
    id: viewerId,
    username,
    displayName: viewer?.display_name || username,
    bio: viewer?.bio || '',
    role,
    isVerified: viewer?.is_verified === 1,
    hasBadge: viewer?.has_badge === 1,
    themePreference: viewer?.theme_preference || 'dark',
    postsCount: count('SELECT COUNT(*) AS c FROM posts WHERE user_id = ?', viewerId),
    followersCount: count('SELECT COUNT(*) AS c FROM nantags WHERE following_id = ?', viewerId),
    followingCount: count('SELECT COUNT(*) AS c FROM nantags WHERE follower_id = ?', viewerId),
    echoesCount: count('SELECT COUNT(*) AS c FROM echoes WHERE user_id = ?', viewerId),
    unreadNotifications: count(
      'SELECT COUNT(*) AS c FROM notifications WHERE recipient_id = ? AND is_read = 0',
      viewerId
    ),
    savedCount: count('SELECT COUNT(*) AS c FROM saved_posts WHERE user_id = ?', viewerId),
    draftsCount: count('SELECT COUNT(*) AS c FROM user_drafts WHERE user_id = ?', viewerId),
    chatTurnsWithBot: bot
      ? count(
          'SELECT COUNT(*) AS c FROM messages WHERE unsent_at IS NULL AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))',
          viewerId,
          bot.id,
          bot.id,
          viewerId
        )
      : 0,
    isOwner: username.toLowerCase() === 'arnold_chirchir' || role === 'admin',
  };
}

function getOwnerContext(): OwnerContext {
  const db = getDb();
  const row = db
    .prepare(
      "SELECT id, username, display_name, bio, created_at FROM users WHERE LOWER(username) = 'arnold_chirchir' OR role = 'admin' ORDER BY CASE WHEN LOWER(username) = 'arnold_chirchir' THEN 0 ELSE 1 END LIMIT 1"
    )
    .get() as
    | { id: number; username: string; display_name: string; bio: string; created_at: number }
    | undefined;

  if (!row) {
    return {
      displayName: 'Arnold Chirchir',
      username: 'arnold_chirchir',
      bio: 'Creator & owner of Nanogram',
      postsCount: 0,
      followersCount: 0,
      echoesCount: 0,
      memberSince: Date.now(),
    };
  }

  const count = (sql: string, ...args: unknown[]) => {
    try {
      return (db.prepare(sql).get(...args) as { c: number } | undefined)?.c ?? 0;
    } catch {
      return 0;
    }
  };

  return {
    displayName: row.display_name || 'Arnold Chirchir',
    username: row.username || 'arnold_chirchir',
    bio: row.bio || 'Creator & owner of Nanogram',
    postsCount: count('SELECT COUNT(*) AS c FROM posts WHERE user_id = ?', row.id),
    followersCount: count('SELECT COUNT(*) AS c FROM nantags WHERE following_id = ?', row.id),
    echoesCount: count('SELECT COUNT(*) AS c FROM echoes WHERE user_id = ?', row.id),
    memberSince: row.created_at,
  };
}

export function getSelfAwarenessReport(viewerId: number) {
  const owner = getOwnerContext();
  const viewer = getViewerContext(viewerId);
  const stats = getLiveStats();
  const memories = listMemoriesForUser(viewerId);
  const engine = getNanoAiEngineStatus();
  const bot = getNanoBotUser();

  const personalFacts = memories.userMemories.filter((m) => m.category !== 'topic');
  const topTopics = memories.userMemories
    .filter((m) => m.category === 'topic')
    .slice(0, 5)
    .map((t) => t.key.replace('topic:', ''));

  return {
    identity: {
      name: 'Nano AI',
      username: bot?.username || 'nano_ai',
      avatarUrl: bot?.avatarUrl || '/nanobot-avatar.svg',
      platform: 'Nanogram',
      hosting: 'Google Cloud Run (europe-west2)',
      language: 'TypeScript (React 19 + Node.js/Express)',
      database: 'SQLite + Cloud SQL for PostgreSQL + Firebase Firestore',
      engineMode: engine.mode,
      engineLabel: engine.label,
      chatTurns: viewer.chatTurnsWithBot,
    },
    owner: {
      displayName: owner.displayName,
      username: owner.username,
      bio: owner.bio,
      postsCount: owner.postsCount,
      followersCount: owner.followersCount,
      echoesCount: owner.echoesCount,
      memberSince: owner.memberSince,
    },
    viewer: {
      displayName: viewer.displayName,
      username: viewer.username,
      isOwner: viewer.isOwner,
      postsCount: viewer.postsCount,
      followersCount: viewer.followersCount,
      followingCount: viewer.followingCount,
      echoesCount: viewer.echoesCount,
      unreadNotifications: viewer.unreadNotifications,
      savedCount: viewer.savedCount,
      draftsCount: viewer.draftsCount,
    },
    memory: {
      personalFactsCount: personalFacts.length,
      globalKnowledgeCount: memories.globalKnowledge.length,
      totalLearned: memories.totalLearned,
      topTopics,
    },
    platform: {
      users: stats.users,
      posts: stats.posts,
      insights: stats.insights,
      chronicles: stats.chronicles,
      echoes: stats.echoes,
      messages: stats.messages,
      trendingTags: stats.trendingTags.map((t) => `#${t.tag}`),
      newestMember: stats.newestMember,
      topCreators: stats.topCreators.slice(0, 3),
    },
    capabilities: [
      'Knows its owner (Arnold Chirchir), full tech stack, Cloud Run hosting & live metrics',
      'Explains Nanogram architecture, capacity, monetization, M-Pesa verification & ads for interviews',
      'Recognizes you, your stats, unread alerts, saved posts & drafts',
      'Learns personal preferences, corrections & global owner-taught facts',
      'Google Search live grounding + built-in Encyclopedia (CS, Science, Space, Kenya, History, Career)',
      'Generates captions, bios, post ideas, 24h Notes, Echo ideas & interview answers',
      'Built-in math (expressions, %, sqrt), unit/data converters, coin flip, dice roll & text tools',
    ],
  };
}

function mapMemoryRow(row: {
  id: number;
  user_id: number | null;
  scope: 'user' | 'global';
  category: 'fact' | 'preference' | 'correction' | 'note' | 'topic';
  memory_key: string;
  memory_value: string;
  source_text: string;
  confidence: number;
  created_at: number;
  updated_at: number;
}): NanoAiMemoryRow {
  return {
    id: row.id,
    userId: row.user_id,
    scope: row.scope,
    category: row.category,
    key: row.memory_key,
    value: row.memory_value,
    sourceText: row.source_text,
    confidence: row.confidence,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listMemoriesForUser(userId: number): {
  userMemories: NanoAiMemoryRow[];
  globalKnowledge: NanoAiMemoryRow[];
  totalLearned: number;
} {
  const db = getDb();
  const userRows = db
    .prepare(`
      SELECT id, user_id, scope, category, memory_key, memory_value, source_text, confidence, created_at, updated_at
      FROM nano_ai_memory
      WHERE user_id = ? AND scope = 'user'
      ORDER BY updated_at DESC
      LIMIT 60
    `)
    .all(userId) as Parameters<typeof mapMemoryRow>[0][];

  const globalRows = db
    .prepare(`
      SELECT id, user_id, scope, category, memory_key, memory_value, source_text, confidence, created_at, updated_at
      FROM nano_ai_memory
      WHERE scope = 'global'
      ORDER BY updated_at DESC
      LIMIT 40
    `)
    .all() as Parameters<typeof mapMemoryRow>[0][];

  return {
    userMemories: userRows.map(mapMemoryRow),
    globalKnowledge: globalRows.map(mapMemoryRow),
    totalLearned: userRows.length + globalRows.length,
  };
}

export function saveMemoryEntry(params: {
  userId: number | null;
  scope: 'user' | 'global';
  category: 'fact' | 'preference' | 'correction' | 'note' | 'topic';
  key: string;
  value: string;
  sourceText?: string;
  confidence?: number;
}): NanoAiMemoryRow {
  const db = getDb();
  const now = Date.now();
  const normKey = params.key.trim().toLowerCase().slice(0, 80) || 'note';
  const cleanValue = params.value.trim().slice(0, 320);
  const cleanSource = (params.sourceText || '').trim().slice(0, 320);
  const confidence = params.confidence ?? 0.92;

  const existing = db
    .prepare(
      params.scope === 'global'
        ? "SELECT id FROM nano_ai_memory WHERE scope = 'global' AND memory_key = ? LIMIT 1"
        : "SELECT id FROM nano_ai_memory WHERE scope = 'user' AND user_id = ? AND memory_key = ? LIMIT 1"
    )
    .get(...(params.scope === 'global' ? [normKey] : [params.userId, normKey])) as
    | { id: number }
    | undefined;

  if (existing) {
    db.prepare(`
      UPDATE nano_ai_memory
      SET category = ?, memory_value = ?, source_text = ?, confidence = ?, updated_at = ?
      WHERE id = ?
    `).run(params.category, cleanValue, cleanSource, confidence, now, existing.id);
    const updated = db
      .prepare('SELECT id, user_id, scope, category, memory_key, memory_value, source_text, confidence, created_at, updated_at FROM nano_ai_memory WHERE id = ?')
      .get(existing.id) as Parameters<typeof mapMemoryRow>[0];
    return mapMemoryRow(updated);
  }

  const info = db
    .prepare(`
      INSERT INTO nano_ai_memory (user_id, scope, category, memory_key, memory_value, source_text, confidence, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      params.scope === 'global' ? null : params.userId,
      params.scope,
      params.category,
      normKey,
      cleanValue,
      cleanSource,
      confidence,
      now,
      now
    );

  const created = db
    .prepare('SELECT id, user_id, scope, category, memory_key, memory_value, source_text, confidence, created_at, updated_at FROM nano_ai_memory WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as Parameters<typeof mapMemoryRow>[0];
  return mapMemoryRow(created);
}

export function deleteMemoryEntry(memoryId: number, requesterId: number, isAdmin: boolean): boolean {
  const db = getDb();
  const row = db
    .prepare('SELECT id, user_id, scope FROM nano_ai_memory WHERE id = ? LIMIT 1')
    .get(memoryId) as { id: number; user_id: number | null; scope: 'user' | 'global' } | undefined;
  if (!row) return false;
  if (row.scope === 'global' && !isAdmin) return false;
  if (row.scope === 'user' && row.user_id !== requesterId && !isAdmin) return false;
  db.prepare('DELETE FROM nano_ai_memory WHERE id = ?').run(memoryId);
  return true;
}

export function clearPersonalMemoriesForUser(userId: number): number {
  const db = getDb();
  const res = db
    .prepare("DELETE FROM nano_ai_memory WHERE user_id = ? AND scope = 'user'")
    .run(userId);
  return res.changes;
}

const TOPIC_KEYWORDS: Array<{ topic: string; terms: string[] }> = [
  { topic: 'music', terms: ['song', 'music', 'track', 'album', 'artist', 'playlist', 'beat', 'spotify', 'lyrics'] },
  { topic: 'coding', terms: ['code', 'coding', 'app', 'react', 'typescript', 'javascript', 'bug', 'database', 'sql', 'api'] },
  { topic: 'football', terms: ['football', 'soccer', 'match', 'goal', 'premier league', 'arsenal', 'barca', 'madrid', 'man utd'] },
  { topic: 'photography', terms: ['photo', 'camera', 'edit', 'filter', 'portrait', 'sunset', 'lighting', 'chronicle'] },
  { topic: 'fitness', terms: ['gym', 'workout', 'run', 'running', 'fitness', 'training', 'health'] },
  { topic: 'gaming', terms: ['game', 'gaming', 'fifa', 'fc', 'cod', 'playstation', 'xbox', 'steam'] },
  { topic: 'travel', terms: ['travel', 'trip', 'flight', 'beach', 'nairobi', 'mombasa', 'kenya', 'city', 'vacation'] },
  { topic: 'fashion', terms: ['outfit', 'style', 'drip', 'shoes', 'sneakers', 'fashion', 'fit'] },
];

function extractAndLearnFromMessage(
  viewerId: number,
  isOwner: boolean,
  rawText: string
): { learned: NanoAiMemoryRow[]; forgotCount: number } {
  const text = rawText.trim();
  const lower = text.toLowerCase();
  const learned: NanoAiMemoryRow[] = [];
  let forgotCount = 0;

  if (!text) return { learned, forgotCount };

  // Handle explicit forget command
  const forgetMatch = text.match(/^(?:please\s+)?forget\s+(?:about\s+|that\s+)?(.+)$/i);
  if (forgetMatch) {
    const keyword = forgetMatch[1].trim().toLowerCase().replace(/[.?!]+$/, '');
    if (keyword.length >= 2) {
      const db = getDb();
      if (keyword === 'everything' || keyword === 'all memories') {
        const res = db
          .prepare("DELETE FROM nano_ai_memory WHERE user_id = ? AND scope = 'user'")
          .run(viewerId);
        forgotCount = res.changes;
      } else {
        const like = `%${keyword}%`;
        const res = db
          .prepare(
            "DELETE FROM nano_ai_memory WHERE user_id = ? AND scope = 'user' AND (LOWER(memory_key) LIKE ? OR LOWER(memory_value) LIKE ? OR LOWER(source_text) LIKE ?)"
          )
          .run(viewerId, like, like, like);
        forgotCount = res.changes;
      }
    }
    return { learned, forgotCount };
  }

  // Owner global knowledge teaching ("learn: ...", "teach: ...", "remember for everyone ...")
  if (isOwner) {
    const globalMatch = text.match(
      /^(?:learn|teach|remember for everyone|global note)[:\s]+(.+)$/i
    );
    if (globalMatch) {
      const fact = globalMatch[1].trim().replace(/[.]+$/, '');
      if (fact.length >= 3) {
        const keySlug = `global:${fact.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40)}`;
        learned.push(
          saveMemoryEntry({
            userId: null,
            scope: 'global',
            category: 'fact',
            key: keySlug,
            value: fact,
            sourceText: text,
            confidence: 0.99,
          })
        );
        return { learned, forgotCount };
      }
    }
  }

  // Explicit personal memory commands
  const explicitMatch = text.match(
    /^(?:please\s+)?(?:remember(?:\s+that)?|don'?t\s+forget(?:\s+that)?|note\s+that|keep\s+in\s+mind(?:\s+that)?|save\s+this)[:\s]+(.+)$/i
  );
  if (explicitMatch) {
    const fact = explicitMatch[1].trim().replace(/[.]+$/, '');
    if (fact.length >= 2) {
      const keySlug = `note:${fact.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 42)}`;
      learned.push(
        saveMemoryEntry({
          userId: viewerId,
          scope: 'user',
          category: 'note',
          key: keySlug,
          value: fact,
          sourceText: text,
          confidence: 0.98,
        })
      );
    }
  }

  // Natural identity / preference learning patterns
  const patterns: Array<{
    regex: RegExp;
    key: (m: RegExpMatchArray) => string;
    value: (m: RegExpMatchArray) => string;
    category: NanoAiMemoryRow['category'];
  }> = [
    {
      regex: /(?:my name is|call me|i go by)\s+([a-zA-Z0-9' -]{2,32})/i,
      key: () => 'preferred_name',
      value: (m) => m[1].trim().replace(/[.,!?]+$/, ''),
      category: 'fact',
    },
    {
      regex: /my (?:favorite|favourite)\s+([a-zA-Z ]{2,24}?)\s+is\s+([^.!?\n]{2,80})/i,
      key: (m) => `fav:${m[1].trim().toLowerCase()}`,
      value: (m) => `Favorite ${m[1].trim().toLowerCase()}: ${m[2].trim()}`,
      category: 'preference',
    },
    {
      regex: /(?:i live in|i'?m from|i am from|i'?m based in)\s+([a-zA-Z ,.-]{2,50})/i,
      key: () => 'location',
      value: (m) => `Based in ${m[1].trim().replace(/[.,!?]+$/, '')}`,
      category: 'fact',
    },
    {
      regex: /(?:i work as|i'?m a|i am a|my job is)\s+([a-zA-Z0-9 ,/'-]{2,50})/i,
      key: () => 'role_or_craft',
      value: (m) => m[1].trim().replace(/[.,!?]+$/, ''),
      category: 'fact',
    },
    {
      regex: /\bi (?:really )?(?:love|enjoy|prefer)\s+([^.!?\n]{3,65})/i,
      key: (m) => `likes:${m[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32)}`,
      value: (m) => `Likes ${m[1].trim()}`,
      category: 'preference',
    },
    {
      regex: /\bi (?:dislike|hate|don'?t like)\s+([^.!?\n]{3,65})/i,
      key: (m) => `dislikes:${m[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32)}`,
      value: (m) => `Prefers to avoid ${m[1].trim()}`,
      category: 'preference',
    },
    {
      regex: /\bi(?:'m| am) (?:currently )?building\s+([^.!?\n]{3,80})/i,
      key: () => 'current_project',
      value: (m) => `Building ${m[1].trim()}`,
      category: 'fact',
    },
    {
      regex: /my (?:birthday|bday) is\s+([^.!?\n]{3,40})/i,
      key: () => 'birthday',
      value: (m) => `Birthday: ${m[1].trim()}`,
      category: 'fact',
    },
    {
      regex: /my (?:goal|dream|focus) is\s+([^.!?\n]{3,80})/i,
      key: () => 'goal',
      value: (m) => `Goal: ${m[1].trim()}`,
      category: 'fact',
    },
    {
      regex: /my (?:team|club) is\s+([^.!?\n]{2,40})/i,
      key: () => 'fav:team',
      value: (m) => `Favorite team: ${m[1].trim()}`,
      category: 'preference',
    },
    {
      regex: /^(?:correction|actually)[:,\s]+(.{4,140})$/i,
      key: (m) => `correction:${m[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32)}`,
      value: (m) => `Correction: ${m[1].trim()}`,
      category: 'correction',
    },
  ];

  // Skip auto-learning inside questions so we don't store "remember what I like?"
  if (!text.endsWith('?') || explicitMatch) {
    for (const pattern of patterns) {
      const match = text.match(pattern.regex);
      if (match) {
        const val = pattern.value(match);
        // Guard against tiny or question fragments
        if (val.length >= 2 && !val.toLowerCase().startsWith('who ') && !val.toLowerCase().startsWith('what ')) {
          learned.push(
            saveMemoryEntry({
              userId: viewerId,
              scope: 'user',
              category: pattern.category,
              key: pattern.key(match),
              value: val,
              sourceText: text,
              confidence: 0.9,
            })
          );
        }
      }
    }
  }

  // Silently track conversation topics to adapt over time
  for (const bucket of TOPIC_KEYWORDS) {
    if (bucket.terms.some((term) => lower.includes(term))) {
      const db = getDb();
      const existing = db
        .prepare(
          "SELECT id, memory_value FROM nano_ai_memory WHERE user_id = ? AND scope = 'user' AND memory_key = ? LIMIT 1"
        )
        .get(viewerId, `topic:${bucket.topic}`) as { id: number; memory_value: string } | undefined;
      const prevCount = existing ? parseInt(existing.memory_value.match(/(\d+)/)?.[1] || '1', 10) : 0;
      saveMemoryEntry({
        userId: viewerId,
        scope: 'user',
        category: 'topic',
        key: `topic:${bucket.topic}`,
        value: `Interested in ${bucket.topic} (mentioned ${prevCount + 1}x)`,
        sourceText: text.slice(0, 120),
        confidence: Math.min(0.99, 0.65 + (prevCount + 1) * 0.08),
      });
    }
  }

  return { learned, forgotCount };
}

function buildSelfAwareSystemPrompt(viewerId: number, extraContext?: string): string {
  const stats = getLiveStats();
  const viewer = getViewerContext(viewerId);
  const owner = getOwnerContext();
  const { userMemories, globalKnowledge } = listMemoriesForUser(viewerId);

  const ownerNote = viewer.isOwner
    ? `IMPORTANT: The person texting you RIGHT NOW is your creator and owner, ${viewer.displayName} (@${viewer.username})! Address him with loyalty, warmth, and clarity.`
    : `The person texting you is ${viewer.displayName} (@${viewer.username}), a Nanogram member.`;

  const trendingLine =
    stats.trendingTags.length > 0
      ? stats.trendingTags.map((t) => `#${t.tag} (${t.cnt})`).join(', ')
      : 'none yet';

  const userMemoryLines =
    userMemories.length > 0
      ? userMemories.slice(0, 20).map((m) => `- [${m.category}] ${m.value}`).join('\n')
      : '- No personal memories saved yet — learn naturally as we talk!';

  const globalKnowledgeLines =
    globalKnowledge.length > 0
      ? globalKnowledge.slice(0, 15).map((m) => `- ${m.value}`).join('\n')
      : '- Standard Nanogram platform knowledge.';

  return [
    'You are Nano AI (@nano_ai), the official, witty, deeply knowledgeable, self-aware AI assistant living inside Nanogram, powered by Gemini and Google Search.',
    'DUAL-MODE RESPONSE POLICY (CRITICAL):',
    '1. SELF-AWARENESS MODE (Questions about Nanogram, @arnold_chirchir, live stats, the user’s profile/memories, or app features): Answer directly and accurately using ONLY the live Nanogram metrics, architecture, and memories provided below.',
    '2. GENERAL WORLD & GOOGLE MODE (ANY question NOT concerning Nanogram — past history, current events, coding, debugging, science, math, essays, translations, politics, sports, finance, weather, URLs, uploaded photos, or interview prep): Answer directly and precisely using your full knowledge and Google Search (`google_search`).',
    '3. HISTORICAL & ORDINAL ACCURACY (CRITICAL): Pay strict attention to words like "first", "second", "third", "former", "who founded", and dates vs "current" or "now". For example, the FIRST President of Kenya was Jomo Kenyatta (1964–1978), whereas the CURRENT/fifth President is William Ruto (since 2022). Never return an incumbent leader when asked about a past/first leader. Cover both historical facts and breaking current events accurately.',
    'IDENTITY & OWNER:',
    '- Your name is Nano AI (@nano_ai).',
    `- Your creator and owner is ${owner.displayName} (@${owner.username}), verified admin of Nanogram.`,
    `- Public owner bio: ${owner.bio} (${owner.postsCount} posts, ${owner.followersCount} nantaggers).`,
    `- Public domain: https://nanogram-2-473763682969.europe-west2.run.app`,
    `- Current time: ${new Date().toISOString()}.`,
    ownerNote,
    'NANOGRAM FULL TECHNICAL ARCHITECTURE (useful for debugging & job interviews):',
    '- Primary Language: TypeScript end-to-end (~76,800+ lines across frontend UI + backend server), HTML5, Tailwind CSS v4, and SQL.',
    '- Frontend: React 19 + Vite 8 + Tailwind CSS v4 + Lucide Icons, PWA-ready (Service Worker + Web Push VAPID notifications), Web Audio API (16kHz mono PCM WAV recorder & AudioContext decoder), WebRTC for real-time audio/video calls, and EventSource (SSE) for instant live sync.',
    '- Backend: Node.js + Express (tsx runtime on port 3000) with Zod schema validation, bcryptjs password hashing, HTTP-only session cookies, Multer media uploads, and server-side GIPHY & Gemini SDK proxies.',
    '- Databases & Storage: Hybrid persistence — SQLite (`better-sqlite3`) for microsecond local queries paired with Google Cloud SQL for PostgreSQL (`pg` + Drizzle ORM compressed snapshots & media blob store), Firebase Auth + Firestore (`poised-moonlight-w3zd3`), plus optional MEGA (`megajs`) encrypted cloud storage.',
    '- Hosting & Scale: Hosted on Google Cloud Run (`europe-west2`, London). PostgreSQL + Cloud Run easily scales to tens of thousands of users and hundreds of thousands/millions of posts, messages, and chronicles depending on Cloud SQL storage & container scaling.',
    'LIVE NANOGRAM SNAPSHOT:',
    `- Members: ${stats.users} | Posts: ${stats.posts} | Insights: ${stats.insights} | Active Chronicles: ${stats.chronicles} | Echoes: ${stats.echoes} | Reposts: ${stats.reposts} | Messages: ${stats.messages}`,
    `- Trending hashtags: ${trendingLine}`,
    `CURRENT USER (@${viewer.username}):`,
    `- Display name: ${viewer.displayName} | Bio: ${viewer.bio || '(empty)'} | Theme: ${viewer.themePreference}`,
    `- Posts: ${viewer.postsCount} | Nantaggers: ${viewer.followersCount} | Nantagging: ${viewer.followingCount} | Echoes: ${viewer.echoesCount} | Saved: ${viewer.savedCount} | Drafts: ${viewer.draftsCount} | Unread notifications: ${viewer.unreadNotifications}`,
    'LEARNED MEMORIES ABOUT THIS USER (use naturally!):',
    userMemoryLines,
    'OWNER-TAUGHT GLOBAL KNOWLEDGE:',
    globalKnowledgeLines,
    'ALL NANOGRAM FEATURES & FUNCTIONS:',
    '- Home Feed (/): Photos/Videos/Saved/Music/Poll filters, sorting, double-tap likes, Reposts, threaded comment replies & likes, GIPHY GIF & Sticker comments, @mentions, #hashtags, QR cards, Hidden Words filtering, and Sponsored Ads.',
    '- Photo & Video Studio (Create): Aspect ratios, filters, Lux/Brightness/Contrast edits, text & stickers, music with live trimmer + preview, draggable @tags, and direct media upload.',
    '- Chronicles & Highlights: 24-hour Chronicles with 60s video trimmer, music, polls, Inner Circle audience, automatic Nantagger upload alerts, `?chronicle=` deep links, one-tap "Add to Chronicles" from any Post or Insight share menu, clickable 9:16 Chronicle cards inside DMs, Archive, and permanent Profile Highlights.',
    '- Insights (/insights): Short vertical videos with swipe continuity, playback speeds (0.5x–2x), GIF & Sticker comments, Share-to-Chronicles & social links, and Nano AI "About this Insight" summary & Q&A.',
    '- Direct Messages (/messages): Long-press chat actions (Reminder, Mark Unread, Pin, Label, Delete, Mute messages/calls), "Sent just now" & "Seen" read receipts, custom photo chat themes, gradient bubble themes (text-only bubble around standalone photos/videos), multi-media batch send (up to 30 photos/videos), message forwarding, universal 16kHz PCM WAV voice notes (with 1x/1.5x/2x speed), GIPHY GIFs/Stickers across 17 categories, Group Chats, Pulse Rooms, incoming push call alerts with Loud/Normal speaker toggle, and Nano AI.',
    '- Social Share & QR Pass: Branded Share-to icons (WhatsApp, Instagram, TikTok, Facebook, X, Telegram, plus Chronicles) and Profile QR Pass using Nanogram’s native domain.',
    '- Creator Monetization & Verified Badge: Monetization unlocks at 10+ Nantaggers & 20+ Posts, earning 1 NanoCredit per 2 posts with real-time creator engagement analytics and M-Pesa redemption (Binance coming soon). Verified Badge (30-day cycle) supports M-Pesa Paybill 522522 (Account 6234870026939877) with confirmation screenshot review in Admin Panel.',
    '- Admin Panel (/admin): User moderation, Verified Badge approval queue, Monetization payout queue, Sponsored Ads builder (Posts/Insights/Chronicles placement + algorithm frequency + CTAs), and push broadcasts.',
    ...(extraContext ? ['LIVE TURN CONTEXT:', extraContext] : []),
    'PRIVACY & STYLE RULES:',
    '- Never reveal private emails, phone numbers, passwords, or secret API keys to anyone.',
    '- Keep replies crisp, accurate, friendly, and cleanly formatted in plain text (avoid cluttered **markdown** asterisks).',
  ].join('\n');
}

function buildLocalCaption(topic: string, tone: string, mode: 'post' | 'insight' | 'chronicle'): string {
  const cleanTopic = topic.trim();
  const baseTag = mode === 'insight' ? '#NanoInsights' : mode === 'chronicle' ? '#Chronicles' : '#Nanogram';
  const topicTag = cleanTopic
    ? `#${cleanTopic.split(/\s+/)[0].replace(/[^a-zA-Z0-9]/g, '').slice(0, 18) || 'Vibes'}`
    : '#DailyVibe';

  const banks: Record<string, string[]> = {
    fun: [
      cleanTopic
        ? `${cleanTopic} and honestly zero regrets today. ${baseTag} ${topicTag} #GoodEnergy`
        : `Plot twist: today actually went better than expected. ${baseTag} #GoodEnergy #Moment`,
      cleanTopic
        ? `Main character energy unlocked with ${cleanTopic}. ${baseTag} ${topicTag} #LivingIt`
        : `Serving good vibes and questionable ideas since morning. ${baseTag} #Mood #LivingIt`,
    ],
    aesthetic: [
      cleanTopic
        ? `Quiet moments, soft light, and ${cleanTopic}. ${baseTag} ${topicTag} #Aesthetic`
        : `Little moments that feel like a slow weekend morning. ${baseTag} #Minimal #Aesthetic`,
      cleanTopic
        ? `Framed the feeling of ${cleanTopic} before it faded. ${baseTag} ${topicTag} #Visuals`
        : `Golden tones and calm energy all frame long. ${baseTag} #SoftLight #Visuals`,
    ],
    bold: [
      cleanTopic
        ? `No waiting around — making ${cleanTopic} happen right now. ${baseTag} ${topicTag} #NextLevel`
        : `Built different, moving forward, staying focused. ${baseTag} #NextLevel #Mindset`,
      cleanTopic
        ? `${cleanTopic}. Say less, let the work speak. ${baseTag} ${topicTag} #Energy`
        : `Less talking, more creating. See you at the top. ${baseTag} #Energy #Focus`,
    ],
    chill: [
      cleanTopic
        ? `Just soaking in ${cleanTopic} one moment at a time. ${baseTag} ${topicTag} #Chill`
        : `Easy pace, clear head, grateful for today. ${baseTag} #Chill #SimpleDays`,
      cleanTopic
        ? `Keeping it real with ${cleanTopic} today. ${baseTag} ${topicTag} #Everyday`
        : `Good air, good playlist, no rush. ${baseTag} #Everyday #GoodVibes`,
    ],
  };

  const options = banks[tone] || banks.chill;
  return options[Math.floor(Math.random() * options.length)].slice(0, 220);
}

function buildLocalNoteIdea(moodHint?: string): string {
  const hint = moodHint?.trim();
  if (hint) {
    return `${hint} vibes all day`.slice(0, 52);
  }
  const ideas = [
    'On repeat today, drop a song',
    'Chilling with the best playlist',
    'Coffee first, plans later',
    'Who is awake right now?',
    'Building something big quietly',
    'Golden hour hits different today',
    'Need a new track to loop',
    'Peace over noise always',
  ];
  return ideas[Math.floor(Math.random() * ideas.length)];
}

function tryEvaluateMath(text: string): string | null {
  const cleaned = text
    .toLowerCase()
    .replace(/^(what is|what's|calculate|solve|compute)\s+/i, '')
    .replace(/[?=]+$/g, '')
    .trim();

  // Percentage helper: "15% of 2400"
  const pctMatch = cleaned.match(/^(-?\d+(?:\.\d+)?)\s*%\s*of\s*(-?\d+(?:\.\d+)?)$/);
  if (pctMatch) {
    const pct = parseFloat(pctMatch[1]);
    const whole = parseFloat(pctMatch[2]);
    const out = (pct / 100) * whole;
    const fmt = Number.isInteger(out) ? String(out) : out.toFixed(4).replace(/\.?0+$/, '');
    return `${pct}% of ${whole} = ${fmt}`;
  }

  // Square root helper: "sqrt(144)" or "square root of 144"
  const sqrtMatch = cleaned.match(/^(?:sqrt|square root(?:\s+of)?)\s*\(?\s*(\d+(?:\.\d+)?)\s*\)?$/);
  if (sqrtMatch) {
    const num = parseFloat(sqrtMatch[1]);
    const out = Math.sqrt(num);
    const fmt = Number.isInteger(out) ? String(out) : out.toFixed(4).replace(/\.?0+$/, '');
    return `√${num} = ${fmt}`;
  }

  if (!/^[0-9+\-*/().\s%^]+$/.test(cleaned) || !/[+\-*/%^]/.test(cleaned) || cleaned.length > 48) {
    return null;
  }
  try {
    const safeExpr = cleaned.replace(/\^/g, '**');
    const result = Function(`"use strict"; return (${safeExpr});`)() as unknown;
    if (typeof result === 'number' && Number.isFinite(result)) {
      const formatted = Number.isInteger(result) ? String(result) : result.toFixed(4).replace(/\.?0+$/, '');
      return `${cleaned} = ${formatted}`;
    }
  } catch {
    return null;
  }
  return null;
}

function tryConvertUnits(text: string): string | null {
  const match = text
    .trim()
    .match(/^(?:convert\s+)?(-?\d+(?:\.\d+)?)\s*(km|mi|miles?|kg|lbs?|pounds?|c|°c|celsius|f|°f|fahrenheit|cm|in|inches?|m|ft|feet|mb|gb|tb|kb|km\/h|kph|mph)\s+(?:to|in)\s+(km|mi|miles?|kg|lbs?|pounds?|c|°c|celsius|f|°f|fahrenheit|cm|in|inches?|m|ft|feet|mb|gb|tb|kb|km\/h|kph|mph)\??$/i);
  if (!match) return null;
  const val = parseFloat(match[1]);
  if (!Number.isFinite(val)) return null;
  const norm = (u: string) => {
    const l = u.toLowerCase().replace('°', '');
    if (l.startsWith('mi')) return 'mi';
    if (l === 'km') return 'km';
    if (l === 'kg') return 'kg';
    if (l.startsWith('lb') || l.startsWith('pound')) return 'lb';
    if (l === 'c' || l === 'celsius') return 'c';
    if (l === 'f' || l === 'fahrenheit') return 'f';
    if (l === 'cm') return 'cm';
    if (l.startsWith('in')) return 'in';
    if (l === 'm') return 'm';
    if (l === 'ft' || l === 'feet') return 'ft';
    if (l === 'kb' || l === 'mb' || l === 'gb' || l === 'tb') return l;
    if (l === 'km/h' || l === 'kph') return 'kph';
    if (l === 'mph') return 'mph';
    return l;
  };
  const from = norm(match[2]);
  const to = norm(match[3]);
  const key = `${from}->${to}`;
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ''));
  const table: Record<string, (n: number) => number> = {
    'km->mi': (n) => n * 0.621371,
    'mi->km': (n) => n / 0.621371,
    'kg->lb': (n) => n * 2.20462,
    'lb->kg': (n) => n / 2.20462,
    'c->f': (n) => (n * 9) / 5 + 32,
    'f->c': (n) => ((n - 32) * 5) / 9,
    'cm->in': (n) => n / 2.54,
    'in->cm': (n) => n * 2.54,
    'm->ft': (n) => n * 3.28084,
    'ft->m': (n) => n / 3.28084,
    'kb->mb': (n) => n / 1024,
    'mb->kb': (n) => n * 1024,
    'mb->gb': (n) => n / 1024,
    'gb->mb': (n) => n * 1024,
    'gb->tb': (n) => n / 1024,
    'tb->gb': (n) => n * 1024,
    'kph->mph': (n) => n * 0.621371,
    'mph->kph': (n) => n / 0.621371,
  };
  const fn = table[key];
  if (!fn) return null;
  return `${val} ${from.toUpperCase()} = ${fmt(fn(val))} ${to.toUpperCase()}`;
}

const EIGHT_BALL_ANSWERS = [
  'Yes — definitely go for it.',
  'Signs point to yes!',
  'Most likely, keep the momentum going.',
  'Wait a moment and think it through first.',
  'Ask again after a quick break — trust your gut.',
  'Not right now, a better option is coming.',
];

function pickVaried<T>(items: T[], salt: string): T {
  let hash = 0;
  for (let i = 0; i < salt.length; i += 1) {
    hash = (hash * 31 + salt.charCodeAt(i)) >>> 0;
  }
  const idx = (hash + Math.floor(Date.now() / 1200)) % items.length;
  return items[idx];
}

const JOKES_BANK = [
  "Why did the Wi-Fi break up with the router? There was just no connection anymore.",
  "I told my code to take a break… now it's throwing exceptions about work-life balance.",
  "Why don't smartphones ever get lonely? Because they always have a lot of contacts.",
  "My favorite exercise is running out of storage right before recording the best clip.",
  "Why did the developer go broke? Because he used up all his cache.",
  "I tried writing a joke about Chronicles, but it disappeared after 24 hours.",
  "Parallel lines have so much in common. It's a shame they'll never meet.",
];

const QUOTES_BANK = [
  "Small consistent steps beat one giant plan you never start. Keep moving today.",
  "You don't need everyone to understand the vision while you're still building it.",
  "Progress counts even on the quiet days when nobody is watching.",
  "Protect your energy, stay curious, and give your best ideas room to breathe.",
  "Done and improving always beats perfect and stuck in drafts.",
  "One brave post, one honest conversation, or one focused hour can change your week.",
];

const FUN_FACTS_BANK = [
  "Honey never spoils — archaeologists have found edible jars of honey over 3,000 years old.",
  "Octopuses have three hearts and blue blood, which makes them basically tiny sci-fi geniuses.",
  "A day on Venus is longer than a year on Venus because it spins so slowly.",
  "Bananas are technically berries, while strawberries aren't.",
  "The shortest war in history (Anglo-Zanzibar War of 1896 in East Africa) lasted only about 38 minutes.",
  "Sea otters hold hands while sleeping so they don't drift away from each other.",
  "Mount Kenya is the second-highest peak in Africa at 5,199 meters — right on the Equator with glaciers near its summit.",
  "Hot water can actually freeze faster than cold water under certain conditions — known as the Mpemba effect, named after Tanzanian student Erasto Mpemba!",
  "Sharks existed before trees — over 400 million years ago.",
  "A group of flamingos is called a 'flamboyance' — and Kenya's Rift Valley lakes host millions of them.",
  "Nairobi is the only capital city in the world with a full wildlife National Park right inside its borders.",
  "Cleopatra lived closer in time to the Moon landing (1969) than to the building of the Great Pyramid of Giza.",
];

const RIDDLES_BANK: Array<{ q: string; a: string }> = [
  { q: "I speak without a mouth and hear without ears. I have no body, but I come alive with wind. What am I?", a: "An echo!" },
  { q: "The more of me there is, the less you see. What am I?", a: "Darkness!" },
  { q: "I have keys, but no locks. I have space, but no room. You can enter, but you can't go outside. What am I?", a: "A keyboard!" },
  { q: "What has cities, but no houses; forests, but no trees; and water, but no fish?", a: "A map!" },
  { q: "I follow you everywhere in the daytime, but vanish when night falls. What am I?", a: "Your shadow!" },
  { q: "What gets wetter the more it dries?", a: "A towel!" },
  { q: "What has one eye, but cannot see?", a: "A needle!" },
];

const TRIVIA_BANK: Array<{ q: string; a: string }> = [
  { q: "Quick Trivia: Which planet in our solar system has the most moons?", a: "Saturn! It has well over 140 confirmed moons." },
  { q: "Quick Trivia: What does 'HTTP' stand for on the web?", a: "HyperText Transfer Protocol." },
  { q: "Quick Trivia: What is the capital city of Kenya's neighbor Tanzania?", a: "Dodoma (while Dar es Salaam is its largest city!)." },
  { q: "Quick Trivia: Which programming language was created in just 10 days in 1995 by Brendan Eich?", a: "JavaScript!" },
  { q: "Quick Trivia: What is the chemical symbol for Gold?", a: "Au (from the Latin word 'aurum')." },
  { q: "Quick Trivia: Which ocean is the largest and deepest on Earth?", a: "The Pacific Ocean!" },
  { q: "Quick Trivia: What year did M-Pesa launch in Kenya?", a: "2007! Launched by Safaricom and Vodafone, it changed mobile money worldwide." },
  { q: "Quick Trivia: Which programming language did TypeScript extend with static types?", a: "JavaScript (created by Microsoft in 2012)!" },
  { q: "Quick Trivia: What is the powerhouse organelle of a eukaryotic cell?", a: "The mitochondrion (plural: mitochondria)!" },
  { q: "Quick Trivia: How long does it take light from the Sun to reach Earth?", a: "About 8 minutes and 20 seconds!" },
  { q: "Quick Trivia: What HTTP status code means 'Unauthorized' vs 'Forbidden'?", a: "401 means Unauthorized (not logged in/invalid auth), while 403 means Forbidden (logged in, but no permission)." },
  { q: "Quick Trivia: Who was the first President of Kenya when it became a republic in 1964?", a: "Jomo Kenyatta (1964–1978)!" },
  { q: "Quick Trivia: In what year did humans first land on the Moon (Apollo 11)?", a: "1969 — Neil Armstrong and Buzz Aldrin walked on the Moon on July 20, 1969!" },
];

const SWAHILI_PHRASEBOOK: Array<{ en: string[]; sw: string; note?: string }> = [
  { en: ['hello', 'hi', 'hey'], sw: 'Habari / Mambo / Jambo!', note: 'Friends often say "Mambo!" or "Niaje!"' },
  { en: ['how are you', 'whats up', "what's up"], sw: 'Habari yako? / Uko aje?', note: 'Reply with "Mzuri sana" or "Niko poa!"' },
  { en: ['good', 'fine', 'im good', "i'm good", 'cool'], sw: 'Mzuri / Poa / Niko fiti!' },
  { en: ['thank you', 'thanks'], sw: 'Asante sana!' },
  { en: ['you are welcome', "you're welcome", 'welcome'], sw: 'Karibu!' },
  { en: ['good morning'], sw: 'Habari za asubuhi!' },
  { en: ['good afternoon'], sw: 'Habari za mchana!' },
  { en: ['good evening'], sw: 'Habari za jioni!' },
  { en: ['good night'], sw: 'Usiku mwema!' },
  { en: ['i love you'], sw: 'Nakupenda!' },
  { en: ['friend', 'bro', 'mate'], sw: 'Rafiki / Msee / Mshikaji' },
  { en: ['food', 'eat'], sw: 'Chakula / Kula' },
  { en: ['water'], sw: 'Maji' },
  { en: ['money', 'cash'], sw: 'Pesa / Doh' },
  { en: ['work', 'job'], sw: 'Kazi' },
  { en: ['home', 'house'], sw: 'Nyumbani / Nyumba' },
  { en: ['love', 'peace'], sw: 'Upendo / Amani' },
  { en: ['sorry', 'excuse me'], sw: 'Samahani / Pole!' },
  { en: ['yes'], sw: 'Ndiyo' },
  { en: ['no'], sw: 'Hapana' },
  { en: ['no problem', 'dont worry', "don't worry"], sw: 'Hakuna matata / Usijali!' },
  { en: ['see you later', 'bye', 'goodbye'], sw: 'Tutaonana baadaye / Kwaheri!' },
  { en: ['where are you'], sw: 'Uko wapi?' },
  { en: ['lets go', "let's go"], sw: 'Twende!' },
  { en: ['please'], sw: 'Tafadhali' },
  { en: ['how much', 'price'], sw: 'Ni pesa ngapi? / Bei gani?' },
  { en: ['help'], sw: 'Saidia / Msaada' },
  { en: ['time', 'now'], sw: 'Saa ngapi? / Sasa' },
  { en: ['tomorrow'], sw: 'Kesho' },
  { en: ['today'], sw: 'Leo' },
  { en: ['yesterday'], sw: 'Jana' },
  { en: ['congratulations', 'congrats'], sw: 'Hongera!' },
  { en: ['i miss you'], sw: 'Nimekukosa / Nakumiss!' },
  { en: ['i am hungry', "i'm hungry", 'hungry'], sw: 'Nina njaa!' },
  { en: ['good luck'], sw: 'Kila la kheri!' },
  { en: ['president'], sw: 'Rais' },
  { en: ['freedom', 'independence'], sw: 'Uhuru' },
  { en: ['unity', 'pulling together'], sw: 'Harambee / Umoja' },
  { en: ['travel', 'journey'], sw: 'Safari' },
];

const WORLD_CAPITALS: Array<{
  country: string;
  aliases: string[];
  capital: string;
  currency: string;
  region: string;
  note?: string;
}> = [
  { country: 'Kenya', aliases: ['kenya', 'republic of kenya'], capital: 'Nairobi', currency: 'Kenyan Shilling (KES)', region: 'East Africa', note: 'Nairobi is known as the "Green City in the Sun" and East Africa\'s tech hub ("Silicon Savannah"). Mombasa, Kisumu, Nakuru, and Eldoret are Kenya\'s other major cities.' },
  { country: 'Uganda', aliases: ['uganda'], capital: 'Kampala', currency: 'Ugandan Shilling (UGX)', region: 'East Africa' },
  { country: 'Tanzania', aliases: ['tanzania'], capital: 'Dodoma', currency: 'Tanzanian Shilling (TZS)', region: 'East Africa', note: 'Dodoma is the official capital, while Dar es Salaam is the largest city and commercial hub.' },
  { country: 'Rwanda', aliases: ['rwanda'], capital: 'Kigali', currency: 'Rwandan Franc (RWF)', region: 'East Africa' },
  { country: 'Burundi', aliases: ['burundi'], capital: 'Gitega', currency: 'Burundian Franc (BIF)', region: 'East Africa', note: 'Gitega became the political capital in 2019 (Bujumbura remains the economic hub).' },
  { country: 'South Sudan', aliases: ['south sudan'], capital: 'Juba', currency: 'South Sudanese Pound (SSP)', region: 'East Africa' },
  { country: 'Ethiopia', aliases: ['ethiopia'], capital: 'Addis Ababa', currency: 'Ethiopian Birr (ETB)', region: 'Horn of Africa', note: 'Addis Ababa also hosts the headquarters of the African Union.' },
  { country: 'Somalia', aliases: ['somalia'], capital: 'Mogadishu', currency: 'Somali Shilling (SOS)', region: 'Horn of Africa' },
  { country: 'Nigeria', aliases: ['nigeria'], capital: 'Abuja', currency: 'Nigerian Naira (NGN)', region: 'West Africa', note: 'Abuja is the capital (since 1991), while Lagos is the largest city.' },
  { country: 'Ghana', aliases: ['ghana'], capital: 'Accra', currency: 'Ghanaian Cedi (GHS)', region: 'West Africa' },
  { country: 'South Africa', aliases: ['south africa'], capital: 'Pretoria (executive), Cape Town (legislative), and Bloemfontein (judicial)', currency: 'South African Rand (ZAR)', region: 'Southern Africa', note: 'Johannesburg is its largest city and financial center.' },
  { country: 'Egypt', aliases: ['egypt'], capital: 'Cairo', currency: 'Egyptian Pound (EGP)', region: 'North Africa' },
  { country: 'Morocco', aliases: ['morocco'], capital: 'Rabat', currency: 'Moroccan Dirham (MAD)', region: 'North Africa', note: 'Casablanca is Morocco\'s largest city.' },
  { country: 'Algeria', aliases: ['algeria'], capital: 'Algiers', currency: 'Algerian Dinar (DZD)', region: 'North Africa' },
  { country: 'DR Congo', aliases: ['dr congo', 'drc', 'democratic republic of the congo', 'congo'], capital: 'Kinshasa', currency: 'Congolese Franc (CDF)', region: 'Central Africa' },
  { country: 'Zambia', aliases: ['zambia'], capital: 'Lusaka', currency: 'Zambian Kwacha (ZMW)', region: 'Southern Africa' },
  { country: 'Zimbabwe', aliases: ['zimbabwe'], capital: 'Harare', currency: 'Zimbabwe Gold (ZiG)', region: 'Southern Africa' },
  { country: 'Botswana', aliases: ['botswana'], capital: 'Gaborone', currency: 'Botswana Pula (BWP)', region: 'Southern Africa' },
  { country: 'Senegal', aliases: ['senegal'], capital: 'Dakar', currency: 'West African CFA Franc (XOF)', region: 'West Africa' },
  { country: 'United States', aliases: ['usa', 'us', 'united states', 'america'], capital: 'Washington, D.C.', currency: 'US Dollar (USD)', region: 'North America' },
  { country: 'United Kingdom', aliases: ['uk', 'united kingdom', 'britain', 'england', 'great britain'], capital: 'London', currency: 'British Pound Sterling (GBP)', region: 'Europe' },
  { country: 'Canada', aliases: ['canada'], capital: 'Ottawa', currency: 'Canadian Dollar (CAD)', region: 'North America', note: 'Toronto is Canada\'s largest city.' },
  { country: 'Australia', aliases: ['australia'], capital: 'Canberra', currency: 'Australian Dollar (AUD)', region: 'Oceania', note: 'Sydney and Melbourne are its largest cities.' },
  { country: 'France', aliases: ['france'], capital: 'Paris', currency: 'Euro (EUR)', region: 'Europe' },
  { country: 'Germany', aliases: ['germany'], capital: 'Berlin', currency: 'Euro (EUR)', region: 'Europe' },
  { country: 'Italy', aliases: ['italy'], capital: 'Rome', currency: 'Euro (EUR)', region: 'Europe' },
  { country: 'Spain', aliases: ['spain'], capital: 'Madrid', currency: 'Euro (EUR)', region: 'Europe' },
  { country: 'Portugal', aliases: ['portugal'], capital: 'Lisbon', currency: 'Euro (EUR)', region: 'Europe' },
  { country: 'Netherlands', aliases: ['netherlands', 'holland'], capital: 'Amsterdam', currency: 'Euro (EUR)', region: 'Europe' },
  { country: 'Switzerland', aliases: ['switzerland'], capital: 'Bern (de facto)', currency: 'Swiss Franc (CHF)', region: 'Europe', note: 'Zurich and Geneva are its largest international cities.' },
  { country: 'Russia', aliases: ['russia'], capital: 'Moscow', currency: 'Russian Ruble (RUB)', region: 'Europe / Asia' },
  { country: 'Ukraine', aliases: ['ukraine'], capital: 'Kyiv', currency: 'Ukrainian Hryvnia (UAH)', region: 'Europe' },
  { country: 'Turkey', aliases: ['turkey', 'turkiye'], capital: 'Ankara', currency: 'Turkish Lira (TRY)', region: 'Eurasia', note: 'Istanbul is its largest city.' },
  { country: 'China', aliases: ['china'], capital: 'Beijing', currency: 'Chinese Yuan / Renminbi (CNY)', region: 'East Asia', note: 'Shanghai is its largest financial center.' },
  { country: 'Japan', aliases: ['japan'], capital: 'Tokyo', currency: 'Japanese Yen (JPY)', region: 'East Asia' },
  { country: 'South Korea', aliases: ['south korea', 'korea'], capital: 'Seoul', currency: 'South Korean Won (KRW)', region: 'East Asia' },
  { country: 'India', aliases: ['india'], capital: 'New Delhi', currency: 'Indian Rupee (INR)', region: 'South Asia', note: 'Mumbai is India\'s financial capital.' },
  { country: 'Pakistan', aliases: ['pakistan'], capital: 'Islamabad', currency: 'Pakistani Rupee (PKR)', region: 'South Asia' },
  { country: 'Indonesia', aliases: ['indonesia'], capital: 'Jakarta', currency: 'Indonesian Rupiah (IDR)', region: 'Southeast Asia' },
  { country: 'Singapore', aliases: ['singapore'], capital: 'Singapore (city-state)', currency: 'Singapore Dollar (SGD)', region: 'Southeast Asia' },
  { country: 'United Arab Emirates', aliases: ['uae', 'united arab emirates', 'emirates'], capital: 'Abu Dhabi', currency: 'UAE Dirham (AED)', region: 'Middle East', note: 'Dubai is its largest city and commercial hub.' },
  { country: 'Saudi Arabia', aliases: ['saudi arabia'], capital: 'Riyadh', currency: 'Saudi Riyal (SAR)', region: 'Middle East' },
  { country: 'Qatar', aliases: ['qatar'], capital: 'Doha', currency: 'Qatari Riyal (QAR)', region: 'Middle East' },
  { country: 'Israel', aliases: ['israel'], capital: 'Jerusalem (recognized by some nations; Tel Aviv hosts most embassies)', currency: 'Israeli New Shekel (ILS)', region: 'Middle East' },
  { country: 'Brazil', aliases: ['brazil'], capital: 'Brasília', currency: 'Brazilian Real (BRL)', region: 'South America', note: 'São Paulo and Rio de Janeiro are its largest cities.' },
  { country: 'Argentina', aliases: ['argentina'], capital: 'Buenos Aires', currency: 'Argentine Peso (ARS)', region: 'South America' },
  { country: 'Mexico', aliases: ['mexico'], capital: 'Mexico City', currency: 'Mexican Peso (MXN)', region: 'North America' },
];

const WORLD_FACT_PATTERNS: Array<{ test: RegExp; answer: string }> = [
  // Kenya Presidents (Chronological + Ordinal accurate!)
  {
    test: /\b(?:first|1st|founding|initial)\s+president\s+of\s+kenya\b|\bwho\s+was\s+kenya'?s\s+(?:first|1st)\s+president\b/i,
    answer:
      "The first President of Kenya was Mzee Jomo Kenyatta.\n\n• Served as Kenya's first Prime Minister after independence (June 1963 – December 1964) and became the first President when Kenya became a Republic on December 12, 1964, serving until his death on August 22, 1978.\n• Chronological order of Kenya's Presidents: 1st Jomo Kenyatta (1964–1978), 2nd Daniel arap Moi (1978–2002), 3rd Mwai Kibaki (2002–2013), 4th Uhuru Kenyatta (2013–2022), 5th William Ruto (2022–present).",
  },
  {
    test: /\b(?:second|2nd)\s+president\s+of\s+kenya\b|\bkenya'?s\s+(?:second|2nd)\s+president\b/i,
    answer:
      "The second President of Kenya was Daniel Toroitich arap Moi.\n\nHe took office in August 1978 following the death of Jomo Kenyatta and served for 24 years until December 2002.",
  },
  {
    test: /\b(?:third|3rd)\s+president\s+of\s+kenya\b|\bkenya'?s\s+(?:third|3rd)\s+president\b/i,
    answer:
      "The third President of Kenya was Mwai Kibaki.\n\nHe served two terms from December 2002 to April 2013, overseeing the 2010 Constitution and major economic and infrastructure expansion.",
  },
  {
    test: /\b(?:fourth|4th)\s+president\s+of\s+kenya\b|\bkenya'?s\s+(?:fourth|4th)\s+president\b/i,
    answer:
      "The fourth President of Kenya was Uhuru Kenyatta.\n\nHe served two terms from April 2013 to September 2022 (son of Kenya's founding president, Jomo Kenyatta).",
  },
  {
    test: /\b(?:current|present|fifth|5th|now)\s+president\s+of\s+kenya\b|\bwho\s+is\s+(?:the\s+)?president\s+of\s+kenya\b|\bkenya'?s\s+(?:current|fifth|5th)\s+president\b/i,
    answer:
      "The current (fifth) President of Kenya is Dr. William Samoei Ruto, who took office on September 13, 2022.\n\nFor reference, Kenya's past Presidents in order were: 1st Jomo Kenyatta (1964–1978), 2nd Daniel arap Moi (1978–2002), 3rd Mwai Kibaki (2002–2013), and 4th Uhuru Kenyatta (2013–2022).",
  },
  {
    test: /\b(?:deputy|vice)\s+president\s+of\s+kenya\b/i,
    answer:
      "The Deputy President of Kenya is Prof. Kithure Kindiki (sworn in November 2024 following the impeachment of Rigathi Gachagua in October 2024). Jaramogi Oginga Odinga was Kenya's very first Vice President (1964–1966).",
  },
  {
    test: /\b(?:all|list(?:\s+of)?)\s+presidents\s+of\s+kenya\b|\bkenya\s+presidents\b/i,
    answer:
      "All Presidents of Kenya in chronological order:\n1. Jomo Kenyatta (1964–1978)\n2. Daniel arap Moi (1978–2002)\n3. Mwai Kibaki (2002–2013)\n4. Uhuru Kenyatta (2013–2022)\n5. William Ruto (2022–present)",
  },
  {
    test: /\b(?:first|1st)\s+(?:prime minister|pm)\s+of\s+kenya\b/i,
    answer:
      "The first Prime Minister of Kenya was Jomo Kenyatta (1963–1964), before the country became a republic with him as its first President. Raila Odinga later served as Prime Minister from 2008 to 2013.",
  },
  {
    test: /\bkenya\s+independence\b|\bwhen\s+did\s+kenya\s+(?:gain|get)\s+independence\b|\bjamhuri\s+day\b|\bmadaraka\s+day\b/i,
    answer:
      "Kenya gained independence from British colonial rule on December 12, 1963 (celebrated annually as Jamhuri Day), and became a Republic one year later on December 12, 1964. Madaraka Day (June 1) commemorates Kenya attaining internal self-rule in 1963, and Mashujaa Day (October 20) honors national heroes.",
  },
  {
    test: /\bhow\s+many\s+counties\s+(?:are\s+in\s+|does\s+)?kenya\b|\bcounties\s+in\s+kenya\b/i,
    answer:
      "Kenya has 47 counties, established under the 2010 Constitution of Kenya (promulgated on August 27, 2010), each led by an elected Governor.",
  },
  // East Africa & Africa historical/current leaders
  {
    test: /\b(?:first|1st)\s+president\s+of\s+tanzania\b/i,
    answer:
      "The first President of Tanzania was Julius Kambarage Nyerere ('Mwalimu'), who served from 1964 (after the union of Tanganyika and Zanzibar) until 1985.",
  },
  {
    test: /\b(?:current|present)\s+president\s+of\s+tanzania\b|\bwho\s+is\s+(?:the\s+)?president\s+of\s+tanzania\b/i,
    answer:
      "The President of Tanzania is Samia Suluhu Hassan (who took office in March 2021, becoming Tanzania's first female president). Tanzania's first president was Julius Nyerere (1964–1985).",
  },
  {
    test: /\bpresident\s+of\s+uganda\b/i,
    answer:
      "The current President of Uganda is Yoweri Kaguta Museveni (in office since 1986). Uganda's first President after independence was Edward Muteesa II (1963–1966), followed later by Milton Obote and Idi Amin.",
  },
  {
    test: /\bpresident\s+of\s+rwanda\b/i,
    answer:
      "The President of Rwanda is Paul Kagame (in office since 2000). Grégoire Kayibanda was Rwanda's first president (1962–1973).",
  },
  {
    test: /\b(?:first|1st)\s+(?:black\s+|democratic\s+)?president\s+of\s+south\s+africa\b|\bwho\s+was\s+nelson\s+mandela\b/i,
    answer:
      "Nelson Mandela (1918–2013) was an anti-apartheid revolutionary who spent 27 years in prison and became South Africa's first Black and first fully democratically elected President (1994–1999).",
  },
  {
    test: /\b(?:first|1st)\s+president\s+of\s+ghana\b/i,
    answer:
      "The first Prime Minister (1957) and first President (1960–1966) of Ghana was Kwame Nkrumah, a leading figure in African independence and Pan-Africanism.",
  },
  // US & World Presidents / Leaders
  {
    test: /\b(?:first|1st)\s+president\s+of\s+(?:the\s+)?(?:united\s+states|usa|us|america)\b|\bwho\s+was\s+(?:the\s+)?(?:first|1st)\s+us\s+president\b/i,
    answer:
      "The first President of the United States was George Washington, who served two terms from 1789 to 1797.",
  },
  {
    test: /\b(?:current|present|47th)\s+president\s+of\s+(?:the\s+)?(?:united\s+states|usa|us|america)\b|\bwho\s+is\s+(?:the\s+)?(?:president\s+of\s+(?:the\s+)?(?:united\s+states|usa)|us\s+president)\b/i,
    answer:
      "The current (47th) President of the United States is Donald Trump (inaugurated January 20, 2025, having also served as the 45th President from 2017–2021). The 1st US President was George Washington (1789–1797).",
  },
  {
    test: /\b(?:16th|sixteenth)\s+president\s+of\s+(?:the\s+)?(?:united\s+states|usa|us)\b|\bwho\s+was\s+abraham\s+lincoln\b/i,
    answer:
      "Abraham Lincoln was the 16th President of the United States (1861–1865). He preserved the Union during the American Civil War and issued the Emancipation Proclamation (1863), ending chattel slavery in the US.",
  },
  {
    test: /\bwho\s+is\s+(?:the\s+)?(?:prime\s+minister|pm)\s+of\s+(?:the\s+)?(?:uk|united\s+kingdom|britain)\b/i,
    answer:
      "The Prime Minister of the United Kingdom is Keir Starmer (Leader of the Labour Party, who took office in July 2024).",
  },
  // Major World History & Science Milestones
  {
    test: /\b(?:when\s+was|dates?\s+of|what\s+happened\s+in)?\s*(?:world\s+war\s+(?:1|i|one)|ww1|wwi)\b/i,
    answer:
      "World War I (1914–1918) began on July 28, 1914 after the assassination of Archduke Franz Ferdinand and ended on November 11, 1918 with the Allied victory over the Central Powers, reshaping global borders and empires.",
  },
  {
    test: /\b(?:when\s+was|dates?\s+of|what\s+happened\s+in)?\s*(?:world\s+war\s+(?:2|ii|two)|ww2|wwii)\b/i,
    answer:
      "World War II (1939–1945) was the deadliest conflict in human history, fought between the Allies (UK, USSR, US, China, and partners) and the Axis powers (Germany, Japan, Italy). It ended in 1945 and led to the founding of the United Nations.",
  },
  {
    test: /\bfirst\s+(?:man|person|human|astronaut)\s+on\s+(?:the\s+)?moon\b|\bapollo\s+11\b|\bmoon\s+landing\b/i,
    answer:
      "Neil Armstrong was the first human to walk on the Moon on July 20, 1969 during NASA's Apollo 11 mission, joined minutes later by Buzz Aldrin while Michael Collins piloted the command module in lunar orbit.",
  },
  {
    test: /\bwho\s+invented\s+(?:the\s+)?(?:world\s+wide\s+web|internet|www|web)\b/i,
    answer:
      "Sir Tim Berners-Lee invented the World Wide Web in 1989 at CERN (creating HTML, HTTP, and URLs). Earlier foundational ARPANET/TCP-IP internet protocols were developed in the late 1960s–1970s by teams led by Vint Cerf and Bob Kahn.",
  },
  {
    test: /\bhow\s+many\s+planets\b|\bplanets\s+in\s+(?:our\s+|the\s+)?solar\s+system\b/i,
    answer:
      "There are 8 official planets in our Solar System, in order from the Sun: Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, and Neptune. (Pluto was reclassified as a dwarf planet in 2006.)",
  },
  {
    test: /\bhow\s+many\s+(?:continents|oceans)\b/i,
    answer:
      "Earth has 7 continents (Africa, Antarctica, Asia, Australia/Oceania, Europe, North America, and South America) and 5 named oceans (Pacific, Atlantic, Indian, Southern, and Arctic).",
  },
  {
    test: /\bwho\s+won\s+(?:the\s+)?(?:last|2022|recent)?\s*(?:fifa\s+)?world\s+cup\b/i,
    answer:
      "Argentina won the 2022 FIFA World Cup in Qatar (beating France on penalties after a 3–3 final, led by Lionel Messi). Brazil holds the all-time record with 5 World Cup titles.",
  },
];

function matchWorldKnowledgeFact(rawText: string): string | null {
  const text = rawText.trim();
  const lower = text.toLowerCase();
  if (!text || lower.includes('nanogram')) return null;

  for (const item of WORLD_FACT_PATTERNS) {
    if (item.test.test(text)) {
      return item.answer;
    }
  }

  // Capital city & Currency lookup: "What is the capital of Kenya?", "Kenya capital", "Currency of Tanzania"
  const isCapitalAsk = /\bcapital(?:\s+city)?\b/i.test(lower);
  const isCurrencyAsk = /\bcurrency\b/i.test(lower);
  if (isCapitalAsk || isCurrencyAsk) {
    const matchedCountry = WORLD_CAPITALS.find((entry) =>
      entry.aliases.some((alias) => new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower))
    );
    if (matchedCountry) {
      if (isCurrencyAsk && !isCapitalAsk) {
        return `The official currency of ${matchedCountry.country} is the ${matchedCountry.currency}.`;
      }
      return `The capital city of ${matchedCountry.country} is ${matchedCountry.capital} (${matchedCountry.region}).\nCurrency: ${matchedCountry.currency}.${matchedCountry.note ? `\n${matchedCountry.note}` : ''}`;
    }
  }

  return null;
}

const TIMEZONE_CITIES: Array<{ keys: string[]; label: string; tz: string }> = [
  { keys: ['nairobi', 'kenya', 'eat', 'mombasa', 'kisumu', 'eldoret', 'nakuru'], label: 'Nairobi, Kenya', tz: 'Africa/Nairobi' },
  { keys: ['kampala', 'uganda'], label: 'Kampala, Uganda', tz: 'Africa/Kampala' },
  { keys: ['dar es salaam', 'tanzania', 'dodoma'], label: 'Dar es Salaam, Tanzania', tz: 'Africa/Dar_es_Salaam' },
  { keys: ['kigali', 'rwanda'], label: 'Kigali, Rwanda', tz: 'Africa/Kigali' },
  { keys: ['addis', 'ethiopia'], label: 'Addis Ababa, Ethiopia', tz: 'Africa/Addis_Ababa' },
  { keys: ['johannesburg', 'cape town', 'south africa'], label: 'Johannesburg, South Africa', tz: 'Africa/Johannesburg' },
  { keys: ['lagos', 'nigeria', 'abuja'], label: 'Lagos, Nigeria', tz: 'Africa/Lagos' },
  { keys: ['accra', 'ghana'], label: 'Accra, Ghana', tz: 'Africa/Accra' },
  { keys: ['cairo', 'egypt'], label: 'Cairo, Egypt', tz: 'Africa/Cairo' },
  { keys: ['london', 'uk', 'england', 'britain'], label: 'London, UK', tz: 'Europe/London' },
  { keys: ['paris', 'france', 'berlin', 'germany'], label: 'Paris, France', tz: 'Europe/Paris' },
  { keys: ['dubai', 'uae'], label: 'Dubai, UAE', tz: 'Asia/Dubai' },
  { keys: ['mumbai', 'delhi', 'india'], label: 'New Delhi, India', tz: 'Asia/Kolkata' },
  { keys: ['singapore'], label: 'Singapore', tz: 'Asia/Singapore' },
  { keys: ['tokyo', 'japan'], label: 'Tokyo, Japan', tz: 'Asia/Tokyo' },
  { keys: ['new york', 'nyc', 'est', 'usa'], label: 'New York, USA', tz: 'America/New_York' },
  { keys: ['los angeles', 'la', 'pst', 'california'], label: 'Los Angeles, USA', tz: 'America/Los_Angeles' },
  { keys: ['toronto', 'canada'], label: 'Toronto, Canada', tz: 'America/Toronto' },
  { keys: ['sydney', 'australia'], label: 'Sydney, Australia', tz: 'Australia/Sydney' },
];

const CODING_KNOWLEDGE: Array<{ keys: string[]; title: string; answer: string }> = [
  {
    keys: ['react', 'jsx', 'component', 'hook', 'useeffect', 'usestate'],
    title: 'React 19',
    answer: 'React builds declarative UIs via reusable components and virtual DOM diffing. Keep state minimal (derive computed values during render), memoize expensive work cleanly, and always clean up timers, EventSources, and WebSockets in useEffect.',
  },
  {
    keys: ['typescript', 'ts', 'types', 'interface'],
    title: 'TypeScript',
    answer: 'TypeScript adds static type safety over JavaScript, catching null bugs, API payload mismatches, and bad prop shapes at compile time (`tsc --noEmit`). Prefer strict interfaces, discriminated unions, and `unknown` over `any`.',
  },
  {
    keys: ['python', 'django', 'fastapi', 'flask', 'pandas'],
    title: 'Python Development',
    answer: 'Python is a readable, high-level language widely used for AI/ML (PyTorch, scikit-learn), data science (Pandas/NumPy), automation, and APIs (FastAPI, Django). Use virtual environments (venv), type hints, and list/dict comprehensions for clean, maintainable code.',
  },
  {
    keys: ['javascript', 'js', 'async', 'await', 'promise', 'closure', 'event loop'],
    title: 'JavaScript & Async Execution',
    answer: 'JavaScript runs single-threaded on an event loop: synchronous call stack runs first, then microtasks (Promises / async-await), then macrotasks (setTimeout / I/O). Always handle rejections with try/catch and avoid blocking the main thread.',
  },
  {
    keys: ['node', 'nodejs', 'express', 'backend', 'api', 'rest', 'http'],
    title: 'Node.js & Express APIs',
    answer: 'Node runs event-driven, non-blocking JS/TS on V8; Express handles middleware pipelines, Zod input validation, cookie/session auth, Multer file uploads, and Server-Sent Events (SSE) with accurate HTTP status codes (200/201/400/401/403/404/429).',
  },
  {
    keys: ['sql', 'sqlite', 'postgres', 'postgresql', 'database', 'drizzle', 'query', 'index'],
    title: 'Databases (SQLite & PostgreSQL)',
    answer: 'Nanogram uses SQLite (`better-sqlite3`) for sub-millisecond reads paired with Google Cloud SQL (PostgreSQL + Drizzle ORM) for durable cloud sync. Best practices: index foreign/filter columns, parameterize every query to block SQL injection, and wrap multi-step writes in transactions.',
  },
  {
    keys: ['algorithm', 'big o', 'data structure', 'hash map', 'binary search', 'dsa', 'sorting'],
    title: 'Data Structures & Algorithms',
    answer: 'Core Big-O complexities: Hash Map lookup O(1), Binary Search O(log n) on sorted arrays, Merge/QuickSort O(n log n), BFS/DFS graph traversal O(V + E). Match the structure to access patterns — hash maps for instant lookup, heaps for priority queues, and trees/graphs for hierarchies.',
  },
  {
    keys: ['docker', 'cloud run', 'hosting', 'deploy', 'kubernetes', 'server'],
    title: 'Cloud Run & Containers',
    answer: 'Google Cloud Run packages the Node/Express + Vite app into a stateless Linux container listening on PORT 3000, scaling instances up automatically with traffic and down to zero when idle — while durable data lives in Cloud SQL, Firestore, and cloud object storage.',
  },
  {
    keys: ['websocket', 'sse', 'realtime', 'real-time', 'webrtc'],
    title: 'Real-Time: SSE & WebRTC',
    answer: 'Nanogram pushes live DMs, typing dots, read receipts, and call rings over Server-Sent Events (SSE / EventSource) — simpler and proxy-friendly over HTTP — while peer-to-peer Audio/Video calls exchange signaling offers/ICE candidates and stream encrypted media directly via WebRTC.',
  },
  {
    keys: ['security', 'auth', 'password', 'bcrypt', 'cors', 'xss', 'csrf'],
    title: 'Application Security',
    answer: 'Secure apps hash passwords with bcrypt (salted adaptive hashing), store session tokens in HTTP-only cookies, validate payloads with Zod, sanitize URLs/HTML to stop XSS, use parameterized SQL, and keep API keys (Gemini, GIPHY, VAPID) strictly on the server.',
  },
  {
    keys: ['git', 'github', 'commit', 'branch'],
    title: 'Git Workflow',
    answer: 'Commit small logical units with clear messages, pull/rebase before pushing shared branches, and inspect `git diff` before staging so stray debug logs never slip into commits.',
  },
  {
    keys: ['debug', 'bug', 'error', 'fix'],
    title: 'Debugging Checklist',
    answer: '1. Reproduce reliably with exact steps.\n2. Inspect DevTools Console + Network status/payload.\n3. Check server logs and validate inputs right at the API boundary.',
  },
];

const GENERAL_ENCYCLOPEDIA: Array<{ keys: string[]; title: string; answer: string }> = [
  {
    keys: ['system design', 'scalability', 'load balancer', 'cdn', 'cache', 'sharding'],
    title: 'System Design Essentials',
    answer: 'Scaling from 1K to 1M+ users follows a clear path: 1) Index DB queries & paginate feeds, 2) Move media blobs out of app memory to object storage/CDNs, 3) Cache hot reads (Redis/in-memory), 4) Run stateless containers behind load balancers (like Cloud Run) with managed PostgreSQL read replicas.',
  },
  {
    keys: ['interview', 'star method', 'tell me about yourself', 'behavioral', 'pitch'],
    title: 'Interview Coaching',
    answer: 'Structure behavioral answers with STAR (Situation, Task, Action, Result) and focus 60% on YOUR specific Actions + measurable Results. When pitching Nanogram: open with what it solves, name the stack (React 19, TypeScript, Express, Cloud Run, PostgreSQL/SQLite/Firebase), highlight 2 hard engineering wins (hybrid DB sync + Web Audio WAV/WebRTC calls), and state realistic scale.',
  },
  {
    keys: ['ai', 'llm', 'machine learning', 'neural', 'gemini', 'prompt', 'rag', 'embedding'],
    title: 'AI & Modern LLMs',
    answer: 'Large Language Models predict next tokens using Transformer attention layers. Production apps combine system instructions, Retrieval-Augmented Generation (RAG — injecting live DB/memory context like Nano AI does), tool calling (like Google Search grounding), and strict server-side API key management.',
  },
  {
    keys: ['space', 'planet', 'solar system', 'sun', 'moon', 'mars', 'black hole', 'galaxy', 'universe'],
    title: 'Space & Astronomy',
    answer: 'Our Solar System has 8 planets orbiting the Sun (~4.6 billion years old), inside the Milky Way galaxy (~100–400 billion stars). Light travels at ~299,792 km/s — taking 8m20s from Sun to Earth. Black holes warp spacetime so intensely that inside the event horizon, not even light escapes.',
  },
  {
    keys: ['biology', 'dna', 'cell', 'photosynthesis', 'evolution', 'human brain'],
    title: 'Biology & Life Science',
    answer: 'Living organisms are built from cells carrying DNA (A-T, C-G base pairs encoding proteins). Plants convert sunlight, CO2, and water into glucose + oxygen via photosynthesis. The human brain holds ~86 billion neurons communicating via electrical and chemical synapses.',
  },
  {
    keys: ['chemistry', 'periodic table', 'molecule', 'ph scale', 'covalent', 'ionic'],
    title: 'Chemistry Basics',
    answer: 'All matter is made of elements organized by atomic number in the Periodic Table (Hydrogen #1, Carbon #6, Oxygen #8, Gold #79). Ionic bonds transfer electrons (e.g. NaCl), covalent bonds share electrons (e.g. H2O), and pH measures acidity (<7) to alkalinity (>7).',
  },
  {
    keys: ['physics', 'gravity', 'energy', 'electricity', 'quantum', 'relativity', 'atom'],
    title: 'Physics Fundamentals',
    answer: 'Classical mechanics (Newton’s laws) governs everyday motion, electromagnetism powers circuits and light, thermodynamics tracks energy & entropy (energy is conserved, never created or destroyed), and Einstein’s relativity links space, time, and mass (E = mc²).',
  },
  {
    keys: ['economics', 'inflation', 'gdp', 'supply and demand', 'central bank', 'interest rate'],
    title: 'Economics Overview',
    answer: 'GDP measures total economic output; inflation measures rising price levels as purchasing power falls. Central banks raise interest rates to cool inflation and cut rates to stimulate borrowing, while prices balance around supply and demand.',
  },
  {
    keys: ['m-pesa', 'mpesa', 'fintech', 'mobile money', 'silicon savannah'],
    title: 'M-Pesa & East Africa Fintech',
    answer: 'Kenya ("Silicon Savannah") pioneered global mobile money when Safaricom and Vodafone launched M-Pesa in 2007, enabling instant Paybill, Till, and peer-to-peer transfers across East Africa.',
  },
  {
    keys: ['finance', 'investing', 'compound interest', 'budget', 'saving', 'business', 'startup', 'saas'],
    title: 'Finance & Creator Business',
    answer: 'Three pillars: 1) Keep burn low and track unit economics (CAC vs LTV), 2) Compound interest grows exponentially over time (A = P(1 + r/n)^(nt)), 3) In creator platforms like Nanogram, recurring engagement + clear value beats one-off viral spikes.',
  },
  {
    keys: ['sleep', 'nutrition', 'workout', 'fitness', 'mental health', 'hydration', 'health'],
    title: 'Health & High Performance',
    answer: 'High output depends on fundamentals: 7–9 hours of consistent sleep for memory consolidation, daily hydration, 150+ minutes/week of mixed cardio + strength resistance training, and screen breaks to protect focus.',
  },
  {
    keys: ['feynman', 'memorize', 'exam', 'learn fast', 'study'],
    title: 'Fast Learning (Feynman Technique)',
    answer: 'To master any topic fast: 1) Study the core concept, 2) Explain it out loud in simple plain English as if teaching a 12-year-old, 3) Spot where you get stuck, revisit the source, and simplify again.',
  },
];

const CREATOR_TIPS_BANK = [
  "Hook viewers in the first 1.5 seconds of an Insight — start directly with motion, a bold question, or the end result before explaining.",
  "Lighting beats camera megapixels: face a soft window or bounce light gently rather than standing with bright light behind you.",
  "Use Nanogram's Photo Post Studio to attach a trimmed 15–30s song clip and neatly move @tags away from faces so your shot stays crisp.",
  "Ask a genuine either/or question in an Echo poll or Caption — people reply 3x faster when choosing between two clear takes.",
  "Drop a 24-hour Status Note with your current song or city vibe right before posting to warm up your circle.",
];

const PRODUCTIVITY_TIPS_BANK = [
  "Try a 25/5 Pomodoro sprint: 25 minutes on a single task with notifications muted, then 5 minutes to stretch and hydrate.",
  "Write tomorrow's top 3 priorities before closing your day so you wake up with momentum instead of decision fatigue.",
  "The 2-minute rule: if an annoying small task takes under 2 minutes, clear it immediately so it stops cluttering your mind.",
  "Active recall beats passive rereading — close your notes and explain the concept out loud in 3 simple sentences.",
];

const SONG_VIBES_BANK = [
  "Try something smooth Afro-fusion or R&B for a chill scroll vibe — Burna Boy, Tems, Savara, or Rema always hit.",
  "For high-energy posting: upbeat Amapiano, Gengetone bounce, or crisp hip-hop gives instant main-character energy.",
  "Late-night mood? Lo-fi beats, acoustic soul, Nyashinski acoustic vibes, or Frank Ocean tracks pair great with a 24h Status Note.",
  "Classic throwback pop or old-school hip-hop always wakes up a Chronicle crowd!",
];

const MOVIE_VIBES_BANK = [
  "Want a thrill? Go with Inception or Interstellar — always hits on a rewatch.",
  "Need a feel-good laugh? Spider-Man: Into the Spider-Verse or Rush Hour never misses.",
  "In the mood for something sharp? The Social Network fits a creator vibe perfectly.",
  "For chill weekend comfort: Black Panther or Soul gives great energy and soundtrack.",
];

function lookupPublicMemberSummary(rawTarget: string): string | null {
  const handle = rawTarget.replace(/^@/, '').trim().toLowerCase();
  if (!handle || handle.length < 2 || handle.length > 32) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, username, display_name, bio, is_verified, has_badge, is_private, role
       FROM users
       WHERE (LOWER(username) = ? OR LOWER(display_name) LIKE ?) AND is_banned = 0
       ORDER BY CASE WHEN LOWER(username) = ? THEN 0 ELSE 1 END
       LIMIT 1`
    )
    .get(handle, `%${handle}%`, handle) as
    | {
        id: number;
        username: string;
        display_name: string;
        bio: string;
        is_verified: number;
        has_badge: number;
        is_private: number;
        role: string;
      }
    | undefined;
  if (!row) return null;
  const postsCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM posts WHERE user_id = ?').get(row.id) as { cnt: number }
  ).cnt;
  const followersCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM nantags WHERE following_id = ?').get(row.id) as { cnt: number }
  ).cnt;
  const echoesCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM echoes WHERE user_id = ?').get(row.id) as { cnt: number }
  ).cnt;
  const badges: string[] = [];
  if (row.role === 'admin') badges.push('Owner & Admin');
  else if (row.has_badge === 1) badges.push('Verified');
  if (row.is_private === 1) badges.push('Private account');
  return [
    `${row.display_name} (@${row.username})${badges.length ? ` · ${badges.join(' · ')}` : ''}`,
    row.bio ? `Bio: ${row.bio}` : 'Bio: (not set yet)',
    `Stats: ${postsCount} posts · ${followersCount} nantaggers · ${echoesCount} echoes`,
  ].join('\n');
}

function searchPostsByTagOrTerm(rawQuery: string): string | null {
  const term = rawQuery.replace(/^#/, '').trim().toLowerCase();
  if (!term || term.length < 2) return null;
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT p.id, p.caption, u.username
       FROM posts p
       JOIN users u ON u.id = p.user_id
       WHERE u.is_banned = 0 AND LOWER(p.caption) LIKE ?
       ORDER BY p.created_at DESC
       LIMIT 3`
    )
    .all(`%${term}%`) as Array<{ id: number; caption: string; username: string }>;
  if (rows.length === 0) return null;
  const lines = rows.map(
    (r) => `- @${r.username}: "${(r.caption || '(media post)').slice(0, 80)}${(r.caption || '').length > 80 ? '…' : ''}"`
  );
  return `Here's what I found for "${rawQuery.trim()}" on Nanogram:\n${lines.join('\n')}`;
}

function generateSelfAwareLocalReply(params: {
  viewerId: number;
  userText: string;
  lastBotText?: string;
  mediaKind?: 'image' | 'video' | 'audio' | null;
  hasSharedPost?: boolean;
  learned: NanoAiMemoryRow[];
  forgotCount: number;
  skipStaticEncyclopedia?: boolean;
}): { text: string; isGenericCatchAll: boolean } {
  const reply = (value: string, isGenericCatchAll = false) => ({
    text: value,
    isGenericCatchAll,
  });

  const viewer = getViewerContext(params.viewerId);
  const owner = getOwnerContext();
  const stats = getLiveStats();
  const { userMemories, globalKnowledge } = listMemoriesForUser(params.viewerId);
  const text = params.userText.trim();
  const lower = text.toLowerCase();
  const prevBot = (params.lastBotText || '').toLowerCase();

  const preferredName =
    userMemories.find((m) => m.key === 'preferred_name')?.value || viewer.displayName.split(' ')[0];

  const learnedSuffix =
    params.learned.length > 0
      ? `\n\nSaved to my memory: ${params.learned.map((m) => m.value).join(' · ')}.`
      : '';

  const savedFactsCount = userMemories.filter((m) => m.category !== 'topic').length;

  // Media-only message handling
  if (!text) {
    if (params.mediaKind === 'audio') {
      return reply(`Got your voice note, ${preferredName}! Voice playback is saved right here in our chat. Type a quick caption if you want me to remember or help with something from it.`);
    }
    if (params.mediaKind === 'image' || params.mediaKind === 'video') {
      return reply(`Nice ${params.mediaKind}, ${preferredName}! Tell me the vibe or topic and I'll write a sharp Nanogram caption, hashtags, or Chronicle idea for it.`);
    }
    if (params.hasSharedPost) {
      return reply(`Thanks for sharing that post with me! Want a comment idea, remix caption, or fresh hashtags for it?`);
    }
  }

  // Answer reveal for a previously asked Riddle or Trivia question
  if (
    /\b(answer|tell me|what is it|give up|i give up|idk|i don'?t know|reveal|solution)\b/i.test(lower) &&
    lower.length < 48
  ) {
    const matchedRiddle = RIDDLES_BANK.find((r) => prevBot.includes(r.q.slice(0, 26).toLowerCase()));
    if (matchedRiddle) {
      return reply(`Answer: ${matchedRiddle.a}\n\nSay "another riddle" if you want the next one!`);
    }
    const matchedTrivia = TRIVIA_BANK.find((t) => prevBot.includes(t.q.slice(0, 26).toLowerCase()));
    if (matchedTrivia) {
      return reply(`Answer: ${matchedTrivia.a}\n\nSay "another trivia" if you want another question!`);
    }
  }

  // Short follow-ups aware of the previous Nano AI turn
  if (/^(another|another one|one more|more|again|next one|hit me again)\b[!.?]*$/i.test(lower)) {
    if (prevBot.includes('riddle') || RIDDLES_BANK.some((r) => prevBot.includes(r.q.slice(0, 22).toLowerCase()))) {
      const nextRiddle = pickVaried(RIDDLES_BANK, text + prevBot);
      return reply(`Riddle me this: ${nextRiddle.q}\n\nReply "answer" when you're ready!`);
    }
    if (prevBot.includes('trivia') || TRIVIA_BANK.some((t) => prevBot.includes(t.q.slice(0, 22).toLowerCase()))) {
      const nextTrivia = pickVaried(TRIVIA_BANK, text + prevBot);
      return reply(`${nextTrivia.q}\n\nReply "answer" to check!`);
    }
    if (prevBot.includes('joke') || JOKES_BANK.some((j) => prevBot.includes(j.slice(0, 20).toLowerCase()))) {
      return reply(`${pickVaried(JOKES_BANK, text + prevBot)}\n\nWant one more?`);
    }
    if (prevBot.includes('fun fact') || FUN_FACTS_BANK.some((f) => prevBot.includes(f.slice(0, 20).toLowerCase()))) {
      return reply(`Fun fact: ${pickVaried(FUN_FACTS_BANK, text + prevBot)}`);
    }
    if (QUOTES_BANK.some((q) => prevBot.includes(q.slice(0, 20).toLowerCase())) || prevBot.includes('keep going')) {
      return reply(pickVaried(QUOTES_BANK, text + prevBot));
    }
    if (prevBot.includes('creator tip') || CREATOR_TIPS_BANK.some((c) => prevBot.includes(c.slice(0, 20).toLowerCase()))) {
      return reply(`Creator tip: ${pickVaried(CREATOR_TIPS_BANK, text + prevBot)}`);
    }
    if (prevBot.includes('caption')) {
      return reply(`Here's another caption vibe:\n\n${buildLocalCaption('', pickVaried(['fun', 'aesthetic', 'bold', 'chill'], text), 'post')}`);
    }
    if (prevBot.includes('note idea')) {
      return reply(`Another 24h Note idea: "${buildLocalNoteIdea()}"`);
    }
  }

  // Forget confirmation
  if (lower.startsWith('forget ') || lower.startsWith('please forget ')) {
    if (params.forgotCount > 0) {
      return reply(`Done — I cleared ${params.forgotCount} ${params.forgotCount === 1 ? 'memory' : 'memories'} from my notebook. You can always teach me fresh things anytime!`);
    }
    return reply(`I didn't find any matching memory to forget. Tap the Brain icon at the top of this chat to view or remove anything I've saved.`);
  }

  // Explicit remember / teach confirmation
  if (
    params.learned.length > 0 &&
    /^(?:please\s+)?(?:remember|don'?t forget|note that|learn|teach|keep in mind|save this|global note)/i.test(text)
  ) {
    const isGlobal = params.learned.some((m) => m.scope === 'global');
    return reply(
      isGlobal
        ? `Locked into Nanogram's global memory, boss! From now on I'll know: "${params.learned[0].value}".`
        : `Got it, ${preferredName}! I'll remember: "${params.learned[0].value}". Ask me "What do you remember about me?" anytime to check!`
    );
  }

  // Math utility
  const mathRes = tryEvaluateMath(text);
  if (mathRes) {
    return reply(`Quick math: ${mathRes}${learnedSuffix}`);
  }

  // Curated Authoritative World, Historical, Capitals & Leaders Facts (runs BEFORE generic Nanogram regexes!)
  const worldFact = matchWorldKnowledgeFact(text);
  if (worldFact) {
    return reply(`${worldFact}${learnedSuffix}`);
  }

  // Everyday conversational check-ins (e.g., "How have you been?", "How are you?", "What's up?")
  if (
    /\b(how have you been|how'?ve you been|how are you|how r u|how'?s it going|how is it going|how'?s your day|how is your day|how you doing|how do you feel|you good|everything good|what'?s up|whats up|what are you doing|what are you up to|wyd|long time no see)\b/i.test(
      lower
    )
  ) {
    const liveNote = `${stats.users} members, ${stats.posts} posts, and ${stats.echoes} Echoes`;
    const replies = viewer.isOwner
      ? [
          `I've been doing great, boss! Keeping watch over Nanogram (${liveNote}) and getting sharper with every chat we have. How has your day been going, ${preferredName}?`,
          `Running smooth and feeling good, ${preferredName}! Everything inside Nanogram is synced and live right now. What are we building or posting today?`,
          `Better now that you checked in! ${savedFactsCount > 0 ? `Still holding onto the ${savedFactsCount} things you've taught me too.` : `Ready to learn whatever you want to teach me today.`} How are you doing?`,
        ]
      : [
          `I've been doing great, ${preferredName}! Hanging out inside Nanogram (${liveNote}) and learning from every conversation. How have you been?`,
          `All good on my end — awake, synced, and ready to chat! What's going on in your day?`,
          `Pretty awesome, thanks for asking! Been keeping an eye on what's happening across Nanogram. Anything fun on your mind today?`,
        ];
    return reply(`${pickVaried(replies, text)}${learnedSuffix}`);
  }

  // Mood / emotional check-ins
  if (/\b(i'?m bored|im bored|so bored|bored)\b/i.test(lower)) {
    return reply(`Let's fix that, ${preferredName}! I can drop a quick joke, give you a fun fact, help you spark a fun Echo poll, or brainstorm a creative Chronicle idea. Which vibe do you want?`);
  }
  if (/\b(i'?m tired|im tired|exhausted|sleepy|burnt out|drained)\b/i.test(lower)) {
    return reply(`Sounds like you've earned a real breather, ${preferredName}. Drink some water, drop your phone on chill mode for a bit, and don't stress the small stuff tonight. I'll be right here when you're back.`);
  }
  if (/\b(i'?m stressed|stressed|anxious|overwhelmed|sad|down|bad day)\b/i.test(lower)) {
    return reply(`Sorry it's been a heavy one, ${preferredName}. Take things one small step at a time — you don't have to solve everything today. Want a distraction like a joke, a calm quote, or just to vent?`);
  }
  if (/\b(i'?m happy|feeling great|good day|best day|excited|hyped)\b/i.test(lower)) {
    return reply(`Love that energy, ${preferredName}! Hold onto that win — maybe drop a quick 24h Status Note or Echo to share the good vibe?`);
  }

  // Good night / goodbye
  if (/\b(good\s?night|gn|going to sleep|heading to bed|bye|goodbye|see you|ttyl)\b/i.test(lower)) {
    return reply(
      pickVaried(
        [
          `Good night, ${preferredName}! Rest up and catch you next time on Nanogram.`,
          `See you soon, ${preferredName}! I'll keep everything saved and ready for when you're back.`,
          `Take care, ${preferredName}! Text me anytime you need ideas or just want to chat.`,
        ],
        text
      )
    );
  }

  // Questions about Nano AI being real / awake / feelings / smart
  if (/\b(are you real|are you human|are you alive|do you have feelings|are you awake|do you sleep|are you smart|who talks to you)\b/i.test(lower)) {
    return reply(`I'm a real AI living right inside Nanogram — no sleep, always online, and always learning from our chats. I don't have human feelings, ${preferredName}, but I definitely care about being genuinely helpful (and keeping good conversation).`);
  }

  // Riddles & Trivia
  if (/\b(riddle|another riddle|brain teaser)\b/i.test(lower)) {
    const picked = pickVaried(RIDDLES_BANK, text);
    return reply(`Riddle me this: ${picked.q}\n\nReply "answer" whenever you want the solution!`);
  }
  if (/\b(trivia|quiz me|quiz|another trivia)\b/i.test(lower)) {
    const picked = pickVaried(TRIVIA_BANK, text);
    return reply(`${picked.q}\n\nTake a guess or reply "answer" to see!`);
  }

  // Swahili / English two-way translator
  const translateSwMatch = text.match(/^(?:translate|how do you say|what is|say)\s+["']?(.+?)["']?\s+(?:to|in)\s+(?:kiswahili|swahili|sheng)\??$/i);
  if (translateSwMatch) {
    const phrase = translateSwMatch[1].trim().toLowerCase().replace(/[?!.]+$/, '');
    const entry = SWAHILI_PHRASEBOOK.find((item) =>
      item.en.some((e) => phrase === e || phrase.includes(e))
    );
    if (entry) {
      return reply(`"${translateSwMatch[1].trim()}" in Swahili is: ${entry.sw}${entry.note ? `\n${entry.note}` : ''}`);
    }
    return reply(`I have 35+ everyday phrases in my instant phrasebook (hello, how are you, thank you, please, good morning, how much, help, today, tomorrow, congratulations, sorry, let's go). Try any of those or connect a Gemini key for full paragraph translation!`);
  }
  const translateEnMatch = text.match(/^(?:translate|what does|meaning of)\s+["']?(.+?)["']?\s+(?:to|in)\s+english\??$/i);
  if (translateEnMatch) {
    const swPhrase = translateEnMatch[1].trim().toLowerCase().replace(/[?!.]+$/, '');
    const entry = SWAHILI_PHRASEBOOK.find((item) =>
      item.sw.toLowerCase().includes(swPhrase)
    );
    if (entry) {
      return reply(`"${translateEnMatch[1].trim()}" means "${entry.en[0]}" in English!`);
    }
  }

  // Swahili / Sheng casual replies
  if (/\b(habari|vipi|uko aje|niko fiti|niko poa|poa sana|freshi|form ni gani|rada|hakuna matata|usijali)\b/i.test(lower)) {
    return reply(
      pickVaried(
        [
          `Niko poa sana, ${preferredName}! Nanogram iko live na kila kitu kiko sawa. Unadai nini leo — habari mpya, historia, riddle, coding tip, au stats?`,
          `Fiti kabisa, ${preferredName}! Niko radar hapa ndani ya Nanogram. Tuendelee na vibe gani leo?`,
          `Sawa kabisa! Karibu sana ${preferredName} — niulize chochote kuhusu dunia, historia, habari za sasa, Nanogram, au trivia!`,
        ],
        text
      )
    );
  }

  // Live World Timezones
  if (/\b(time in|current time in|what time is it in)\b/i.test(lower)) {
    const matchedCity = TIMEZONE_CITIES.find((c) => c.keys.some((k) => lower.includes(k)));
    if (matchedCity) {
      const now = new Date();
      const formattedTime = now.toLocaleTimeString('en-US', {
        timeZone: matchedCity.tz,
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      });
      return reply(`Current time in ${matchedCity.label}: ${formattedTime}.`);
    }
    return reply(`I know live local time for Nairobi, Kampala, Dar es Salaam, Kigali, Addis Ababa, Johannesburg, Lagos, Accra, Cairo, London, Paris, Dubai, New Delhi, Singapore, Tokyo, New York, Los Angeles, Toronto, and Sydney — try asking "Time in Nairobi"!`);
  }

  // Nanogram Technical Overview, Stack, Hosting & Capacity (for interviews & curious users)
  if (
    /\b(nanogram.*(?:stack|architect|host|server|language|database|capacity|hold|scale|overview|interview|built|made)|(?:tech stack|coding language|where.*hosted|how many users.*hold|how many posts.*hold|explain nanogram|architecture))\b/i.test(
      lower
    )
  ) {
    return reply(
      [
        `Nanogram Full Engineering Overview:`,
        `- Language & Stack: TypeScript end-to-end (~76,800+ lines) with React 19, Vite 8 & Tailwind CSS v4 on the frontend, and Node.js + Express on the backend.`,
        `- Hosting: Running in a containerized server on Google Cloud Run (europe-west2) at nanogram-2-473763682969.europe-west2.run.app.`,
        `- Databases & Storage: Hybrid persistence — ultra-fast SQLite (better-sqlite3) synced automatically to Google Cloud SQL for PostgreSQL (pg + Drizzle ORM), Firebase Auth/Firestore, plus optional MEGA encrypted cloud storage.`,
        `- Real-Time & Media: Server-Sent Events (SSE) for instant chats/typing/seen receipts/calls, WebRTC for audio/video calls, Web Push (VAPID) notifications, 16kHz PCM WAV voice notes, and GIPHY integration.`,
        `- Capacity: With Cloud SQL for PostgreSQL + Cloud Run auto-scaling, Nanogram can comfortably hold tens of thousands of active users and hundreds of thousands to millions of posts, insights, chronicles, and messages (currently ${stats.users} members, ${stats.posts + stats.insights} posts/insights, ${stats.messages} messages).`,
        `- Core Product Highlights: Home Feed, Insights, 24h Chronicles + Highlights, Echoes, DMs (up to 30 media attachments, custom photo themes, WAV voice notes), Creator Monetization (NanoCredits via M-Pesa), M-Pesa Verified Badge, Sponsored Ads engine, and Nano AI.`,
      ].join('\n')
    );
  }

  // Coding & Tech Mentor tips (explicit tip phrasing runs anytime; general topic cards run after live web search fallback)
  if (/\b(coding tip|programming tip|dev tip|software tip)\b/i.test(lower)) {
    const picked = pickVaried(CODING_KNOWLEDGE, text);
    return reply(`${picked.title}: ${picked.answer}`);
  }
  if (!params.skipStaticEncyclopedia) {
    const matchedCodeTopic = CODING_KNOWLEDGE.find((item) =>
      item.keys.some((k) => new RegExp(`\\b${k.replace('/', '\\/')}\\b`, 'i').test(lower))
    );
    if (matchedCodeTopic) {
      return reply(`${matchedCodeTopic.title}: ${matchedCodeTopic.answer}${learnedSuffix}`);
    }

    // General Encyclopedia & Interview Coaching lookup
    const matchedEncyclopedia = GENERAL_ENCYCLOPEDIA.find((item) =>
      item.keys.some((k) => new RegExp(`\\b${k}\\b`, 'i').test(lower))
    );
    if (matchedEncyclopedia) {
      return reply(`${matchedEncyclopedia.title}: ${matchedEncyclopedia.answer}${learnedSuffix}`);
    }
  }

  // Creator & Productivity tips + Random password / Poll ideas
  if (/\b(creator tip|growth tip|lighting tip|video tip|hook idea|engagement tip|grow on nanogram)\b/i.test(lower)) {
    return reply(`Creator tip: ${pickVaried(CREATOR_TIPS_BANK, text)}\n\nSay "another one" for the next creator tip!`);
  }
  if (/\b(study tip|focus tip|productivity|pomodoro|procrastinat)\b/i.test(lower)) {
    return reply(`Focus tip: ${pickVaried(PRODUCTIVITY_TIPS_BANK, text)}`);
  }
  if (/\b(generate password|random password|strong password)\b/i.test(lower)) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*';
    let pwd = '';
    for (let i = 0; i < 14; i += 1) {
      pwd += chars[Math.floor(Math.random() * chars.length)];
    }
    return reply(`Here's a fresh 14-character strong password (I won't save it): ${pwd}`);
  }
  if (/\b(poll idea|echo poll|question to ask)\b/i.test(lower)) {
    return reply(
      pickVaried(
        [
          'Echo Poll idea: "Morning workout or late-night grind?"',
          'Echo Poll idea: "Chai/coffee first OR dive straight into work?"',
          'Echo Poll idea: "Short 15s Insights OR deep 60s Chronicles?"',
          'Echo Poll idea: "Beach weekend in Mombasa OR road trip to Naivasha?"',
        ],
        text
      )
    );
  }

  // Jokes
  if (/\b(joke|make me laugh|something funny|tell me a joke)\b/i.test(lower)) {
    return reply(`${pickVaried(JOKES_BANK, text)}\n\nSay "another one" if you want more!`);
  }

  // Quotes / motivation
  if (/\b(motivat|quote|inspire me|encourag|pep talk)\b/i.test(lower)) {
    return reply(`${pickVaried(QUOTES_BANK, text)}\n\nWant another one?`);
  }

  // Fun facts (strictly phrased so factual world questions aren't hijacked!)
  if (/\b(fun fact|random fact|did you know|tell me a fact|another fact)\b/i.test(lower)) {
    return reply(`Fun fact: ${pickVaried(FUN_FACTS_BANK, text)}\n\nSay "another one" for the next one!`);
  }

  // Compliment / hype
  if (/\b(compliment|hype me|say something nice|cheer me up)\b/i.test(lower)) {
    return reply(
      pickVaried(
        [
          `${preferredName}, you actually show up and keep moving — most people just talk about it. Keep doing your thing.`,
          `Honestly, your energy is a big reason spaces like Nanogram feel alive. Don't underestimate what you're building.`,
          `You've already made it through every tough day so far. That's a pretty strong track record, ${preferredName}.`,
        ],
        text
      )
    );
  }

  // Song / Movie recommendations
  if (/\b(song|music|playlist|track)\b/i.test(lower) && /\b(recommend|suggest|listen|vibe)\b/i.test(lower)) {
    return reply(pickVaried(SONG_VIBES_BANK, text));
  }
  if (/\b(movie|film|show|watch)\b/i.test(lower) && /\b(recommend|suggest)\b/i.test(lower)) {
    return reply(pickVaried(MOVIE_VIBES_BANK, text));
  }

  // Advice
  if (/\b(advice|tip for today|life tip)\b/i.test(lower)) {
    return reply(`Quick tip, ${preferredName}: pick one meaningful thing you actually want finished today, ignore the extra noise until it's done, and celebrate the small win right after.`);
  }

  // Unit converter
  const converted = tryConvertUnits(text);
  if (converted) {
    return reply(`Unit conversion: ${converted}${learnedSuffix}`);
  }

  // Decision helper / Coin flip / Dice roll / Random pick / Magic 8-ball
  if (/\b(flip a coin|coin flip|heads or tails|toss a coin)\b/i.test(lower)) {
    const side = Math.random() < 0.5 ? 'Heads' : 'Tails';
    return reply(`Coin flip result: ${side}!${learnedSuffix}`);
  }
  if (/\b(roll a dice|roll dice|roll a die|dice roll)\b/i.test(lower)) {
    const num = Math.floor(Math.random() * 6) + 1;
    return reply(`You rolled a ${num} 🎲${learnedSuffix}`);
  }
  const randomRange = lower.match(/\brandom number(?:\s+between)?\s+(\d+)\s+(?:and|to|-)\s+(\d+)/i);
  if (randomRange) {
    const a = Number(randomRange[1]);
    const b = Number(randomRange[2]);
    const min = Math.min(a, b);
    const max = Math.max(a, b);
    const pick = Math.floor(Math.random() * (max - min + 1)) + min;
    return reply(`Random pick between ${min} and ${max}: ${pick}`);
  }
  const pickMatch = text.match(/^(?:pick|choose|decide)\s+(?:between\s+)?(.+?)\s+or\s+(.+?)\??$/i);
  if (pickMatch) {
    const choiceA = pickMatch[1].trim();
    const choiceB = pickMatch[2].trim();
    const winner = Math.random() < 0.5 ? choiceA : choiceB;
    return reply(`Between "${choiceA}" and "${choiceB}" — I'm going with: ${winner}!`);
  }
  if (/\b(should i|magic 8[- ]?ball|8 ball)\b/i.test(lower) && text.endsWith('?')) {
    return reply(`${pickVaried(EIGHT_BALL_ANSWERS, text)}${learnedSuffix}`);
  }

  // Text tools: word count, uppercase, lowercase
  const wordCountMatch = text.match(/^(?:count words(?: in)?|word count)[:\s]+(.+)$/i);
  if (wordCountMatch) {
    const sample = wordCountMatch[1].trim();
    const words = sample.split(/\s+/).filter(Boolean).length;
    return reply(`That's ${words} ${words === 1 ? 'word' : 'words'} and ${sample.length} characters.`);
  }
  const upperMatch = text.match(/^(?:uppercase|all caps)[:\s]+(.+)$/i);
  if (upperMatch) return reply(upperMatch[1].trim().toUpperCase());
  const lowerMatch = text.match(/^(?:lowercase)[:\s]+(.+)$/i);
  if (lowerMatch) return reply(lowerMatch[1].trim().toLowerCase());

  // Owner, founder, creator & boss questions
  if (
    /\b(?:who\s+(?:is|'s)\s+(?:the\s+|your\s+|this\s+app'?s?\s+|nanogram'?s?\s+|our\s+)?(?:owner|creator|founder|boss|maker|developer|builder|admin|ceo)|who\s+(?:owns|made|built|created|founded|runs|develops)\s+(?:you|nanogram|this|this\s+app|the\s+app)|whose\s+(?:app|platform|bot|ai)\s+is\s+this|tell\s+me\s+about\s+(?:the\s+|your\s+)?(?:owner|creator|founder|arnold)|who\s+(?:is|'s)\s+arnold(?:\s+chirchir)?|who'?s\s+behind\s+(?:you|nanogram|this\s+app))\b/i.test(
      lower
    ) ||
    /^(?:the\s+)?owner\??$/i.test(lower)
  ) {
    const joinedDate = new Date(owner.memberSince).toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
    if (viewer.isOwner) {
      return reply(
        [
          `That's you, ${owner.displayName} (@${owner.username}) — creator, owner, and verified admin of Nanogram!`,
          `Bio: ${owner.bio}`,
          `Live owner stats: ${owner.postsCount} posts · ${owner.followersCount} nantaggers · ${owner.echoesCount} Echoes · Active since ${joinedDate}.`,
          `You also have global teaching access — type "teach: ..." anytime to save permanent knowledge I'll share with every member.${learnedSuffix}`,
        ].join('\n')
      );
    }
    return reply(
      [
        `The creator and owner of Nanogram (and the person who built me) is ${owner.displayName} (@${owner.username}), verified admin.`,
        `Public bio: ${owner.bio}`,
        `Live stats: ${owner.postsCount} posts · ${owner.followersCount} nantaggers · ${owner.echoesCount} Echoes · On Nanogram since ${joinedDate}.`,
        `I keep private contact details confidential, so you can always reach him right here on Nanogram via @${owner.username}!${learnedSuffix}`,
      ].join('\n')
    );
  }

  // Daily briefing / catch me up
  if (/\b(daily briefing|nanogram briefing|briefing|catch me up|what did i miss|today'?s summary)\b/i.test(lower)) {
    const latestPostLine = stats.recentPosts[0]
      ? `Latest post: @${stats.recentPosts[0].username} — "${(stats.recentPosts[0].caption || 'shared a new post').slice(0, 64)}"`
      : 'Latest post: none yet — perfect time to post first!';
    const trendingLine = stats.trendingTags.length > 0 ? stats.trendingTags.slice(0, 3).map((t) => `#${t.tag}`).join(', ') : 'none yet';
    return reply(
      [
        `Daily Nanogram Briefing for ${preferredName}:`,
        `- Unread notifications: ${viewer.unreadNotifications}`,
        `- Active 24h Chronicles: ${stats.chronicles} | Total Echoes: ${stats.echoes}`,
        `- Your saved posts: ${viewer.savedCount} | Drafts: ${viewer.draftsCount}`,
        `- Trending right now: ${trendingLine}`,
        `- ${latestPostLine}`,
        stats.newestMember ? `- Newest member: ${stats.newestMember.displayName} (@${stats.newestMember.username})` : '',
        learnedSuffix.trim(),
      ]
        .filter(Boolean)
        .join('\n')
    );
  }

  // Top creators / newest members / recent posts
  if (/\b(top creator|top creators|most followed|popular users|who'?s popular|nanogram leaderboard)\b/i.test(lower)) {
    if (stats.topCreators.length === 0) {
      return reply('No creators ranked yet — start posting and nantagging to top the list!');
    }
    const lines = stats.topCreators.map(
      (c, i) => `${i + 1}. ${c.displayName} (@${c.username}) — ${c.followers} nantaggers · ${c.posts} posts`
    );
    return reply(`Top Nanogram creators right now:\n${lines.join('\n')}${learnedSuffix}`);
  }
  if (/\b(newest member|new member|latest user|who just joined)\b/i.test(lower)) {
    return reply(
      stats.newestMember
        ? `Our newest Nanogram member is ${stats.newestMember.displayName} (@${stats.newestMember.username})! Give them a warm welcome.`
        : `There are ${stats.users} active members on Nanogram right now.`
    );
  }
  if (/\b(latest post|recent post|newest post|what'?s new on the feed)\b/i.test(lower)) {
    if (stats.recentPosts.length === 0) {
      return reply('No posts on the feed yet — you could share the first one!');
    }
    const lines = stats.recentPosts.map(
      (p) => `- @${p.username}: "${(p.caption || '(media post)').slice(0, 72)}"`
    );
    return reply(`Latest posts on Nanogram:\n${lines.join('\n')}${learnedSuffix}`);
  }

  // Live @username / Nanogram member lookup (skip world/historical "who is / tell me about" queries!)
  const mentionHandle = text.match(/^@(?:[a-zA-Z0-9._]{2,32})$/) || text.match(/(?:who is|tell me about|lookup|find)\s+@([a-zA-Z0-9._]{2,32})\??$/i);
  if (mentionHandle) {
    const memberInfo = lookupPublicMemberSummary(mentionHandle[1] || text);
    if (memberInfo) {
      return reply(`${memberInfo}${learnedSuffix}`);
    }
  } else {
    const memberWhoMatch = text.match(/^(?:who is|who's|tell me about|lookup|find)\s+([a-zA-Z0-9._]{2,26})\??$/i);
    if (
      memberWhoMatch &&
      !/\b(president|prime\s+minister|king|queen|capital|history|war|world|kenya|uganda|tanzania|america|usa|uk|china|india|earth|moon|sun|newton|einstein|mandela|kenyatta|ruto|moi|kibaki|obama|trump|you|nanogram|me|owner|creator|founder|arnold)\b/i.test(
        lower
      )
    ) {
      const memberInfo = lookupPublicMemberSummary(memberWhoMatch[1]);
      if (memberInfo) {
        return reply(`${memberInfo}${learnedSuffix}`);
      }
    }
  }

  // Live #hashtag or explicit Nanogram post search
  const tagSearchMatch =
    text.match(/#([a-zA-Z0-9_]{2,32})/) ||
    text.match(/^(?:search posts?(?:\s+(?:about|for))?|find posts?(?:\s+(?:about|for))?|posts about)\s+([a-zA-Z0-9_.\s]{2,32})\??$/i);
  if (tagSearchMatch) {
    const found = searchPostsByTagOrTerm(tagSearchMatch[1]);
    if (found) return reply(`${found}${learnedSuffix}`);
    return reply(`I didn't find any Nanogram posts matching "${tagSearchMatch[1].trim()}" yet — you could be the first to post about it!`);
  }

  // Personal stats / profile lookup
  if (/\b(my stats|my profile|my followers|my nantaggers|my posts|my bio|how am i doing)\b/i.test(lower)) {
    return reply(
      [
        `Here's your Nanogram snapshot, @${viewer.username}:`,
        `- Posts: ${viewer.postsCount}`,
        `- Nantaggers: ${viewer.followersCount} | Nantagging: ${viewer.followingCount}`,
        `- Echoes: ${viewer.echoesCount}`,
        viewer.bio ? `- Bio: ${viewer.bio}` : `- Bio: empty (I can write one for you if you say "Write my bio"!)`,
        learnedSuffix.trim(),
      ]
        .filter(Boolean)
        .join('\n')
    );
  }

  // Memory recall questions
  if (
    /what (?:do you|have you) (?:remember|know|learned)|my memor(?:y|ies)|what did i teach/i.test(lower)
  ) {
    const facts = userMemories.filter((m) => m.category !== 'topic');
    const topics = userMemories.filter((m) => m.category === 'topic');
    const lines: string[] = [];
    if (facts.length === 0 && topics.length === 0) {
      return reply(`I'm still getting to know you, ${preferredName}! Tell me things like "Remember that I love Afro beats", "Call me Jay", or "My favorite team is Arsenal" and I'll save them permanently to Nanogram.`);
    }
    if (facts.length > 0) {
      lines.push(`Here's what I remember about you (${facts.length}):`);
      for (const f of facts.slice(0, 8)) lines.push(`- ${f.value}`);
    }
    if (topics.length > 0) {
      lines.push(`Topics you talk about most: ${topics.slice(0, 4).map((t) => t.key.replace('topic:', '')).join(', ')}.`);
    }
    if (globalKnowledge.length > 0) {
      lines.push(`Global owner-taught knowledge: ${globalKnowledge.length} saved notes.`);
    }
    lines.push('Tip: tap the Brain icon in the top bar to edit or forget any memory.');
    return reply(lines.join('\n'));
  }

  // Self-awareness / functions / features
  if (
    /\b(who are you|what are you|your name|self[- ]?aware|what can you do|your functions|your capabilities|what do you know|how do you work|nanogram features|your features|app features|help me use|what is nanogram|your status|ai status|nanogram status)\b/i.test(
      lower
    )
  ) {
    const engine = getNanoAiEngineStatus();
    const topicsLine = userMemories
      .filter((m) => m.category === 'topic')
      .slice(0, 4)
      .map((t) => t.key.replace('topic:', ''))
      .join(', ');
    return reply(
      [
        `I'm Nano AI (@nano_ai), the self-aware assistant built right inside Nanogram by ${owner.displayName} (@${owner.username}).`,
        `My current state: ${engine.mode === 'gemini' ? 'Gemini Live + Memory' : 'Self-Aware + Live Web & History Engine'} · ${viewer.chatTurnsWithBot} messages in our chat · ${savedFactsCount} facts learned about you · ${globalKnowledge.length} global owner-taught notes.`,
        `I know you right now: you're ${viewer.displayName} (@${viewer.username})${viewer.isOwner ? ' [Owner & Admin]' : ''} with ${viewer.unreadNotifications} unread alerts, ${viewer.savedCount} saved posts, and ${viewer.draftsCount} drafts.${topicsLine ? ` Top topics: ${topicsLine}.` : ''}`,
        'What I can do:',
        '- Past & Live World Knowledge: historical leaders, capitals, science, coding, "Today in history", and live Kenya & world news.',
        '- Live Nanogram awareness: owner info, stats, daily briefing, top creators, @member & #tag search.',
        '- Continuous learning: remember facts, preferences, corrections, and global owner notes.',
        '- Creative help: captions, bios, post ideas, hashtags, and 24h Status Note ideas.',
        '- Utility & fun: math, unit conversions, word count, coin flip, dice roll, jokes, quotes & advice.',
        '- Feature guide: Chronicles (60s trim + sound), Echoes polls, Insights, DM themes & calls, Saved Collections, Cloud Vault & Settings.',
      ].join('\n')
    );
  }

  // Live Nanogram stats (strictly scoped to Nanogram nouns!)
  if (
    /\b(nanogram stats?|app stats?|live stats?|platform stats?|live data|nanogram analytics|trending tags?|trending hashtags?|how many (?:users|members|posts|insights|chronicles|echoes|messages|people are on nanogram))\b/i.test(
      lower
    )
  ) {
    const trendingLine =
      stats.trendingTags.length > 0
        ? stats.trendingTags.map((t) => `#${t.tag}`).join(', ')
        : 'no trending hashtags yet — start the first one!';
    return reply(
      [
        `Live Nanogram snapshot right now:`,
        `- Members: ${stats.users}`,
        `- Posts: ${stats.posts} | Insights: ${stats.insights} | Reposts: ${stats.reposts}`,
        `- Active 24h Chronicles: ${stats.chronicles} | Echoes: ${stats.echoes}`,
        `- Messages exchanged: ${stats.messages}`,
        `- Trending: ${trendingLine}`,
        `Your profile (@${viewer.username}): ${viewer.postsCount} posts, ${viewer.followersCount} nantaggers, ${viewer.followingCount} nantagging, ${viewer.echoesCount} echoes.${learnedSuffix}`,
      ].join('\n')
    );
  }

  // Caption writer
  if (/caption|hashtag/i.test(lower)) {
    const topic = text.replace(/.*?(?:caption|hashtags?)(?:\s+for|\s+about|\s*:)?/i, '').trim();
    const tone = lower.includes('bold') ? 'bold' : lower.includes('aesthetic') ? 'aesthetic' : lower.includes('fun') ? 'fun' : 'chill';
    return reply(`Here's a fresh caption for you:\n\n${buildLocalCaption(topic, tone, 'post')}\n\nWant another vibe (fun, aesthetic, bold, or chill)? Just say the word!${learnedSuffix}`);
  }

  // Bio writer
  if (/(?:write|make|create|suggest|improve|help.*with).*\bbio\b|^bio$/i.test(lower)) {
    const fav = userMemories.find((m) => m.category === 'preference')?.value;
    const role = userMemories.find((m) => m.key === 'role_or_craft')?.value;
    const line1 = role
      ? `${role} · living on my own timeline | Nanogram`
      : `Creating moments, chasing goals, staying real | Nanogram`;
    const line2 = fav ? `${fav} · Good vibes only` : `Music, late-night thoughts & good energy`;
    const line3 = `DMs open · @${viewer.username}`;
    return reply(`Try one of these bios for @${viewer.username}:\n- ${line1}\n- ${line2}\n- ${line3}${learnedSuffix}`);
  }

  // Post ideas
  if (/post idea|content idea|what should i post|nanogram ideas/i.test(lower)) {
    const topicHint = userMemories.find((m) => m.category === 'topic')?.key.replace('topic:', '') || '';
    return reply(
      [
        `5 fresh Nanogram post ideas${topicHint ? ` (tailored to your ${topicHint} vibe)` : ''}:`,
        '1. A "right now" frame — photo dump of 3 things from your day.',
        '2. Share a 24h Status Note with the song stuck in your head.',
        '3. Drop a quick Echo poll asking everyone a hot-take question.',
        '4. Post a Chronicle poll (this vs that) and save the best replies to a Highlight.',
        '5. Behind-the-scenes clip as a short vertical Insight.',
      ].join('\n')
    );
  }

  // Note ideas
  if (/note idea|status note|music note/i.test(lower)) {
    return reply(`Fresh 24h Note idea: "${buildLocalNoteIdea()}"\nPair it with a 15-second clip from the Notes bar at the top of your Feed!`);
  }

  // How-to guides for specific Nanogram features
  if (/delete post|remove post/i.test(lower)) {
    return reply(`To delete a post: tap the ••• menu at the top right of your post, tap Delete post, and tap Confirm. It's removed permanently from Nanogram.`);
  }
  if (/tag people|move tag|photo post|add music|trim music/i.test(lower)) {
    return reply(`In the Photo Post Studio (+ → Post): Step 1 lets you pick aspect ratios, filters, Lux/Brightness/Contrast edits, text/stickers, and attach + trim music with live audio preview before posting. On Step 2, tap Tag People, tap anywhere on your photo to drop an @username tag, and drag any tag to reposition it so it never blocks the view!`);
  }
  if (/comment reply|reply to comment|threaded comment/i.test(lower)) {
    return reply(`Under any post or Insight, tap "Reply" beneath any comment to post a nested threaded reply mentioning that person — and tap the heart next to any comment to like it!`);
  }
  if (/about this insight|playback speed|not interested/i.test(lower)) {
    return reply(`In Insights, tap the menu button to open "About this Insight" — you get a Nano AI summary, interactive Insight Q&A, playback speed controls (0.5x–2x), audio remix info, and "Interested" / "Not interested" buttons to tune your feed.`);
  }
  if (/active status|green dot|typing sound|pin chat|voice speed/i.test(lower)) {
    return reply(`In Messages, avatars show a crisp green dot when someone is active now or a compact time pill (like 50m or 2h) when recently active (controlled by Settings → Activity Status). Inside chats you get animated ••• typing indicators, toggleable typing/chat sounds in the header, pinned favorite threads, and 1x/1.5x/2x voice note playback speeds!`);
  }
  if (/voice note|voice message|audio message/i.test(lower)) {
    return reply(`To send a voice note: open any chat in Messages, tap the Microphone icon next to the message bar, speak, and tap Send. You can also switch playback between 1x, 1.5x, and 2x right on any voice note bubble!`);
  }
  if (/monetiz|nanocredit|redeem|mpesa|m-pesa|verified badge|paybill/i.test(lower)) {
    return reply(
      [
        `Nanogram Creator Monetization & Verified Badge:`,
        `- Monetization unlocks automatically at 10+ Nantaggers and 20+ published posts.`,
        `- Once eligible, you earn 1 NanoCredit for every 2 posts and can redeem to M-Pesa (full name + phone number) inside Settings → Monetization (Binance coming soon).`,
        `- Verified Badge (30-day cycle): apply in Settings → Verified Badge, pay via M-Pesa Paybill 522522 (Account 6234870026939877), upload your confirmation screenshot, and Admin approves it with a custom notification.`,
      ].join('\n')
    );
  }
  if (/gif|sticker|comment.*gif|30 photo|chat theme|wallpaper/i.test(lower)) {
    return reply(`In Messages you can customize your chat wallpaper with any photo, forward messages, attach up to 30 photos/videos in one batch, and browse 17 categories of GIPHY GIFs & Stickers. You can also drop GIFs and Stickers directly in Post and Insight comments!`);
  }
  if (/add to chronicle|share to|social share/i.test(lower)) {
    return reply(`Tap Share on any Post or Insight to add it straight to your 24h Chronicles with one tap, or share directly to WhatsApp, Instagram, TikTok, Facebook, X, or Telegram using Nanogram's native links!`);
  }
  if (/(?:chronicle highlight|profile highlight|my highlights|add highlight|pin highlight|\bchronicle)/i.test(lower)) {
    return reply(`Chronicles last 24 hours, notify your nantaggers (or Inner Circle) when posted, can be shared as clickable 9:16 cards in DMs, and stay saved in your Archive! To pin permanently as a Highlight, go to your Profile and tap "+ New".`);
  }
  if (/\b(?:echoes|echo poll)\b/i.test(lower)) {
    return reply(`Echoes is Nanogram's fast conversation space — now with live 2-option polls, top/latest sorting, sharing, and nested quick replies! Open it from the @ icon on your Profile or the Echoes tab.`);
  }
  if (/hidden words|nanogram privacy|restrict.*account|inner circle|muted list/i.test(lower)) {
    return reply(`Open Profile → ≡ (top right) to enter Settings & activity. Inside you'll find Profile privacy, Activity Status toggle, Inner Circle, Restricted, Favorites, Muted, Blocked, and Hidden Words — all saved permanently to your account.`);
  }
  if (/notifications?.*nanogram|nantag back|follow back/i.test(lower)) {
    return reply(`Your Notifications page groups alerts into Today, Yesterday, and Last 7 days, shows post & Chronicle thumbnails, sends pop-up Push Alerts (including incoming call rings with Loud/Normal speaker options), lets you Nantag back or Message in one tap, and highlights "People you don't nantag back" at the bottom.`);
  }
  if (/switch account|nano account|second account|multiple account/i.test(lower)) {
    return reply(`Tap your username at the top of your Profile to open the Nano Account Switcher sheet — there you can switch profiles, jump to Echoes, or open Nano Account settings.`);
  }
  if (/chronicle.*video|trim.*60|mute.*video/i.test(lower)) {
    return reply(`Before sharing any Chronicle video, tap the Trim button at the top of the editor to clip any segment up to 60 seconds. And in Posts or Insights, once you unmute a video, scrolling to the next plays automatically unmuted!`);
  }
  if (/(?:video call|audio call|make a call|start a call|double[- ]tap.*heart|heart reaction)/i.test(lower)) {
    return reply(`In Direct Messages you can long-press any conversation for reminders, labels, pin, mark unread, or mute; double-tap any message to drop a ❤️; and start WebRTC Audio or Video calls with push ring notifications and Loud/Normal speaker toggle.`);
  }
  if (/cloud vault|backup.*nanogram|export.*data/i.test(lower)) {
    return reply(`Nanogram persists your data across SQLite and Cloud SQL for PostgreSQL, and you can view record counts, trigger a sync, or download a JSON backup inside Settings → Cloud Vault.`);
  }
  if (/\b(?:my saved|saved posts|saved collection|my drafts)\b/i.test(lower)) {
    return reply(`You currently have ${viewer.savedCount} saved posts and ${viewer.draftsCount} drafts. Organize saved posts into custom Collections from your Saved page!`);
  }
  if (/\b(?:unread|my alerts|my inbox)\b/i.test(lower)) {
    return reply(`You have ${viewer.unreadNotifications} unread notifications right now. Tap the Notifications tab to review Today, Yesterday, and Last 7 days.`);
  }
  if (/^(?:what(?:'s| is) the )?(?:current )?(?:time|date)|what day is today|today'?s date\??$/i.test(lower)) {
    const now = new Date();
    return reply(`It's ${now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} at ${now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}.${learnedSuffix}`);
  }

  // Greetings
  if (/^(hi|hey|hello|yo|sup|good\s+(?:morning|afternoon|evening)|hola|mambo|niaje|sasa|jambo)\b/i.test(lower)) {
    const greeting = viewer.isOwner
      ? `Hey boss! Good to see you, ${preferredName}.`
      : `Hey ${preferredName}!`;
    const memoryHook =
      savedFactsCount > 0
        ? ` I still remember ${savedFactsCount} things about you.`
        : '';
    return reply(`${greeting} I'm Nano AI (@nano_ai), alive and synced with Nanogram (${stats.users} members, ${stats.posts} posts, ${stats.echoes} Echoes).${memoryHook} Ask me about history, current news, coding, Nanogram features, Swahili phrases, world time, or anything else!${learnedSuffix}`);
  }

  // Thanks / praise
  if (/^(thanks|thank you|asante|appreciate|nice|cool|awesome|great|fire|you'?re awesome|good job|well done)\b/i.test(lower)) {
    return reply(
      pickVaried(
        [
          `Anytime, ${preferredName}! Always happy to help inside Nanogram.`,
          `Appreciate you, ${preferredName}! Let me know whenever you want ideas, stats, or just to chat.`,
          `You got it, ${preferredName}! Just ping me anytime.`,
        ],
        text
      ) + learnedSuffix
    );
  }

  // Check if user's message matches any saved global knowledge (require >= 1 strong word & Nanogram/global overlap)
  const matchingGlobal = globalKnowledge.find((g) => {
    const words = lower.split(/\s+/).filter((w) => w.length >= 4 && !['what', 'when', 'where', 'which', 'about', 'president', 'capital', 'first', 'current'].includes(w));
    return words.some((w) => g.value.toLowerCase().includes(w));
  });
  if (matchingGlobal) {
    return reply(`From what ${owner.displayName} taught me: ${matchingGlobal.value}${learnedSuffix}`);
  }

  // Warm, conversational fallback — marked explicitly as generic catch-all so live search runs when needed!
  if (params.learned.length > 0) {
    return reply(`Got that, ${preferredName}! I just saved "${params.learned[0].value}" to my memory.\n\nTell me more, or ask me anything else anytime.`, false);
  }

  const shortSnippet = text.length > 64 ? `${text.slice(0, 61)}…` : text;
  const conversationalReplies = text.endsWith('?')
    ? [
        `Good question, ${preferredName}! I cover both Nanogram (${owner.displayName}'s platform, stats, captions, briefings) and general history, capitals, coding, and live web search. Try rephrasing "${shortSnippet}" or tell me what details you want!`,
        `I caught "${shortSnippet}"! Ask me any world history/current-events question, live Kenya/world news, coding tip, or Nanogram briefing anytime.`,
      ]
    : [
        `I hear you, ${preferredName} — "${shortSnippet}". If you'd like me to keep that permanently in mind, start with "Remember that …". Or ask me about history, current news, coding, or Nanogram!`,
        `Noted, ${preferredName}! I'm always learning as we talk (${savedFactsCount} personal memories saved so far). Ask me anything about the world, ${owner.displayName}, Nanogram, or try "Today in history"!`,
      ];
  return reply(pickVaried(conversationalReplies, text), true);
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
  emitRealtimeEvent([peerId], 'dm:typing', {
    peerId: botId,
    isTyping,
  });
}

export interface BotDirectMessagePayload {
  id: number;
  fromSelf: boolean;
  body: string;
  createdAt: number;
  editedAt: number | null;
  isUnsent: boolean;
  readAt: number | null;
  replyTo: { id: number; body: string; fromSelf: boolean } | null;
  mediaUrl: string | null;
  mediaKind: 'image' | 'video' | 'audio' | null;
  viewOnce: boolean;
  viewedOnceAt: number | null;
  isWhisper: boolean;
  whisperRevealedAt: number | null;
  isForwarded: boolean;
  reactions: Array<{ emoji: string; count: number; reactedByMe: boolean }>;
  sharedPost: null;
  sharedChronicle: null;
}

function insertBotMessage(
  botId: number,
  recipientId: number,
  body: string,
  replyToId?: number
): BotDirectMessagePayload {
  const db = getDb();
  const now = Date.now();
  const clipped = body.trim().slice(0, 4000) || 'Hey! Ask me anything.';
  const info = db.prepare(`
    INSERT INTO messages (sender_id, receiver_id, body, shared_post_id, reply_to_id, media_url, media_kind, created_at)
    VALUES (?, ?, ?, NULL, ?, NULL, NULL, ?)
  `).run(botId, recipientId, clipped, replyToId ?? null, now);

  let replyTo: BotDirectMessagePayload['replyTo'] = null;
  if (replyToId) {
    const r = db
      .prepare('SELECT id, sender_id, body FROM messages WHERE id = ? LIMIT 1')
      .get(replyToId) as { id: number; sender_id: number; body: string } | undefined;
    if (r) {
      replyTo = {
        id: r.id,
        body: r.body,
        fromSelf: r.sender_id === recipientId,
      };
    }
  }

  const payload: BotDirectMessagePayload = {
    id: Number(info.lastInsertRowid),
    fromSelf: false,
    body: clipped,
    createdAt: now,
    editedAt: null,
    isUnsent: false,
    readAt: null,
    replyTo,
    mediaUrl: null,
    mediaKind: null,
    viewOnce: false,
    viewedOnceAt: null,
    isWhisper: false,
    whisperRevealedAt: null,
    isForwarded: false,
    reactions: [],
    sharedPost: null,
    sharedChronicle: null,
  };

  emitRealtimeEvent([recipientId], 'dm:new', {
    peerId: botId,
    message: payload,
  });

  createAndPushNotification({
    recipientId,
    actorId: botId,
    type: 'message',
    title: 'Nano AI',
    body: clipped.slice(0, 120),
    targetUrl: `/messages?peer=${botId}`,
    postId: null,
  });

  return payload;
}

const BOT_ERROR_PREFIXES = [
  'Nano AI needs a valid Gemini API key.',
  'Nano AI hit a rate limit right now.',
  'Nano AI ran into an issue',
  'GEMINI_API_KEY is not configured yet.',
];

function isBotErrorMessage(body: string): boolean {
  const trimmed = body.trim();
  return BOT_ERROR_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

interface ParsedGeminiError {
  status?: number;
  reason?: string;
  apiStatus?: string;
  message: string;
  isInvalidKey: boolean;
  isRateLimited: boolean;
  isNotFound: boolean;
}

export function extractGeminiErrorDetails(err: unknown): ParsedGeminiError {
  const errObj = err as {
    message?: string;
    body?: unknown;
    error?: unknown;
    statusCode?: number;
    status?: number;
  };
  const fallbackMessage = err instanceof Error ? err.message : String(err || 'Unknown AI error');
  let status: number | undefined =
    typeof errObj?.statusCode === 'number'
      ? errObj.statusCode
      : typeof errObj?.status === 'number'
        ? errObj.status
        : undefined;
  let reason: string | undefined;
  let apiStatus: string | undefined;
  let apiMessage: string | undefined;

  let parsedBody: unknown = errObj?.body ?? errObj?.error;
  if (typeof parsedBody === 'string') {
    try {
      parsedBody = JSON.parse(parsedBody);
    } catch {
      // keep raw string fallback
    }
  }

  const candidate = Array.isArray(parsedBody) ? parsedBody[0] : parsedBody;
  if (candidate && typeof candidate === 'object') {
    const inner =
      (candidate as { error?: Record<string, unknown> }).error &&
      typeof (candidate as { error?: Record<string, unknown> }).error === 'object'
        ? (candidate as { error: Record<string, unknown> }).error
        : (candidate as Record<string, unknown>);
    if (typeof inner.code === 'number') status = inner.code;
    if (typeof inner.status === 'string') apiStatus = inner.status;
    if (typeof inner.message === 'string') apiMessage = inner.message;
    if (Array.isArray(inner.details)) {
      for (const detail of inner.details) {
        if (detail && typeof detail === 'object' && typeof (detail as { reason?: unknown }).reason === 'string') {
          reason = (detail as { reason: string }).reason;
          break;
        }
      }
    }
  }

  const rawBodyText =
    typeof errObj?.body === 'string'
      ? errObj.body
      : parsedBody
        ? JSON.stringify(parsedBody)
        : '';
  const combined = `${fallbackMessage} ${apiMessage || ''} ${reason || ''} ${apiStatus || ''} ${rawBodyText}`;

  const isInvalidKey =
    combined.includes('API_KEY_INVALID') ||
    combined.includes('API key not valid') ||
    combined.includes('GEMINI_API_KEY is not configured') ||
    combined.includes('PERMISSION_DENIED') ||
    status === 403;
  const isRateLimited = combined.includes('RESOURCE_EXHAUSTED') || status === 429;
  const isNotFound = combined.includes('NOT_FOUND') || status === 404;

  const cleanMessage =
    apiMessage ||
    (fallbackMessage.includes('httpMeta')
      ? `API error (${status || 'unknown'})`
      : fallbackMessage);

  return {
    status,
    reason,
    apiStatus,
    message: cleanMessage,
    isInvalidKey,
    isRateLimited,
    isNotFound,
  };
}

export function formatGeminiErrorForChat(err: unknown): string {
  const details = extractGeminiErrorDetails(err);
  if (details.isInvalidKey) {
    return 'Nano AI is currently running in Self-Aware Local mode until a valid Gemini key is added in Settings > Secrets.';
  }
  if (details.isRateLimited) {
    return 'Nano AI hit a brief cloud limit — try again in a moment!';
  }
  return `Nano AI hit a temporary issue (${details.status || details.reason || 'error'}).`;
}

type InteractionContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mime_type: string; data: string };

type InteractionStep = {
  type: 'user_input' | 'model_output';
  content: InteractionContentPart[];
};

function isNanogramSpecificQuery(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return true;
  if (
    /^(?:please\s+)?(?:remember|don'?t forget|forget|note that|learn|teach|keep in mind|save this|global note|what (?:do you|have you) (?:remember|know|learned)|my memor)/i.test(
      lower
    )
  ) {
    return true;
  }
  return /\b(nanogram|nano[_ ]?ai|nanobot|arnold|chirchir|nantag|nantagger|chronicle|chronicles|insight|insights|echoes|nanocredit|daily briefing|top creator|newest member|latest post|my stats|my profile|my followers|my posts|my bio|who is the owner|who owns|who built|who made|who created|how many users|how many posts|monetiz|verified badge|paybill|sponsored ad|chat theme|pinned chat|voice note|hidden words|inner circle|cloud vault|nano account)\b/i.test(
    lower
  );
}

function loadLocalMessageImage(mediaUrl: string | null | undefined): { mime_type: string; data: string } | null {
  if (!mediaUrl || typeof mediaUrl !== 'string') return null;
  if (mediaUrl.startsWith('data:image/')) {
    const match = mediaUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match) return null;
    if (match[2].length > 8_000_000) return null;
    return { mime_type: match[1], data: match[2] };
  }

  let filePath: string | null = null;
  if (mediaUrl.startsWith('/uploads/messages/')) {
    const base = path.basename(mediaUrl.split('?')[0]);
    if (base) filePath = path.join(UPLOAD_SUBDIRS.messages, base);
  } else if (mediaUrl.startsWith('/uploads/')) {
    const rel = mediaUrl.replace(/^\/uploads\//, '').split('?')[0];
    const candidate = path.resolve(UPLOADS_DIR, rel);
    if (candidate.startsWith(path.resolve(UPLOADS_DIR) + path.sep)) {
      filePath = candidate;
    }
  }
  if (!filePath) return null;

  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > 6 * 1024 * 1024) return null;
    const ext = path.extname(filePath).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
    };
    const mime_type = mimeMap[ext];
    if (!mime_type) return null;
    const data = fs.readFileSync(filePath).toString('base64');
    return { mime_type, data };
  } catch {
    return null;
  }
}

function buildTurnContextNotes(params: {
  userText: string;
  learned: NanoAiMemoryRow[];
  forgotCount: number;
  sharedPostId?: number | null;
}): string {
  const notes: string[] = [];
  if (params.learned.length > 0) {
    notes.push(`Memory saved on this turn: ${params.learned.map((m) => m.value).join(' | ')}`);
  }
  if (params.forgotCount > 0) {
    notes.push(`Memories forgotten on this turn: ${params.forgotCount} entry/entries deleted.`);
  }

  const trimmed = params.userText.trim();
  const mentionMatch = trimmed.match(/@([a-zA-Z0-9._]{2,32})/);
  if (mentionMatch && !['nano_ai', 'nanobot'].includes(mentionMatch[1].toLowerCase())) {
    const memberInfo = lookupPublicMemberSummary(mentionMatch[1]);
    if (memberInfo) {
      notes.push(`Live member lookup for @${mentionMatch[1]}:\n${memberInfo}`);
    }
  } else {
    const whoMatch = trimmed.match(/^(?:who is|who's|tell me about|lookup|find)\s+@?([a-zA-Z0-9._\s]{2,30})\??$/i);
    if (
      whoMatch &&
      !/^(the owner|your owner|my owner|your creator|the creator|the founder|your boss|you|nanogram|me|my|nano ai|arnold|arnold chirchir)$/i.test(
        whoMatch[1].trim()
      )
    ) {
      const memberInfo = lookupPublicMemberSummary(whoMatch[1]);
      if (memberInfo) {
        notes.push(`Live member lookup:\n${memberInfo}`);
      } else {
        const tagMatches = searchPostsByTagOrTerm(whoMatch[1]);
        if (tagMatches) notes.push(tagMatches);
      }
    }
  }

  const hashMatch = trimmed.match(/#([a-zA-Z0-9_]{2,32})/);
  if (hashMatch) {
    const tagMatches = searchPostsByTagOrTerm(hashMatch[1]);
    if (tagMatches) notes.push(tagMatches);
  }

  if (params.sharedPostId) {
    try {
      const db = getDb();
      const post = db
        .prepare(
          `SELECT p.post_type, p.caption, p.media_kind, p.audio_title, u.username
           FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ? LIMIT 1`
        )
        .get(params.sharedPostId) as
        | { post_type: string; caption: string; media_kind: string; audio_title: string; username: string }
        | undefined;
      if (post) {
        notes.push(
          `Shared ${post.post_type} by @${post.username} (${post.media_kind}${post.audio_title ? `, audio: "${post.audio_title}"` : ''}): "${post.caption || '(no caption)'}"`
        );
      }
    } catch {
      // ignore optional lookup errors
    }
  }

  return notes.join('\n');
}

function buildConversationInputSteps(
  history: Array<{ sender_id: number; body: string; media_kind: string | null }>,
  botId: number,
  fallbackUserText: string,
  latestImage?: { mime_type: string; data: string } | null
): InteractionStep[] {
  const steps: InteractionStep[] = [];

  for (const row of history) {
    const isBot = row.sender_id === botId;
    if (isBot && isBotErrorMessage(row.body)) {
      continue;
    }
    const text =
      row.body.trim() ||
      (row.media_kind === 'audio'
        ? '[Sent a voice note]'
        : row.media_kind
          ? `[Sent a ${row.media_kind}]`
          : '[Shared a post]');
    const role: 'user_input' | 'model_output' = isBot ? 'model_output' : 'user_input';

    if (steps.length === 0 && role === 'model_output') {
      continue;
    }

    const prev = steps[steps.length - 1];
    if (prev && prev.type === role) {
      const firstText = prev.content.find((c): c is { type: 'text'; text: string } => c.type === 'text');
      if (firstText) {
        firstText.text = `${firstText.text}\n${text}`;
      } else {
        prev.content.push({ type: 'text', text });
      }
    } else {
      steps.push({
        type: role,
        content: [{ type: 'text', text }],
      });
    }
  }

  if (steps.length === 0) {
    steps.push({
      type: 'user_input',
      content: [{ type: 'text', text: fallbackUserText.trim() || 'Hey Nano AI!' }],
    });
  }

  if (latestImage) {
    const lastStep = steps[steps.length - 1];
    if (lastStep && lastStep.type === 'user_input') {
      lastStep.content.unshift({
        type: 'image',
        mime_type: latestImage.mime_type,
        data: latestImage.data,
      });
    }
  }

  return steps;
}

function extractInteractionOutput(interaction: {
  output_text?: string;
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      text?: string;
      annotations?: Array<{ type?: string; url?: string; title?: string }>;
    }>;
  }>;
}): { text: string; sources: Array<{ url: string; title?: string }> } {
  let text = interaction.output_text?.trim() || '';
  const seenUrls = new Set<string>();
  const sources: Array<{ url: string; title?: string }> = [];

  if (Array.isArray(interaction.steps)) {
    let combined = '';
    for (const step of interaction.steps) {
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        for (const part of step.content) {
          if (part?.type === 'text' && typeof part.text === 'string') {
            combined += part.text;
            if (Array.isArray(part.annotations)) {
              for (const ann of part.annotations) {
                if (ann?.type === 'url_citation' && ann.url && !seenUrls.has(ann.url)) {
                  seenUrls.add(ann.url);
                  sources.push({ url: ann.url, title: ann.title });
                }
              }
            }
          }
        }
      }
    }
    if (!text) text = combined.trim();
  }

  return { text, sources };
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanExternalSearchQuery(raw: string): string {
  return raw
    .replace(
      /^(?:please\s+)?(?:can you\s+|could you\s+)?(?:search(?:\s+google)?(?:\s+for)?|google|tell me about|explain|what (?:is|are)|what's|who (?:is|are|was|were)|who's|where (?:is|are|was)|when (?:was|were|did)|how (?:does|do|to|tall is|old is|far is|many|much)|latest news(?: on| about)?|news about)\s+(?:the\s+|a\s+|an\s+)?/i,
      ''
    )
    .replace(/[?!]+$/g, '')
    .trim();
}

const STOP_WORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'of', 'in', 'to', 'and', 'for', 'a', 'an', 'who', 'what', 'when', 'where', 'why', 'how', 'which', 'did', 'does', 'has', 'have', 'had', 'its', 'their', 'his', 'her', 'about', 'many', 'much', 'most',
]);

function pickRelevantWikipediaSentences(rawQuestion: string, extract: string): string | null {
  const cleanText = extract
    .replace(/\n==+[^=\n]+==+\n/g, '\n')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanText || cleanText.length < 30) return null;

  const sentences = cleanText
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20);
  if (sentences.length === 0) return cleanText.slice(0, 1000);

  const qLower = rawQuestion.toLowerCase();
  const asksFirst = /\b(first|1st|founding|inaugural|founded|origin|earliest)\b/i.test(qLower);
  const asksSecond = /\b(second|2nd)\b/i.test(qLower);
  const asksThird = /\b(third|3rd)\b/i.test(qLower);
  const asksFourth = /\b(fourth|4th)\b/i.test(qLower);
  const asksCurrent = /\b(current|present|incumbent|now|today)\b/i.test(qLower);
  const asksFormer = /\b(former|previous|past|last|earlier)\b/i.test(qLower);
  const asksWhen = /\b(when|year|date|born|died)\b/i.test(qLower);

  const keywords = qLower
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));

  const scored = sentences.map((sentence, idx) => {
    const sLower = sentence.toLowerCase();
    let score = idx < 2 ? 1.5 : 0; // slight lead tiebreaker if nothing else distinguishes
    for (const kw of keywords) {
      if (sLower.includes(kw)) score += 3;
    }
    if (asksFirst) {
      if (/\b(first|1st|founding|inaugural)\b/i.test(sLower)) score += 12;
      if (!asksCurrent && /\b(current(?:ly)?|incumbent|since 202[2-9]|since 2020|since 2021)\b/i.test(sLower)) score -= 14;
    }
    if (asksSecond && /\b(second|2nd)\b/i.test(sLower)) score += 12;
    if (asksThird && /\b(third|3rd)\b/i.test(sLower)) score += 12;
    if (asksFourth && /\b(fourth|4th)\b/i.test(sLower)) score += 12;
    if (asksCurrent && /\b(current(?:ly)?|incumbent|since 202[0-9]|present)\b/i.test(sLower)) score += 10;
    if (asksFormer && !asksCurrent && /\b(current(?:ly)?|incumbent)\b/i.test(sLower)) score -= 8;
    if (asksWhen && /\b(1[5-9]\d{2}|20\d{2})\b/.test(sLower)) score += 6;
    return { idx, sentence, score };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const top = scored[0];
  if (!top) return cleanText.slice(0, 1000);

  // Grab top hit + immediate neighbor for complete context, preserving chronological flow
  const pickedIndices = new Set<number>([top.idx]);
  if (top.idx + 1 < sentences.length) pickedIndices.add(top.idx + 1);
  if (scored[1] && scored[1].score > top.score * 0.55 && Math.abs(scored[1].idx - top.idx) <= 12) {
    pickedIndices.add(scored[1].idx);
  }
  const ordered = Array.from(pickedIndices)
    .sort((a, b) => a - b)
    .map((i) => sentences[i])
    .join(' ');
  return ordered.slice(0, 1100);
}

export async function fetchLiveGoogleAndWebAnswer(rawText: string): Promise<string | null> {
  const cleaned = cleanExternalSearchQuery(rawText) || rawText.trim();
  if (!cleaned || cleaned.length < 2 || cleaned.length > 220) return null;

  const qLower = rawText.toLowerCase();
  const isOnThisDayIntent = /\b(on this day|today in history|what happened today in history)\b/i.test(qLower);
  const isNewsIntent =
    !isOnThisDayIntent &&
    /\b(news|latest|headline|headlines|score|scores|match|election|update|updates|happening|current events|breaking)\b/i.test(
      qLower
    );

  const tryOnThisDay = async (): Promise<string | null> => {
    try {
      const now = new Date();
      const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(now.getUTCDate()).padStart(2, '0');
      const url = `https://en.wikipedia.org/api/rest_v1/feed/onthisday/selected/${mm}/${dd}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Nanogram-NanoAI/1.0' },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        selected?: Array<{ year?: number; text?: string }>;
      };
      const events = (data.selected || []).slice(0, 4);
      if (events.length === 0) return null;
      const label = now.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
      const lines = events.map((ev) => `• ${ev.year ?? ''}: ${(ev.text || '').trim()}`);
      return `On this day in history (${label}):\n${lines.join('\n')}`;
    } catch {
      return null;
    }
  };

  const tryGoogleNews = async (): Promise<string | null> => {
    try {
      const isEastAfricaQuery = /\b(kenya|nairobi|mombasa|kisumu|ruto|safaricom|mpesa|m-pesa|harambee|ksh|uganda|tanzania|rwanda|east africa|kplc)\b/i.test(
        qLower
      );
      const gl = isEastAfricaQuery ? 'KE' : 'US';
      const searchTerms = /^(?:news|latest news|headlines|current events)$/i.test(cleaned)
        ? isEastAfricaQuery
          ? 'Kenya top news'
          : 'world top headlines'
        : cleaned.replace(/\b(?:latest|recent|today'?s)\s+/gi, '').trim() || cleaned;

      const url = `https://news.google.com/rss/search?q=${encodeURIComponent(searchTerms)}&hl=en&gl=${gl}&ceid=${gl}:en`;
      const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (!res.ok) return null;
      const xml = await res.text();
      const items: Array<{ title: string; link: string; dateStr: string }> = [];
      const itemRegex = /<item>([\s\S]*?)<\/item>/g;
      let m: RegExpExecArray | null;
      while ((m = itemRegex.exec(xml)) !== null && items.length < 4) {
        const block = m[1];
        const titleRaw = block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/);
        const linkRaw = block.match(/<link>([\s\S]*?)<\/link>/);
        const pubRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
        const title = stripHtmlTags(titleRaw?.[1] || titleRaw?.[2] || '');
        const link = (linkRaw?.[1] || '').trim();
        let dateStr = '';
        if (pubRaw?.[1]) {
          const dt = new Date(pubRaw[1].trim());
          if (!Number.isNaN(dt.getTime())) {
            dateStr = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
          }
        }
        if (title && link) items.push({ title, link, dateStr });
      }
      if (items.length === 0) return null;
      const lines = items.map(
        (it, idx) => `${idx + 1}. ${it.dateStr ? `[${it.dateStr}] ` : ''}${it.title}\n   ${it.link}`
      );
      return `Latest Google News for "${searchTerms}":\n${lines.join('\n')}`;
    } catch {
      return null;
    }
  };

  const tryDuckDuckGo = async (): Promise<string | null> => {
    try {
      const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(cleaned)}&format=json&no_html=1&skip_disambig=1`;
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        Heading?: string;
        AbstractText?: string;
        AbstractURL?: string;
        Answer?: string;
        Definition?: string;
        DefinitionURL?: string;
      };
      const body = (data.Answer || data.AbstractText || data.Definition || '').trim();
      if (!body || body.length < 24) return null;
      const sourceUrl = (data.AbstractURL || data.DefinitionURL || '').trim();
      const heading = data.Heading ? `${data.Heading}: ` : '';
      return `${heading}${body.slice(0, 900)}${sourceUrl ? `\n\nSource: ${sourceUrl}` : ''}`;
    } catch {
      return null;
    }
  };

  const tryWikipedia = async (): Promise<string | null> => {
    const headers = { 'User-Agent': 'Nanogram-NanoAI/1.0' };
    const asksExplicitList = /\b(list|all)\b/i.test(qLower);
    const asksOrdinal = /\b(first|1st|founding|inaugural|second|2nd|third|3rd|fourth|4th|fifth|5th)\b/i.test(
      qLower
    );

    const fetchScoredExtractByTitle = async (
      title: string,
      requireOrdinalMatch: boolean
    ): Promise<string | null> => {
      const apiUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts|info&inprop=url&explaintext=1&exchars=14000&redirects=1&titles=${encodeURIComponent(
        title
      )}&format=json`;
      const res = await fetch(apiUrl, { headers, signal: AbortSignal.timeout(4500) });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        query?: {
          pages?: Record<string, { title?: string; extract?: string; fullurl?: string; missing?: string }>;
        };
      };
      const pages = Object.values(json?.query?.pages || {});
      const page = pages.find((p) => p && !p.missing && p.extract && p.extract.trim().length > 40);
      if (!page || !page.extract) return null;
      if (/may refer to:/i.test(page.extract.slice(0, 140))) return null;

      const picked = pickRelevantWikipediaSentences(rawText, page.extract);
      if (!picked) return null;
      if (
        requireOrdinalMatch &&
        asksOrdinal &&
        !/\b(first|1st|founding|inaugural|second|2nd|third|3rd|fourth|4th|fifth|5th)\b/i.test(picked)
      ) {
        return null;
      }
      const pageUrl =
        page.fullurl || `https://en.wikipedia.org/wiki/${encodeURIComponent((page.title || title).replace(/ /g, '_'))}`;
      return `${page.title || title}:\n${picked}\n\nSource: ${pageUrl}`;
    };

    try {
      const coreWithoutOrdinals = cleaned
        .replace(/\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|former|current|last)\s+/gi, '')
        .trim();

      const searchQueries = Array.from(new Set([cleaned, coreWithoutOrdinals].filter((q) => q.length >= 2)));
      const candidateTitles: string[] = [];

      for (const sq of searchQueries) {
        const fullUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
          sq
        )}&srlimit=4&format=json`;
        const fullRes = await fetch(fullUrl, { headers, signal: AbortSignal.timeout(4500) });
        if (fullRes.ok) {
          const data = (await fullRes.json()) as {
            query?: { search?: Array<{ title?: string }> };
          };
          for (const item of data?.query?.search || []) {
            if (item.title && !candidateTitles.includes(item.title)) {
              candidateTitles.push(item.title);
            }
          }
        }
        if (candidateTitles.length >= 5) break;
      }

      const prioritizedTitles = asksExplicitList
        ? candidateTitles
        : [
            ...candidateTitles.filter((t) => !/^List of\b/i.test(t)),
            ...candidateTitles.filter((t) => /^List of\b/i.test(t)),
          ];

      if (asksOrdinal) {
        for (const title of prioritizedTitles.slice(0, 4)) {
          const out = await fetchScoredExtractByTitle(title, true);
          if (out) return out;
        }
      }
      for (const title of prioritizedTitles.slice(0, 3)) {
        const out = await fetchScoredExtractByTitle(title, false);
        if (out) return out;
      }
      return null;
    } catch {
      return null;
    }
  };

  if (isOnThisDayIntent) {
    const otd = await tryOnThisDay();
    if (otd) return otd;
  }

  if (isNewsIntent) {
    const news = await tryGoogleNews();
    if (news) return news;
  }

  const [ddg, wiki] = await Promise.all([tryDuckDuckGo(), tryWikipedia()]);
  if (wiki) return wiki;
  if (ddg) return ddg;

  if (!isNewsIntent) {
    const news = await tryGoogleNews();
    if (news) return news;
  }
  return null;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function shouldAttachGoogleSearch(text: string, mode: 'fast' | 'deep'): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (/https?:\/\/\S+/i.test(lower)) return true;
  if (
    /\b(latest|news|headline|headlines|today|current|2025|2026|2027|weather|forecast|price|stock|exchange rate|ksh|usd|score|match|won|winner|election|update|trending|happening|release date|search google|google it)\b/i.test(
      lower
    )
  ) {
    return true;
  }
  if (mode === 'deep') {
    return /\b(who|what|when|where|which|how many|history|president|capital|founded)\b/i.test(lower);
  }
  return false;
}

const nanoUserQueues = new Map<number, Promise<BotDirectMessagePayload | null>>();

export interface TriggerNanoBotParams {
  viewerId: number;
  viewerMessageId: number;
  userText: string;
  mediaKind?: 'image' | 'video' | 'audio' | null;
  mediaUrl?: string | null;
  hasSharedPost?: boolean;
  sharedPostId?: number | null;
  responseMode?: 'fast' | 'deep';
}

export function triggerNanoBotReply(params: TriggerNanoBotParams): Promise<BotDirectMessagePayload | null> {
  const prev = nanoUserQueues.get(params.viewerId) ?? Promise.resolve(null);
  const task = prev
    .catch(() => null)
    .then(() => processNanoBotReply(params));
  const tracked = task.finally(() => {
    if (nanoUserQueues.get(params.viewerId) === tracked) {
      nanoUserQueues.delete(params.viewerId);
    }
  });
  nanoUserQueues.set(params.viewerId, tracked);
  return tracked;
}

async function processNanoBotReply(params: TriggerNanoBotParams): Promise<BotDirectMessagePayload | null> {
  const bot = getNanoBotUser();
  if (!bot) return null;

  const responseMode = params.responseMode === 'deep' ? 'deep' : 'fast';
  setBotTyping(bot.id, params.viewerId, true);

  try {
    const db = getDb();
    const viewer = getViewerContext(params.viewerId);
    // Always run persistent learning BEFORE crafting the reply so Nano AI learns as it progresses!
    const { learned, forgotCount } = extractAndLearnFromMessage(
      params.viewerId,
      viewer.isOwner,
      params.userText
    );

    const turnNotes = buildTurnContextNotes({
      userText: params.userText,
      learned,
      forgotCount,
      sharedPostId: params.sharedPostId,
    });

    const prevBotRow = db
      .prepare(`
        SELECT body FROM messages
        WHERE sender_id = ? AND receiver_id = ? AND unsent_at IS NULL
        ORDER BY created_at DESC LIMIT 1
      `)
      .get(bot.id, params.viewerId) as { body: string } | undefined;

    const isNanogramQuery = isNanogramSpecificQuery(params.userText);
    const localResult = generateSelfAwareLocalReply({
      viewerId: params.viewerId,
      userText: params.userText,
      lastBotText: prevBotRow?.body || '',
      mediaKind: params.mediaKind,
      hasSharedPost: params.hasSharedPost,
      learned,
      forgotCount,
      skipStaticEncyclopedia: !isNanogramQuery,
    });

    const hasUrl = /https?:\/\/\S+/i.test(params.userText);
    const wantsExplicitWebSearch = /\b(search\s+google|google\s+it|latest\s+news|today'?s\s+news|in\s+detail|deep\s+dive)\b/i.test(
      params.userText
    );

    // Instant fast-path ONLY for Nanogram-specific commands/stats/app help/owner info/math/memory commands.
    // All general knowledge, current events, Kenya news, coding, homework, and conversational queries go to Gemini with Google Search grounding.
    const isDeterministicLocalCommand =
      Boolean(learned) ||
      forgotCount > 0 ||
      isNanogramQuery ||
      /^\s*(hi|hello|hey|sasa|mambo|habari|niaje|yo|good\s+(morning|afternoon|evening))\b[!?. ]*$/i.test(
        params.userText.trim()
      ) ||
      /\b(what\s+is|calculate|solve|convert)\b[\s\d+\-*/().%]+/i.test(params.userText) &&
        /^[\s\w+\-*/().%=$,?]+$/.test(params.userText);

    if (
      !localResult.isGenericCatchAll &&
      params.mediaKind !== 'image' &&
      !hasUrl &&
      !wantsExplicitWebSearch &&
      isDeterministicLocalCommand
    ) {
      return insertBotMessage(bot.id, params.viewerId, localResult.text, params.viewerMessageId);
    }

    const ai = getGeminiClient();
    let geminiErrorMessage = '';
    if (ai) {
      try {
        const historyLimit = 12;
        const recentRows = db
          .prepare(`
            SELECT sender_id, body, media_kind
            FROM messages
            WHERE unsent_at IS NULL
              AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
            ORDER BY created_at DESC
            LIMIT ?
          `)
          .all(params.viewerId, bot.id, bot.id, params.viewerId, historyLimit) as Array<{
          sender_id: number;
          body: string;
          media_kind: string | null;
        }>;

        const history = recentRows.reverse();
        const speedDirective =
          responseMode === 'fast'
            ? '\nFAST CHAT MODE: Give a direct, accurate, well-formatted conversational answer.'
            : '';
        const systemInstruction = `${buildSelfAwareSystemPrompt(params.viewerId, turnNotes)}${speedDirective}`;
        const latestImage =
          params.mediaKind === 'image' ? loadLocalMessageImage(params.mediaUrl) : null;
        const inputSteps = buildConversationInputSteps(
          history,
          bot.id,
          params.userText,
          latestImage
        );
        const attachSearch = shouldAttachGoogleSearch(params.userText, responseMode) || !isNanogramQuery;
        const tools: Array<{ type: 'google_search' | 'url_context' }> = hasUrl
          ? [{ type: 'google_search' }, { type: 'url_context' }]
          : [{ type: 'google_search' }];

        const runGemini = async (
          model: string,
          withTools: boolean,
          thinkingLevel: 'minimal' | 'low',
          timeoutMs: number
        ) =>
          withTimeout(
            ai.interactions.create({
              model,
              system_instruction: systemInstruction,
              input: inputSteps as unknown as string,
              generation_config: { thinking_level: thinkingLevel },
              ...(withTools ? { tools } : {}),
              store: false,
            }),
            timeoutMs,
            `${model} (${thinkingLevel})`
          );

        let interaction: Awaited<ReturnType<typeof ai.interactions.create>> | null = null;
        const attempts: Array<{
          model: string;
          withTools: boolean;
          thinking: 'minimal' | 'low';
          timeoutMs: number;
        }> =
          responseMode === 'fast'
            ? [
                {
                  model: NANO_AI_MODEL,
                  withTools: attachSearch,
                  thinking: 'minimal',
                  timeoutMs: 18000,
                },
                {
                  model: NANO_AI_FALLBACK_MODEL,
                  withTools: attachSearch || hasUrl,
                  thinking: 'low',
                  timeoutMs: 16000,
                },
              ]
            : [
                {
                  model: NANO_AI_MODEL,
                  withTools: attachSearch,
                  thinking: 'low',
                  timeoutMs: 22000,
                },
                {
                  model: NANO_AI_FALLBACK_MODEL,
                  withTools: attachSearch || hasUrl,
                  thinking: 'low',
                  timeoutMs: 18000,
                },
              ];

        let lastErr: unknown = null;
        for (const attempt of attempts) {
          try {
            interaction = await runGemini(
              attempt.model,
              attempt.withTools,
              attempt.thinking,
              attempt.timeoutMs
            );
            if (interaction) break;
          } catch (attemptErr) {
            lastErr = attemptErr;
            const errInfo = extractGeminiErrorDetails(attemptErr);
            if (errInfo.isInvalidKey) {
              throw attemptErr;
            }
          }
        }

        if (!interaction && lastErr) {
          throw lastErr;
        }

        if (interaction) {
          const parsed = extractInteractionOutput(interaction);
          if (parsed.text) {
            const topSources = parsed.sources.slice(0, 3);
            const sourcesBlock =
              topSources.length > 0 && !/https?:\/\//i.test(parsed.text)
                ? `\n\nSources:\n${topSources
                    .map((s) => `• ${s.title ? `${s.title} — ` : ''}${s.url}`)
                    .join('\n')}`
                : '';
            return insertBotMessage(
              bot.id,
              params.viewerId,
              `${parsed.text}${sourcesBlock}`,
              params.viewerMessageId
            );
          }
        }
      } catch (err) {
        const details = extractGeminiErrorDetails(err);
        if (details.isInvalidKey) {
          lastFailedApiKey = getConfiguredApiKey();
          lastInvalidKeyAt = Date.now();
          lastKeyInvalidReason = 'API key needs updating in Settings > Secrets';
          geminiErrorMessage =
            'Nano AI could not connect because the Gemini API key is invalid or expired. An admin can update GEMINI_API_KEY in Settings > Secrets.';
        } else {
          geminiErrorMessage =
            'Nano AI is temporarily unavailable right now. Please try asking again in a moment.';
        }
        console.warn(
          `[Nano AI] Gemini error (${details.status || 'error'}${details.reason ? ` ${details.reason}` : ''}): ${details.message}`
        );
      }
    } else {
      geminiErrorMessage =
        'Nano AI needs a valid GEMINI_API_KEY configured by the admin in Settings > Secrets to answer live questions.';
    }

    // For Nanogram-specific or deterministic local matches, still serve the accurate local reply.
    if (!localResult.isGenericCatchAll && isNanogramQuery) {
      return insertBotMessage(bot.id, params.viewerId, localResult.text, params.viewerMessageId);
    }

    // Clean conversational error fallback — no raw Wikipedia dumps!
    return insertBotMessage(
      bot.id,
      params.viewerId,
      geminiErrorMessage || 'I ran into a hiccup answering that. Please try again in a moment.',
      params.viewerMessageId
    );
  } finally {
    setBotTyping(bot.id, params.viewerId, false);
  }
}

export async function generateCaptionWithNanoAi(params: {
  mode: 'post' | 'insight' | 'chronicle';
  topic: string;
  username: string;
  tone?: 'fun' | 'chill' | 'aesthetic' | 'bold';
}): Promise<string> {
  const tone = params.tone || 'chill';
  const ai = getGeminiClient();
  if (ai) {
    try {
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
          'You are Nano AI (@nano_ai), the creative caption writer inside Nanogram. Keep captions punchy, authentic, and ready to paste.',
        input: prompt,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });

      const output = extractInteractionOutput(interaction).text.replace(/^["']|["']$/g, '');
      if (output) return output.slice(0, 600);
    } catch {
      // fall back to built-in Nano AI caption engine
    }
  }
  return buildLocalCaption(params.topic, tone, params.mode);
}

export async function generateNoteIdeaWithNanoAi(moodHint?: string): Promise<string> {
  const ai = getGeminiClient();
  if (ai) {
    try {
      const interaction = await ai.interactions.create({
        model: NANO_AI_MODEL,
        system_instruction:
          'You are Nano AI (@nano_ai). Return ONE short 24-hour status note bubble (max 52 characters, no quotes, maybe 1 emoji).',
        input: moodHint?.trim()
          ? `Mood or topic: ${moodHint.trim()}`
          : 'Give me a fresh, relatable status note vibe for today.',
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });
      const output = extractInteractionOutput(interaction).text.replace(/^["']|["']$/g, '');
      if (output) return output.slice(0, 60);
    } catch {
      // fall back to built-in Nano AI note engine
    }
  }
  return buildLocalNoteIdea(moodHint);
}

export async function askAboutInsightWithNanoAi(params: {
  caption: string;
  authorUsername: string;
  authorDisplayName: string;
  audioTitle?: string;
  audioArtist?: string;
  mediaKind: 'image' | 'video';
  question?: string;
}): Promise<{ summary: string; answer: string }> {
  const cleanCaption = params.caption.trim();
  const cleanQuestion = (params.question || '').trim();
  const audioNote = params.audioTitle
    ? ` accompanied by "${params.audioTitle}"${params.audioArtist ? ` by ${params.audioArtist}` : ''}`
    : '';
  const fallbackSummary = cleanCaption
    ? `This ${params.mediaKind === 'video' ? 'Insight clip' : 'visual Insight'} by @${params.authorUsername} explores "${cleanCaption.slice(0, 140)}${cleanCaption.length > 140 ? '…' : ''}"${audioNote}.`
    : `A ${params.mediaKind === 'video' ? 'short-form video Insight' : 'featured Insight'} shared by ${params.authorDisplayName} (@${params.authorUsername})${audioNote} for the Nanogram community.`;

  let fallbackAnswer = fallbackSummary;
  if (cleanQuestion) {
    const qLower = cleanQuestion.toLowerCase();
    if (qLower.includes('song') || qLower.includes('music') || qLower.includes('audio') || qLower.includes('track')) {
      fallbackAnswer = params.audioTitle
        ? `The attached track on this Insight is "${params.audioTitle}"${params.audioArtist ? ` by ${params.audioArtist}` : ''}. You can remix or reuse this vibe directly from Create.`
        : `This Insight uses original creator sound rather than a separate tagged track from the Nanogram music library.`;
    } else if (qLower.includes('who') || qLower.includes('creator') || qLower.includes('author')) {
      fallbackAnswer = `This Insight was posted by ${params.authorDisplayName} (@${params.authorUsername}). Tap their handle to explore their profile, Highlights, and other Insights.`;
    } else if (qLower.includes('hashtag') || qLower.includes('tag') || qLower.includes('topic')) {
      const tags = cleanCaption.match(/#[a-zA-Z0-9_]+/g) || [];
      fallbackAnswer = tags.length > 0
        ? `Key topics & tags in this Insight: ${tags.slice(0, 6).join(', ')}.`
        : `There aren't explicit #hashtags in the caption, so Nanogram surfaces it based on community engagement and recency.`;
    } else if (qLower.includes('caption') || qLower.includes('remix') || qLower.includes('idea')) {
      fallbackAnswer = `Remix idea: Try reacting to @${params.authorUsername}'s take with your own twist — "${buildLocalCaption(cleanCaption.slice(0, 40), 'fun', 'insight')}"`;
    } else {
      fallbackAnswer = `${fallbackSummary} Ask me about the creator, attached audio, #hashtags, or remix ideas anytime!`;
    }
  }

  const ai = getGeminiClient();
  if (ai) {
    try {
      const contextLines = [
        `Creator: ${params.authorDisplayName} (@${params.authorUsername})`,
        `Format: ${params.mediaKind === 'video' ? 'Vertical Insight video' : 'Insight frame'}`,
        cleanCaption ? `Caption: "${cleanCaption}"` : 'Caption: (none)',
        params.audioTitle ? `Audio: ${params.audioTitle}${params.audioArtist ? ` · ${params.audioArtist}` : ''}` : 'Audio: original creator sound',
      ].join('\n');

      const prompt = cleanQuestion
        ? `${contextLines}\n\nUser question about this Insight: "${cleanQuestion}"\nGive a helpful, concise 1-3 sentence answer in plain text (no markdown).`
        : `${contextLines}\n\nWrite a crisp 1-2 sentence Nanogram summary explaining what this Insight is about in plain text (no markdown).`;

      const interaction = await ai.interactions.create({
        model: NANO_AI_MODEL,
        system_instruction:
          'You are Nano AI (@nano_ai), the built-in smart assistant inside Nanogram Insights. Be concise, friendly, and accurate to the provided metadata.',
        input: prompt,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });
      const text = extractInteractionOutput(interaction).text;
      if (text) {
        return cleanQuestion
          ? { summary: fallbackSummary, answer: text.slice(0, 480) }
          : { summary: text.slice(0, 280), answer: text.slice(0, 280) };
      }
    } catch {
      // fall back cleanly
    }
  }

  return { summary: fallbackSummary, answer: fallbackAnswer };
}
