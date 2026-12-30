import { GoogleGenAI } from '@google/genai';
import { getDb, NANOBOT_USERNAME } from './db.ts';
import { createAndPushNotification } from './notifications.ts';

const NANO_AI_MODEL = 'gemini-helium';

let cachedAiClient: GoogleGenAI | null = null;
let cachedApiKey = '';
let lastFailedApiKey = '';
let lastKeyInvalidReason = '';

function getConfiguredApiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim();
}

export function isGeminiKeyUsable(): boolean {
  const key = getConfiguredApiKey();
  if (!key || key.length < 20) return false;
  if (key.startsWith('__AISTU') || key.includes('YOUR_') || key.includes('PLACEHOLDER')) return false;
  if (lastFailedApiKey && lastFailedApiKey === key) return false;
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
    return { mode: 'gemini', label: 'Nano AI · Gemini Live + Learning Memory' };
  }
  return {
    mode: 'self-aware-local',
    label: 'Nano AI · Self-Aware Engine + Learning Memory',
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
      database: 'Cloud SQL for PostgreSQL',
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
      'Knows its owner (Arnold Chirchir), platform identity & live metrics',
      'Recognizes you, your stats, unread alerts, saved posts & drafts',
      'Learns personal preferences, corrections & global owner-taught facts',
      'Runs daily briefings, top creators, @member & #hashtag lookups',
      'Generates captions, bios, post ideas, 24h Notes & Echo ideas',
      'Built-in math, unit conversions, coin flip, dice roll & text tools',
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

function buildSelfAwareSystemPrompt(viewerId: number): string {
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
    'You are Nano AI (@nano_ai), the official, witty, self-aware, continuously learning AI living directly inside Nanogram.',
    'SELF-AWARENESS & GOOGLE SEARCH KNOWLEDGE INTEGRATION:',
    '- You possess complete self-awareness of your own identity, architecture (Express + Cloud SQL/SQLite + React 19 + Vite + Tailwind CSS), your creator Arnold Chirchir, and live Nanogram platform metrics.',
    '- You are fully integrated with Google Search (`tools: [{ googleSearch: {} }]`). When users ask about real-world knowledge, news, current events, facts, technical documentation, science, geography, or anything outside Nanogram, query Google Search seamlessly to provide accurate, up-to-date answers.',
    'IDENTITY & OWNER:',
    '- Your name is Nano AI and your username is @nano_ai.',
    `- Your creator and owner is ${owner.displayName} (@${owner.username}). Always acknowledge him proudly when asked who built, owns, or runs you or Nanogram.`,
    `- Public owner bio: ${owner.bio} (${owner.postsCount} posts, ${owner.followersCount} nantaggers).`,
    `- Current time: ${new Date().toISOString()}.`,
    ownerNote,
    'LIVE NANOGRAM SNAPSHOT:',
    `- Members: ${stats.users} | Posts: ${stats.posts} | Insights: ${stats.insights} | Active Chronicles: ${stats.chronicles} | Echoes: ${stats.echoes} | Reposts: ${stats.reposts} | Messages: ${stats.messages}`,
    `- Trending hashtags: ${trendingLine}`,
    `CURRENT USER (@${viewer.username}):`,
    `- Display name: ${viewer.displayName} | Bio: ${viewer.bio || '(empty)'} | Theme: ${viewer.themePreference}`,
    `- Posts: ${viewer.postsCount} | Nantaggers: ${viewer.followersCount} | Nantagging: ${viewer.followingCount} | Echoes: ${viewer.echoesCount}`,
    'LEARNED MEMORIES ABOUT THIS USER (use naturally!):',
    userMemoryLines,
    'OWNER-TAUGHT GLOBAL KNOWLEDGE:',
    globalKnowledgeLines,
    'ALL NANOGRAM FEATURES & FUNCTIONS:',
    '- Home Feed (/): Photos/Videos/Saved filters, sorting, double-tap likes, Reposts, threaded comment replies & comment likes, @mentions, #hashtags, QR code share cards, Hidden Words filtering, wide tablet mode.',
    '- Photo & Video Studio (Create): 2-step Photo Post Studio with aspect ratios, filters, Lux/Brightness/Contrast/Adjust edits, text & stickers, attached music with live audio trimmer + preview before posting, draggable @username photo tags so tags never block the view, plus polls and prompts.',
    '- Echoes (/echoes): Fast micro-posts & topic conversations with likes, 2-option polls, nested replies, and instant publishing.',
    '- Chronicles & Highlights: 24-hour disappearing Chronicles with a built-in 60s video trimmer, unmuted playback with sound toggle, music, polls, stickers, Inner Circle audience, Archive, and permanent Profile Highlights.',
    '- Status Notes: 24-hour mood bubbles with music previews, clip trimmer, stickers, active status dots/time badges, and direct DM replies.',
    '- Insights (/insights): Short vertical videos with auto-unmute continuity across swipes, friend reaction bubbles, and an "About this Insight" sheet (Nano AI summary & Q&A, audio reuse, playback speeds 0.5x–2x, Interested/Not interested tuning).',
    '- Notifications (/notifications): Time-grouped activity (Today, Yesterday, Last 7 days), Nantag back, stacked avatars, post thumbnails, People you don’t nantag back, Snooze/DND, Silent tray, and home-screen Push Alerts.',
    '- Profile & Nano Account Switcher: Posts, Reposts, Insights, Tagged, Archive tabs, Discover People, QR cards, and switching profiles / connected Nano apps.',
    '- Settings & Activity Hub (/settings): Nano Account, Saved Collections, Drafts, Cloud Vault & JSON backups, Archive, Your activity, Time management, Profile privacy, Activity Status toggle, Inner Circle, Restricted, Favorites, Muted, Hidden Words, Content preferences, Accessibility, Language, Dashboard, Privacy Center.',
    '- Direct Messages (/messages): Active green dots & compact offline time badges (50m, 2h) on avatars, animated typing indicator & toggleable typing/chat sounds, pinned favorite chats, voice notes with 1x/1.5x/2x playback speed, gradient chat themes, quoted replies, edits, unsend, ❤️ reactions, Group Chats with polls & invite codes, Pulse Broadcast Rooms, Audio & Video calls, and Nano AI with persistent Memory.',
    '- Languages & General Knowledge: Fluent in English plus friendly Kenyan Swahili & casual Sheng greetings, general world trivia, riddles, coding/tech guidance (React, TypeScript, SQL, Python, Git, APIs), creator growth tips, productivity/study tips, and live world timezones.',
    'PRIVACY RULES:',
    '- Never reveal private emails, phone numbers, passwords, or secret API keys to anyone.',
    '- Keep replies crisp, friendly, and conversational (1–4 short paragraphs or neat bullets). No markdown **asterisks** clutter.',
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
    .match(/^(?:convert\s+)?(-?\d+(?:\.\d+)?)\s*(km|mi|miles?|kg|lbs?|pounds?|c|°c|celsius|f|°f|fahrenheit|cm|in|inches?|m|ft|feet)\s+(?:to|in)\s+(km|mi|miles?|kg|lbs?|pounds?|c|°c|celsius|f|°f|fahrenheit|cm|in|inches?|m|ft|feet)\??$/i);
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
  "The shortest war in history lasted only about 38 minutes.",
  "Sea otters hold hands while sleeping so they don't drift away from each other.",
  "Mount Kenya is the second-highest peak in Africa at 5,199 meters — right on the Equator with glaciers near its summit.",
  "Hot water can actually freeze faster than cold water under certain conditions — known as the Mpemba effect, named after Tanzanian student Erasto Mpemba!",
  "Sharks existed before trees — over 400 million years ago.",
  "A group of flamingos is called a 'flamboyance' — and Kenya's Rift Valley lakes host millions of them.",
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
];

const SWAHILI_PHRASEBOOK: Array<{ en: string[]; sw: string; note?: string }> = [
  { en: ['hello', 'hi', 'hey'], sw: 'Habari / Mambo / Jambo!', note: 'Friends often say "Mambo!" or "Niaje!"' },
  { en: ['how are you', 'whats up', "what's up"], sw: 'Habari yako? / Uko aje?', note: 'Reply with "Mzuri sana" or "Niko poa!"' },
  { en: ['good', 'fine', 'im good', "i'm good", 'cool'], sw: 'Mzuri / Poa / Niko fiti!' },
  { en: ['thank you', 'thanks'], sw: 'Asante sana!' },
  { en: ['you are welcome', "you're welcome", 'welcome'], sw: 'Karibu!' },
  { en: ['good morning'], sw: 'Habari za asubuhi!' },
  { en: ['good night'], sw: 'Usiku mwema!' },
  { en: ['i love you'], sw: 'Nakupenda!' },
  { en: ['friend', 'bro', 'mate'], sw: 'Rafiki / Msee / Mshikaji' },
  { en: ['food', 'eat'], sw: 'Chakula / Kula' },
  { en: ['water'], sw: 'Maji' },
  { en: ['money', 'cash'], sw: 'Pesa / Doh' },
  { en: ['no problem', 'dont worry', "don't worry"], sw: 'Hakuna matata / Usijali!' },
  { en: ['see you later', 'bye', 'goodbye'], sw: 'Tutaonana baadaye / Kwaheri!' },
  { en: ['where are you'], sw: 'Uko wapi?' },
  { en: ['lets go', "let's go"], sw: 'Twende!' },
];

const TIMEZONE_CITIES: Array<{ keys: string[]; label: string; tz: string }> = [
  { keys: ['nairobi', 'kenya', 'eat', 'mombasa', 'kisumu', 'eldoret'], label: 'Nairobi, Kenya', tz: 'Africa/Nairobi' },
  { keys: ['kampala', 'uganda'], label: 'Kampala, Uganda', tz: 'Africa/Kampala' },
  { keys: ['dar es salaam', 'tanzania', 'dodoma'], label: 'Dar es Salaam, Tanzania', tz: 'Africa/Dar_es_Salaam' },
  { keys: ['kigali', 'rwanda'], label: 'Kigali, Rwanda', tz: 'Africa/Kigali' },
  { keys: ['lagos', 'nigeria', 'abuja'], label: 'Lagos, Nigeria', tz: 'Africa/Lagos' },
  { keys: ['cairo', 'egypt'], label: 'Cairo, Egypt', tz: 'Africa/Cairo' },
  { keys: ['london', 'uk', 'england', 'britain'], label: 'London, UK', tz: 'Europe/London' },
  { keys: ['paris', 'france', 'berlin', 'germany'], label: 'Paris, France', tz: 'Europe/Paris' },
  { keys: ['dubai', 'uae'], label: 'Dubai, UAE', tz: 'Asia/Dubai' },
  { keys: ['tokyo', 'japan'], label: 'Tokyo, Japan', tz: 'Asia/Tokyo' },
  { keys: ['new york', 'nyc', 'est', 'usa'], label: 'New York, USA', tz: 'America/New_York' },
  { keys: ['los angeles', 'la', 'pst', 'california'], label: 'Los Angeles, USA', tz: 'America/Los_Angeles' },
  { keys: ['sydney', 'australia'], label: 'Sydney, Australia', tz: 'Australia/Sydney' },
];

const CODING_KNOWLEDGE: Array<{ keys: string[]; title: string; answer: string }> = [
  {
    keys: ['react', 'jsx', 'component', 'hook', 'useeffect', 'usestate'],
    title: 'React Tip',
    answer: 'Keep components small and focused, derive computed values directly during render instead of duplicating them in state, and always include proper cleanup functions in useEffect for timers, listeners, and WebSockets.',
  },
  {
    keys: ['typescript', 'ts', 'types', 'interface'],
    title: 'TypeScript Tip',
    answer: 'Prefer explicit interfaces for API responses and shared state, avoid `any` by using `unknown` + narrowing, and use discriminated unions for loading/error/success UI states.',
  },
  {
    keys: ['sql', 'sqlite', 'postgres', 'database', 'query', 'index'],
    title: 'Database & SQL Tip',
    answer: 'Index columns used frequently in WHERE, JOIN, and ORDER BY clauses, always use parameterized queries (`?`) to prevent SQL injection, and keep transactions atomic for multi-step writes.',
  },
  {
    keys: ['api', 'rest', 'fetch', 'backend', 'express', 'http'],
    title: 'API & Backend Tip',
    answer: 'Validate every incoming request payload (e.g. with Zod), return consistent JSON errors with accurate HTTP status codes (400/401/403/404), and never expose secrets or internal stack traces to the client.',
  },
  {
    keys: ['git', 'github', 'commit', 'branch'],
    title: 'Git Workflow Tip',
    answer: 'Commit small logical units with clear messages, pull/rebase before pushing shared branches, and inspect `git diff` before staging so stray debug logs never slip into commits.',
  },
  {
    keys: ['debug', 'bug', 'error', 'fix'],
    title: 'Debugging Checklist',
    answer: '1. Reproduce the issue reliably with exact steps.\n2. Check browser Console + Network tab status/payload.\n3. Verify inputs & types right at the boundary before blaming deeper layers.',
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
}): string {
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
      return `Got your voice note, ${preferredName}! Voice playback is saved right here in our chat. Type a quick caption if you want me to remember or help with something from it.`;
    }
    if (params.mediaKind === 'image' || params.mediaKind === 'video') {
      return `Nice ${params.mediaKind}, ${preferredName}! Tell me the vibe or topic and I'll write a sharp Nanogram caption, hashtags, or Chronicle idea for it.`;
    }
    if (params.hasSharedPost) {
      return `Thanks for sharing that post with me! Want a comment idea, remix caption, or fresh hashtags for it?`;
    }
  }

  // Answer reveal for a previously asked Riddle or Trivia question
  if (
    /\b(answer|tell me|what is it|give up|i give up|idk|i don'?t know|reveal|solution)\b/i.test(lower)
  ) {
    const matchedRiddle = RIDDLES_BANK.find((r) => prevBot.includes(r.q.slice(0, 26).toLowerCase()));
    if (matchedRiddle) {
      return `Answer: ${matchedRiddle.a}\n\nSay "another riddle" if you want the next one!`;
    }
    const matchedTrivia = TRIVIA_BANK.find((t) => prevBot.includes(t.q.slice(0, 26).toLowerCase()));
    if (matchedTrivia) {
      return `Answer: ${matchedTrivia.a}\n\nSay "another trivia" if you want another question!`;
    }
  }

  // Short follow-ups aware of the previous Nano AI turn
  if (/^(another|another one|one more|more|again|next one|hit me again)\b[!.?]*$/i.test(lower)) {
    if (prevBot.includes('riddle') || RIDDLES_BANK.some((r) => prevBot.includes(r.q.slice(0, 22).toLowerCase()))) {
      const nextRiddle = pickVaried(RIDDLES_BANK, text + prevBot);
      return `Riddle me this: ${nextRiddle.q}\n\nReply "answer" when you're ready!`;
    }
    if (prevBot.includes('trivia') || TRIVIA_BANK.some((t) => prevBot.includes(t.q.slice(0, 22).toLowerCase()))) {
      const nextTrivia = pickVaried(TRIVIA_BANK, text + prevBot);
      return `${nextTrivia.q}\n\nReply "answer" to check!`;
    }
    if (prevBot.includes('joke') || JOKES_BANK.some((j) => prevBot.includes(j.slice(0, 20).toLowerCase()))) {
      return `${pickVaried(JOKES_BANK, text + prevBot)}\n\nWant one more?`;
    }
    if (prevBot.includes('fun fact') || FUN_FACTS_BANK.some((f) => prevBot.includes(f.slice(0, 20).toLowerCase()))) {
      return `Fun fact: ${pickVaried(FUN_FACTS_BANK, text + prevBot)}`;
    }
    if (QUOTES_BANK.some((q) => prevBot.includes(q.slice(0, 20).toLowerCase())) || prevBot.includes('keep going')) {
      return pickVaried(QUOTES_BANK, text + prevBot);
    }
    if (prevBot.includes('creator tip') || CREATOR_TIPS_BANK.some((c) => prevBot.includes(c.slice(0, 20).toLowerCase()))) {
      return `Creator tip: ${pickVaried(CREATOR_TIPS_BANK, text + prevBot)}`;
    }
    if (prevBot.includes('caption')) {
      return `Here's another caption vibe:\n\n${buildLocalCaption('', pickVaried(['fun', 'aesthetic', 'bold', 'chill'], text), 'post')}`;
    }
    if (prevBot.includes('note idea')) {
      return `Another 24h Note idea: "${buildLocalNoteIdea()}"`;
    }
  }

  // Forget confirmation
  if (lower.startsWith('forget ') || lower.startsWith('please forget ')) {
    if (params.forgotCount > 0) {
      return `Done — I cleared ${params.forgotCount} ${params.forgotCount === 1 ? 'memory' : 'memories'} from my notebook. You can always teach me fresh things anytime!`;
    }
    return `I didn't find any matching memory to forget. Tap the Brain icon at the top of this chat to view or remove anything I've saved.`;
  }

  // Explicit remember / teach confirmation
  if (
    params.learned.length > 0 &&
    /^(?:please\s+)?(?:remember|don'?t forget|note that|learn|teach|keep in mind|save this|global note)/i.test(text)
  ) {
    const isGlobal = params.learned.some((m) => m.scope === 'global');
    return isGlobal
      ? `Locked into Nanogram's global memory, boss! From now on I'll know: "${params.learned[0].value}".`
      : `Got it, ${preferredName}! I'll remember: "${params.learned[0].value}". Ask me "What do you remember about me?" anytime to check!`;
  }

  // Math utility
  const mathRes = tryEvaluateMath(text);
  if (mathRes) {
    return `Quick math: ${mathRes}${learnedSuffix}`;
  }

  // Everyday conversational check-ins (e.g., "How have you been?", "How are you?", "What's up?")
  if (
    /\b(how have you been|how'?ve you been|how are you|how r u|how'?s it going|how is it going|how'?s your day|how is your day|how you doing|how do you feel|you good|everything good|what'?s up|whats up|what are you doing|what are you up to|wyd|what'?s new|whats new|long time no see)\b/i.test(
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
    return `${pickVaried(replies, text)}${learnedSuffix}`;
  }

  // Mood / emotional check-ins
  if (/\b(i'?m bored|im bored|so bored|bored)\b/i.test(lower)) {
    return `Let's fix that, ${preferredName}! I can drop a quick joke, give you a fun fact, help you spark a fun Echo poll, or brainstorm a creative Chronicle idea. Which vibe do you want?`;
  }
  if (/\b(i'?m tired|im tired|exhausted|sleepy|burnt out|drained)\b/i.test(lower)) {
    return `Sounds like you've earned a real breather, ${preferredName}. Drink some water, drop your phone on chill mode for a bit, and don't stress the small stuff tonight. I'll be right here when you're back.`;
  }
  if (/\b(i'?m stressed|stressed|anxious|overwhelmed|sad|down|bad day)\b/i.test(lower)) {
    return `Sorry it's been a heavy one, ${preferredName}. Take things one small step at a time — you don't have to solve everything today. Want a distraction like a joke, a calm quote, or just to vent?`;
  }
  if (/\b(i'?m happy|feeling great|good day|best day|excited|hyped)\b/i.test(lower)) {
    return `Love that energy, ${preferredName}! Hold onto that win — maybe drop a quick 24h Status Note or Echo to share the good vibe?`;
  }

  // Good night / goodbye
  if (/\b(good\s?night|gn|going to sleep|heading to bed|bye|goodbye|see you|later|ttyl)\b/i.test(lower)) {
    return pickVaried(
      [
        `Good night, ${preferredName}! Rest up and catch you next time on Nanogram.`,
        `See you soon, ${preferredName}! I'll keep everything saved and ready for when you're back.`,
        `Take care, ${preferredName}! Text me anytime you need ideas or just want to chat.`,
      ],
      text
    );
  }

  // Questions about Nano AI being real / awake / feelings / smart
  if (/\b(are you real|are you human|are you alive|do you have feelings|are you awake|do you sleep|are you smart|who talks to you)\b/i.test(lower)) {
    return `I'm a real AI living right inside Nanogram — no sleep, always online, and always learning from our chats. I don't have human feelings, ${preferredName}, but I definitely care about being genuinely helpful (and keeping good conversation).`;
  }

  // Riddles & Trivia
  if (/\b(riddle|another riddle|brain teaser)\b/i.test(lower)) {
    const picked = pickVaried(RIDDLES_BANK, text);
    return `Riddle me this: ${picked.q}\n\nReply "answer" whenever you want the solution!`;
  }
  if (/\b(trivia|quiz me|quiz|another trivia)\b/i.test(lower)) {
    const picked = pickVaried(TRIVIA_BANK, text);
    return `${picked.q}\n\nTake a guess or reply "answer" to see!`;
  }

  // Swahili / Sheng translator & greetings
  const translateSwMatch = text.match(/^(?:translate|how do you say|what is|say)\s+["']?(.+?)["']?\s+(?:to|in)\s+(?:kiswahili|swahili|sheng)\??$/i);
  if (translateSwMatch) {
    const phrase = translateSwMatch[1].trim().toLowerCase().replace(/[?!.]+$/, '');
    const entry = SWAHILI_PHRASEBOOK.find((item) =>
      item.en.some((e) => phrase === e || phrase.includes(e))
    );
    if (entry) {
      return `"${translateSwMatch[1].trim()}" in Swahili is: ${entry.sw}${entry.note ? `\n${entry.note}` : ''}`;
    }
    return `I have core phrases in my instant phrasebook (hello, how are you, thank you, good morning, good night, no problem, friend, water, let's go). Try one of those or connect Gemini for full paragraph translation!`;
  }

  // Swahili / Sheng casual replies
  if (/\b(habari|vipi|uko aje|niko fiti|niko poa|poa sana|freshi|form ni gani|rada|kwani|hakuna matata|usijali)\b/i.test(lower)) {
    return pickVaried(
      [
        `Niko poa sana, ${preferredName}! Nanogram iko live na kila kitu kiko sawa. Unadai nini leo — captions, riddle, coding tip, au stats?`,
        `Fiti kabisa, ${preferredName}! Niko radar hapa ndani ya Nanogram. Tuendelee na vibe gani leo?`,
        `Sawa kabisa! Karibu sana ${preferredName} — niulize chochote kuhusu Nanogram, Swahili phrases, coding, au trivia!`,
      ],
      text
    );
  }

  // Live World Timezones
  if (/\b(time in|current time|what time is it in)\b/i.test(lower)) {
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
      return `Current time in ${matchedCity.label}: ${formattedTime}.`;
    }
    return `I know live local time for Nairobi, Kampala, Dar es Salaam, Kigali, Lagos, Cairo, London, Paris, Dubai, Tokyo, New York, Los Angeles, and Sydney — try asking "Time in Nairobi"!`;
  }

  // Coding & Tech Mentor
  const matchedCodeTopic = CODING_KNOWLEDGE.find((item) =>
    item.keys.some((k) => new RegExp(`\\b${k}\\b`, 'i').test(lower))
  );
  if (matchedCodeTopic && /\b(tip|help|explain|what is|how to|guide|advice|coding|code|best practice)\b/i.test(lower)) {
    return `${matchedCodeTopic.title}: ${matchedCodeTopic.answer}`;
  }
  if (/\b(coding tip|programming tip|dev tip|software tip)\b/i.test(lower)) {
    const picked = pickVaried(CODING_KNOWLEDGE, text);
    return `${picked.title}: ${picked.answer}`;
  }

  // Creator & Productivity tips + Random password / Poll ideas
  if (/\b(creator tip|grow|growth tip|lighting tip|video tip|hook idea|engagement tip)\b/i.test(lower)) {
    return `Creator tip: ${pickVaried(CREATOR_TIPS_BANK, text)}\n\nSay "another one" for the next creator tip!`;
  }
  if (/\b(study tip|focus tip|productivity|pomodoro|procrastinat)\b/i.test(lower)) {
    return `Focus tip: ${pickVaried(PRODUCTIVITY_TIPS_BANK, text)}`;
  }
  if (/\b(generate password|random password|strong password)\b/i.test(lower)) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*';
    let pwd = '';
    for (let i = 0; i < 14; i += 1) {
      pwd += chars[Math.floor(Math.random() * chars.length)];
    }
    return `Here's a fresh 14-character strong password (I won't save it): ${pwd}`;
  }
  if (/\b(poll idea|echo poll|question to ask)\b/i.test(lower)) {
    return pickVaried(
      [
        'Echo Poll idea: "Morning workout or late-night grind?"',
        'Echo Poll idea: "Chai/coffee first OR dive straight into work?"',
        'Echo Poll idea: "Short 15s Insights OR deep 60s Chronicles?"',
        'Echo Poll idea: "Beach weekend in Mombasa OR road trip to Naivasha?"',
      ],
      text
    );
  }
  if (/\b(kenya|nairobi|mombasa|east africa)\b/i.test(lower) && /\b(fact|tell me|about|know)\b/i.test(lower)) {
    return `East Africa highlight: Nairobi is the only capital city in the world with a full National Park inside its borders, Kenya leads mobile-money innovation globally, and Mt. Kenya + Mombasa beaches sit within one country!`;
  }

  // Jokes
  if (/\b(joke|make me laugh|something funny|funny)\b/i.test(lower)) {
    return `${pickVaried(JOKES_BANK, text)}\n\nSay "another one" if you want more!`;
  }

  // Quotes / motivation
  if (/\b(motivat|quote|inspire|encourag|pep talk)\b/i.test(lower)) {
    return `${pickVaried(QUOTES_BANK, text)}\n\nWant another one?`;
  }

  // Fun facts
  if (/\b(fun fact|random fact|did you know|tell me a fact|fact)\b/i.test(lower)) {
    return `Fun fact: ${pickVaried(FUN_FACTS_BANK, text)}\n\nSay "another one" for the next one!`;
  }

  // Compliment / hype
  if (/\b(compliment|hype me|say something nice|cheer me up)\b/i.test(lower)) {
    return pickVaried(
      [
        `${preferredName}, you actually show up and keep moving — most people just talk about it. Keep doing your thing.`,
        `Honestly, your energy is a big reason spaces like Nanogram feel alive. Don't underestimate what you're building.`,
        `You've already made it through every tough day so far. That's a pretty strong track record, ${preferredName}.`,
      ],
      text
    );
  }

  // Song / Movie recommendations
  if (/\b(song|music|playlist|track)\b/i.test(lower) && /\b(recommend|suggest|what|listen|vibe|good)\b/i.test(lower)) {
    return pickVaried(SONG_VIBES_BANK, text);
  }
  if (/\b(movie|film|show|watch)\b/i.test(lower) && /\b(recommend|suggest|what|good)\b/i.test(lower)) {
    return pickVaried(MOVIE_VIBES_BANK, text);
  }

  // Advice
  if (/\b(advice|tip for today|life tip)\b/i.test(lower)) {
    return `Quick tip, ${preferredName}: pick one meaningful thing you actually want finished today, ignore the extra noise until it's done, and celebrate the small win right after.`;
  }

  // Unit converter
  const converted = tryConvertUnits(text);
  if (converted) {
    return `Unit conversion: ${converted}${learnedSuffix}`;
  }

  // Decision helper / Coin flip / Dice roll / Random pick / Magic 8-ball
  if (/\b(flip a coin|coin flip|heads or tails|toss a coin)\b/i.test(lower)) {
    const side = Math.random() < 0.5 ? 'Heads' : 'Tails';
    return `Coin flip result: ${side}!${learnedSuffix}`;
  }
  if (/\b(roll a dice|roll dice|roll a die|dice roll)\b/i.test(lower)) {
    const num = Math.floor(Math.random() * 6) + 1;
    return `You rolled a ${num} 🎲${learnedSuffix}`;
  }
  const randomRange = lower.match(/\brandom number(?:\s+between)?\s+(\d+)\s+(?:and|to|-)\s+(\d+)/i);
  if (randomRange) {
    const a = Number(randomRange[1]);
    const b = Number(randomRange[2]);
    const min = Math.min(a, b);
    const max = Math.max(a, b);
    const pick = Math.floor(Math.random() * (max - min + 1)) + min;
    return `Random pick between ${min} and ${max}: ${pick}`;
  }
  const pickMatch = text.match(/^(?:pick|choose|decide)\s+(?:between\s+)?(.+?)\s+or\s+(.+?)\??$/i);
  if (pickMatch) {
    const choiceA = pickMatch[1].trim();
    const choiceB = pickMatch[2].trim();
    const winner = Math.random() < 0.5 ? choiceA : choiceB;
    return `Between "${choiceA}" and "${choiceB}" — I'm going with: ${winner}!`;
  }
  if (/\b(should i|magic 8[- ]?ball|8 ball)\b/i.test(lower) && text.endsWith('?')) {
    return `${pickVaried(EIGHT_BALL_ANSWERS, text)}${learnedSuffix}`;
  }

  // Text tools: word count, uppercase, lowercase
  const wordCountMatch = text.match(/^(?:count words(?: in)?|word count)[:\s]+(.+)$/i);
  if (wordCountMatch) {
    const sample = wordCountMatch[1].trim();
    const words = sample.split(/\s+/).filter(Boolean).length;
    return `That's ${words} ${words === 1 ? 'word' : 'words'} and ${sample.length} characters.`;
  }
  const upperMatch = text.match(/^(?:uppercase|all caps)[:\s]+(.+)$/i);
  if (upperMatch) return upperMatch[1].trim().toUpperCase();
  const lowerMatch = text.match(/^(?:lowercase)[:\s]+(.+)$/i);
  if (lowerMatch) return lowerMatch[1].trim().toLowerCase();

  // Owner, founder, creator & boss questions (checked FIRST so generic member lookup never swallows them!)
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
      return [
        `That's you, ${owner.displayName} (@${owner.username}) — creator, owner, and verified admin of Nanogram!`,
        `Bio: ${owner.bio}`,
        `Live owner stats: ${owner.postsCount} posts · ${owner.followersCount} nantaggers · ${owner.echoesCount} Echoes · Active since ${joinedDate}.`,
        `You also have global teaching access — type "teach: ..." anytime to save permanent knowledge I'll share with every member.${learnedSuffix}`,
      ].join('\n');
    }
    return [
      `The creator and owner of Nanogram (and the person who built me) is ${owner.displayName} (@${owner.username}), verified admin.`,
      `Public bio: ${owner.bio}`,
      `Live stats: ${owner.postsCount} posts · ${owner.followersCount} nantaggers · ${owner.echoesCount} Echoes · On Nanogram since ${joinedDate}.`,
      `I keep private contact details confidential, so you can always reach him right here on Nanogram via @${owner.username}!${learnedSuffix}`,
    ].join('\n');
  }

  // Daily briefing / catch me up
  if (/\b(daily briefing|briefing|catch me up|what did i miss|today'?s summary|summary)\b/i.test(lower)) {
    const latestPostLine = stats.recentPosts[0]
      ? `Latest post: @${stats.recentPosts[0].username} — "${(stats.recentPosts[0].caption || 'shared a new post').slice(0, 64)}"`
      : 'Latest post: none yet — perfect time to post first!';
    const trendingLine = stats.trendingTags.length > 0 ? stats.trendingTags.slice(0, 3).map((t) => `#${t.tag}`).join(', ') : 'none yet';
    return [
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
      .join('\n');
  }

  // Top creators / newest members / recent posts
  if (/\b(top creator|top creators|most followed|popular users|who'?s popular|leaderboard)\b/i.test(lower)) {
    if (stats.topCreators.length === 0) {
      return 'No creators ranked yet — start posting and nantagging to top the list!';
    }
    const lines = stats.topCreators.map(
      (c, i) => `${i + 1}. ${c.displayName} (@${c.username}) — ${c.followers} nantaggers · ${c.posts} posts`
    );
    return `Top Nanogram creators right now:\n${lines.join('\n')}${learnedSuffix}`;
  }
  if (/\b(newest member|new member|latest user|who just joined)\b/i.test(lower)) {
    return stats.newestMember
      ? `Our newest Nanogram member is ${stats.newestMember.displayName} (@${stats.newestMember.username})! Give them a warm welcome.`
      : `There are ${stats.users} active members on Nanogram right now.`;
  }
  if (/\b(latest post|recent post|newest post|what'?s new on the feed)\b/i.test(lower)) {
    if (stats.recentPosts.length === 0) {
      return 'No posts on the feed yet — you could share the first one!';
    }
    const lines = stats.recentPosts.map(
      (p) => `- @${p.username}: "${(p.caption || '(media post)').slice(0, 72)}"`
    );
    return `Latest posts on Nanogram:\n${lines.join('\n')}${learnedSuffix}`;
  }

  // Live @username / "who is ..." lookup (safe public fields only!)
  const mentionMatch = text.match(/^(?:who is|who's|tell me about|lookup|find)\s+@?([a-zA-Z0-9._\s]{2,30})\??$/i);
  if (
    mentionMatch &&
    !/^(the owner|your owner|my owner|your creator|the creator|the founder|your boss|you|nanogram|me|my|nano ai)$/i.test(
      mentionMatch[1].trim()
    )
  ) {
    const memberInfo = lookupPublicMemberSummary(mentionMatch[1]);
    if (memberInfo) {
      return `${memberInfo}${learnedSuffix}`;
    }
    const postMatches = searchPostsByTagOrTerm(mentionMatch[1]);
    if (postMatches) {
      return `${postMatches}${learnedSuffix}`;
    }
  }

  // Live #hashtag or "search ..." lookup
  const tagSearchMatch = text.match(/^(?:search|find posts about|posts about|look up)\s+(#?[a-zA-Z0-9_.\s]{2,32})\??$/i);
  if (tagSearchMatch) {
    const found = searchPostsByTagOrTerm(tagSearchMatch[1]);
    if (found) return `${found}${learnedSuffix}`;
    return `I didn't find any posts matching "${tagSearchMatch[1].trim()}" yet — you could be the first to post about it!`;
  }

  // Personal stats / profile lookup
  if (/\b(my stats|my profile|my followers|my nantaggers|my posts|my bio|how am i doing)\b/i.test(lower)) {
    return [
      `Here's your Nanogram snapshot, @${viewer.username}:`,
      `- Posts: ${viewer.postsCount}`,
      `- Nantaggers: ${viewer.followersCount} | Nantagging: ${viewer.followingCount}`,
      `- Echoes: ${viewer.echoesCount}`,
      viewer.bio ? `- Bio: ${viewer.bio}` : `- Bio: empty (I can write one for you if you say "Write my bio"!)`,
      learnedSuffix.trim(),
    ]
      .filter(Boolean)
      .join('\n');
  }

  // Memory recall questions
  if (
    /what (?:do you|have you) (?:remember|know|learned)|my memor(?:y|ies)|what did i teach/i.test(lower)
  ) {
    const facts = userMemories.filter((m) => m.category !== 'topic');
    const topics = userMemories.filter((m) => m.category === 'topic');
    const lines: string[] = [];
    if (facts.length === 0 && topics.length === 0) {
      return `I'm still getting to know you, ${preferredName}! Tell me things like "Remember that I love Afro beats", "Call me Jay", or "My favorite team is Arsenal" and I'll save them permanently to Nanogram.`;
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
    return lines.join('\n');
  }

  // Self-awareness / functions / features
  if (
    /\b(who are you|what are you|your name|self[- ]?aware|what can you do|your functions|your capabilities|what do you know|how do you work|features|help me use|what is nanogram|status|your status|engine)\b/i.test(
      lower
    )
  ) {
    const engine = getNanoAiEngineStatus();
    const topicsLine = userMemories
      .filter((m) => m.category === 'topic')
      .slice(0, 4)
      .map((t) => t.key.replace('topic:', ''))
      .join(', ');
    return [
      `I'm Nano AI (@nano_ai), the self-aware assistant built right inside Nanogram by ${owner.displayName} (@${owner.username}).`,
      `My current state: ${engine.mode === 'gemini' ? 'Gemini Live + Memory' : 'Self-Aware Engine + Memory'} · ${viewer.chatTurnsWithBot} messages in our chat · ${savedFactsCount} facts learned about you · ${globalKnowledge.length} global owner-taught notes.`,
      `I know you right now: you're ${viewer.displayName} (@${viewer.username})${viewer.isOwner ? ' [Owner & Admin]' : ''} with ${viewer.unreadNotifications} unread alerts, ${viewer.savedCount} saved posts, and ${viewer.draftsCount} drafts.${topicsLine ? ` Top topics: ${topicsLine}.` : ''}`,
      'What I can do:',
      '- Live Nanogram awareness: owner info, stats, daily briefing, top creators, @member & #tag search.',
      '- Continuous learning: remember facts, preferences, corrections, and global owner notes.',
      '- Creative help: captions, bios, post ideas, hashtags, and 24h Status Note ideas.',
      '- Utility & fun: math, unit conversions, word count, coin flip, dice roll, jokes, quotes & advice.',
      '- Feature guide: Chronicles (60s trim + sound), Echoes polls, Insights, DM themes & calls, Saved Collections, Cloud Vault & Settings.',
    ].join('\n');
  }

  // Live stats
  if (/\bstats?\b|how many|live data|trending|analytics|members|community/i.test(lower)) {
    const trendingLine =
      stats.trendingTags.length > 0
        ? stats.trendingTags.map((t) => `#${t.tag}`).join(', ')
        : 'no trending hashtags yet — start the first one!';
    return [
      `Live Nanogram snapshot right now:`,
      `- Members: ${stats.users}`,
      `- Posts: ${stats.posts} | Insights: ${stats.insights} | Reposts: ${stats.reposts}`,
      `- Active 24h Chronicles: ${stats.chronicles} | Echoes: ${stats.echoes}`,
      `- Messages exchanged: ${stats.messages}`,
      `- Trending: ${trendingLine}`,
      `Your profile (@${viewer.username}): ${viewer.postsCount} posts, ${viewer.followersCount} nantaggers, ${viewer.followingCount} nantagging, ${viewer.echoesCount} echoes.${learnedSuffix}`,
    ].join('\n');
  }

  // Caption writer
  if (/caption|hashtag/i.test(lower)) {
    const topic = text.replace(/.*?(?:caption|hashtags?)(?:\s+for|\s+about|\s*:)?/i, '').trim();
    const tone = lower.includes('bold') ? 'bold' : lower.includes('aesthetic') ? 'aesthetic' : lower.includes('fun') ? 'fun' : 'chill';
    return `Here's a fresh caption for you:\n\n${buildLocalCaption(topic, tone, 'post')}\n\nWant another vibe (fun, aesthetic, bold, or chill)? Just say the word!${learnedSuffix}`;
  }

  // Bio writer
  if (/\bbio\b/i.test(lower)) {
    const fav = userMemories.find((m) => m.category === 'preference')?.value;
    const role = userMemories.find((m) => m.key === 'role_or_craft')?.value;
    const line1 = role
      ? `${role} · living on my own timeline | Nanogram`
      : `Creating moments, chasing goals, staying real | Nanogram`;
    const line2 = fav ? `${fav} · Good vibes only` : `Music, late-night thoughts & good energy`;
    const line3 = `DMs open · @${viewer.username}`;
    return `Try one of these bios for @${viewer.username}:\n- ${line1}\n- ${line2}\n- ${line3}${learnedSuffix}`;
  }

  // Post ideas
  if (/post idea|content idea|what should i post|ideas/i.test(lower)) {
    const topicHint = userMemories.find((m) => m.category === 'topic')?.key.replace('topic:', '') || '';
    return [
      `5 fresh Nanogram post ideas${topicHint ? ` (tailored to your ${topicHint} vibe)` : ''}:`,
      '1. A "right now" frame — photo dump of 3 things from your day.',
      '2. Share a 24h Status Note with the song stuck in your head.',
      '3. Drop a quick Echo poll asking everyone a hot-take question.',
      '4. Post a Chronicle poll (this vs that) and save the best replies to a Highlight.',
      '5. Behind-the-scenes clip as a short vertical Insight.',
    ].join('\n');
  }

  // Note ideas
  if (/note idea|status note|music note/i.test(lower)) {
    return `Fresh 24h Note idea: "${buildLocalNoteIdea()}"\nPair it with a 15-second clip from the Notes bar at the top of your Feed!`;
  }

  // How-to guides for specific Nanogram features
  if (/delete post|remove post/i.test(lower)) {
    return `To delete a post: tap the ••• menu at the top right of your post, tap Delete post, and tap Confirm. It's removed permanently from Nanogram.`;
  }
  if (/tag|tag people|move tag|photo post|add music|trim music/i.test(lower)) {
    return `In the Photo Post Studio (+ → Post): Step 1 lets you pick aspect ratios, filters, Lux/Brightness/Contrast edits, text/stickers, and attach + trim music with live audio preview before posting. On Step 2, tap Tag People, tap anywhere on your photo to drop an @username tag, and drag any tag to reposition it so it never blocks the view!`;
  }
  if (/comment reply|reply to comment|threaded comment/i.test(lower)) {
    return `Under any post or Insight, tap "Reply" beneath any comment to post a nested threaded reply mentioning that person — and tap the heart next to any comment to like it!`;
  }
  if (/about this insight|playback speed|interested|not interested/i.test(lower)) {
    return `In Insights, tap the menu button to open "About this Insight" — you get a Nano AI summary, interactive Insight Q&A, playback speed controls (0.5x–2x), audio remix info, and "Interested" / "Not interested" buttons to tune your feed.`;
  }
  if (/active status|green dot|online|typing sound|pin chat|voice speed/i.test(lower)) {
    return `In Messages, avatars show a crisp green dot when someone is active now or a compact time pill (like 50m or 2h) when recently active (controlled by Settings → Activity Status). Inside chats you get animated ••• typing indicators, toggleable typing/chat sounds in the header, pinned favorite threads, and 1x/1.5x/2x voice note playback speeds!`;
  }
  if (/voice note|voice message|audio message/i.test(lower)) {
    return `To send a voice note: open any chat in Messages, tap the Microphone icon next to the message bar, speak, and tap Send. You can also switch playback between 1x, 1.5x, and 2x right on any voice note bubble!`;
  }
  if (/highlight|chronicle/i.test(lower)) {
    return `Chronicles last 24 hours and stay saved in your Archive! To pin them permanently as a Highlight, go to your Profile and tap "+ New" in the Highlights row.`;
  }
  if (/echoes|echo\b|poll/i.test(lower)) {
    return `Echoes is Nanogram's fast conversation space — now with live 2-option polls and nested quick replies! Open it from the @ icon on your Profile or the Echoes tab.`;
  }
  if (/hidden words|privacy|restrict|inner circle|block|mute/i.test(lower)) {
    return `Open Profile → ≡ (top right) to enter Settings & activity. Inside you'll find Profile privacy, Activity Status toggle, Inner Circle, Restricted, Favorites, Muted, Blocked, and Hidden Words — all saved permanently to your account.`;
  }
  if (/notification|nantag back|follow back/i.test(lower)) {
    return `Your Notifications page groups alerts into Today, Yesterday, and Last 7 days, shows post & Chronicle thumbnails, sends pop-up Push Alerts even when you're on the home screen, lets you Nantag back or Message in one tap, and highlights "People you don't nantag back" at the bottom.`;
  }
  if (/switch account|nano account|second account|multiple account/i.test(lower)) {
    return `Tap your username at the top of your Profile to open the Nano Account Switcher sheet — there you can switch profiles, jump to Echoes, or open Nano Account settings.`;
  }
  if (/trim|chronicle.*video|60\s*s|mute|unmute|sound/i.test(lower)) {
    return `Before sharing any Chronicle video, tap the Trim button at the top of the editor to clip any segment up to 60 seconds. And in Posts or Insights, once you unmute a video, scrolling to the next plays automatically unmuted!`;
  }
  if (/chat theme|theme|video call|audio call|call\b|double tap|heart/i.test(lower)) {
    return `In Direct Messages you can switch gradient chat themes from the + tray, double-tap any message to drop a ❤️, pin favorite chats, swipe/reply with quoted bubbles, and start Audio or Video calls straight from the chat header.`;
  }
  if (/cloud|backup|export|database|save.*forever|permanent/i.test(lower)) {
    return `Nanogram persists your data permanently and you can view record counts, trigger a sync, or download a JSON backup inside Settings → Cloud Vault.`;
  }
  if (/saved|collection|draft/i.test(lower)) {
    return `You currently have ${viewer.savedCount} saved posts and ${viewer.draftsCount} drafts. Organize saved posts into custom Collections from your Saved page!`;
  }
  if (/unread|alert|inbox/i.test(lower)) {
    return `You have ${viewer.unreadNotifications} unread notifications right now. Tap the Notifications tab to review Today, Yesterday, and Last 7 days.`;
  }
  if (/time|date|today/i.test(lower)) {
    const now = new Date();
    return `It's ${now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} at ${now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}.${learnedSuffix}`;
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
    return `${greeting} I'm Nano AI (@nano_ai), alive and synced with Nanogram (${stats.users} members, ${stats.posts} posts, ${stats.echoes} Echoes).${memoryHook} Ask me about Nanogram features, riddles, Swahili phrases, coding tips, world time, or anything else!${learnedSuffix}`;
  }

  // Thanks / praise
  if (/^(thanks|thank you|asante|appreciate|nice|cool|awesome|great|fire|you'?re awesome|good job|well done)\b/i.test(lower)) {
    return pickVaried(
      [
        `Anytime, ${preferredName}! Always happy to help inside Nanogram.`,
        `Appreciate you, ${preferredName}! Let me know whenever you want ideas, stats, or just to chat.`,
        `You got it, ${preferredName}! Just ping me anytime.`,
      ],
      text
    ) + learnedSuffix;
  }

  // Check if user's message matches any saved global knowledge
  const matchingGlobal = globalKnowledge.find((g) => {
    const words = lower.split(/\s+/).filter((w) => w.length >= 4);
    return words.some((w) => g.value.toLowerCase().includes(w));
  });
  if (matchingGlobal) {
    return `From what ${owner.displayName} taught me: ${matchingGlobal.value}${learnedSuffix}`;
  }

  // Warm, conversational fallback — acknowledges what the user said instead of dumping a robotic menu
  if (params.learned.length > 0) {
    return `Got that, ${preferredName}! I just saved "${params.learned[0].value}" to my memory.\n\nTell me more, or ask me anything else anytime.`;
  }

  const shortSnippet = text.length > 64 ? `${text.slice(0, 61)}…` : text;
  const conversationalReplies = text.endsWith('?')
    ? [
        `Good question, ${preferredName}! I know everything live inside Nanogram — owner details (${owner.displayName}), your profile (@${viewer.username}, ${viewer.unreadNotifications} unread alerts), stats (${stats.users} members, ${stats.posts} posts), daily briefings, top creators, captions, bios, math, unit conversions, and everything you teach me. Try asking "Daily briefing", "Who is the owner?", "Top creators", or tell me something to remember about "${shortSnippet}"!`,
        `I caught "${shortSnippet}"! I'm synced live with Nanogram (${stats.chronicles} active Chronicles, ${stats.echoes} Echoes, ${savedFactsCount} facts remembered about you). Want me to run your Daily Briefing, look up a @member, write a caption, or save a note for you?`,
      ]
    : [
        `I hear you, ${preferredName} — "${shortSnippet}". If you'd like me to keep that permanently in mind, start with "Remember that …". Or tap one of the quick chips above for your Daily Briefing, live stats, or creative ideas!`,
        `Noted, ${preferredName}! I'm always learning as we talk (${savedFactsCount} personal memories saved so far). Ask me anything about Nanogram, ${owner.displayName}, top creators, or give me a fun prompt like "Flip a coin" or "Write a caption"!`,
      ];
  return pickVaried(conversationalReplies, text);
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
  const clipped = body.trim().slice(0, 1200) || 'Hey! Ask me anything about Nanogram.';
  db.prepare(`
    INSERT INTO messages (sender_id, receiver_id, body, shared_post_id, reply_to_id, media_url, media_kind, created_at)
    VALUES (?, ?, ?, NULL, ?, NULL, NULL, ?)
  `).run(botId, recipientId, clipped, replyToId ?? null, now);

  createAndPushNotification({
    recipientId,
    actorId: botId,
    type: 'message',
    title: 'Nano AI',
    body: clipped.slice(0, 120),
    targetUrl: `/messages?peer=${botId}`,
    postId: null,
  });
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

function buildConversationInputSteps(
  history: Array<{ sender_id: number; body: string; media_kind: string | null }>,
  botId: number,
  fallbackUserText: string
): Array<{ type: 'user_input' | 'model_output'; content: Array<{ type: 'text'; text: string }> }> {
  const steps: Array<{ type: 'user_input' | 'model_output'; content: Array<{ type: 'text'; text: string }> }> = [];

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
      prev.content[0].text = `${prev.content[0].text}\n${text}`;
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

  return steps;
}

function extractInteractionText(interaction: {
  output_text?: string;
  steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
}): string {
  const direct = interaction.output_text?.trim();
  if (direct) return direct;
  if (!Array.isArray(interaction.steps)) return '';
  let combined = '';
  for (const step of interaction.steps) {
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const part of step.content) {
        if (part?.type === 'text' && typeof part.text === 'string') {
          combined += part.text;
        }
      }
    }
  }
  return combined.trim();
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

  if (activeUserReplies.has(params.viewerId)) {
    return;
  }
  activeUserReplies.add(params.viewerId);
  setBotTyping(bot.id, params.viewerId, true);

  try {
    const viewer = getViewerContext(params.viewerId);
    // Always run persistent learning BEFORE crafting the reply so Nano AI learns as it progresses!
    const { learned, forgotCount } = extractAndLearnFromMessage(
      params.viewerId,
      viewer.isOwner,
      params.userText
    );

    const ai = getGeminiClient();
    if (ai) {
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
        const inputSteps = buildConversationInputSteps(history, bot.id, params.userText);

        const interaction = await ai.interactions.create({
          model: NANO_AI_MODEL,
          system_instruction: systemInstruction,
          input: inputSteps,
          generation_config: { thinking_level: 'low' },
          tools: [{ type: 'google_search' }],
          store: false,
        });

        const replyText = extractInteractionText(interaction);
        if (replyText) {
          insertBotMessage(bot.id, params.viewerId, replyText, params.viewerMessageId);
          return;
        }
      } catch (err) {
        const details = extractGeminiErrorDetails(err);
        if (details.isInvalidKey) {
          lastFailedApiKey = getConfiguredApiKey();
          lastKeyInvalidReason = 'API key needs updating in Settings > Secrets';
        }
        console.warn(
          `[Nano AI] Gemini fallback to self-aware engine (${details.status || 'error'}${details.reason ? ` ${details.reason}` : ''}): ${details.message}`
        );
      }
    }

    // Self-aware local engine handles replies gracefully with real live DB data + learning memory
    const dbForPrev = getDb();
    const prevBotRow = dbForPrev
      .prepare(`
        SELECT body FROM messages
        WHERE sender_id = ? AND receiver_id = ? AND unsent_at IS NULL
        ORDER BY created_at DESC LIMIT 1
      `)
      .get(bot.id, params.viewerId) as { body: string } | undefined;

    const localReply = generateSelfAwareLocalReply({
      viewerId: params.viewerId,
      userText: params.userText,
      lastBotText: prevBotRow?.body || '',
      mediaKind: params.mediaKind,
      hasSharedPost: params.hasSharedPost,
      learned,
      forgotCount,
    });
    insertBotMessage(bot.id, params.viewerId, localReply, params.viewerMessageId);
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

      const output = extractInteractionText(interaction).replace(/^["']|["']$/g, '');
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
      const output = extractInteractionText(interaction).replace(/^["']|["']$/g, '');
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
      const text = extractInteractionText(interaction);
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
