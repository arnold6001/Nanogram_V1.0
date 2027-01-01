import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import {
  askAboutInsightWithNanoAi,
  clearPersonalMemoriesForUser,
  deleteMemoryEntry,
  extractGeminiErrorDetails,
  formatGeminiErrorForChat,
  generateCaptionWithNanoAi,
  generateNoteIdeaWithNanoAi,
  getNanoAiEngineStatus,
  getNanoBotUser,
  getSelfAwarenessReport,
  listMemoriesForUser,
  saveMemoryEntry,
} from '../nanoAi.ts';

const router = Router();

const captionSchema = z.object({
  mode: z.enum(['post', 'insight', 'chronicle']).optional().default('post'),
  topic: z.string().trim().max(300).optional().default(''),
  tone: z.enum(['fun', 'chill', 'aesthetic', 'bold']).optional().default('chill'),
});

const noteIdeaSchema = z.object({
  mood: z.string().trim().max(80).optional().default(''),
});

const memoryCreateSchema = z.object({
  value: z.string().trim().min(2, 'Write something for Nano AI to learn.').max(280),
  category: z.enum(['fact', 'preference', 'correction', 'note']).optional().default('note'),
  scope: z.enum(['user', 'global']).optional().default('user'),
});

// GET /api/ai/info — returns @nano_ai user card details, engine mode & learned count
router.get('/info', requireAuth, (req: AuthedRequest, res) => {
  const bot = getNanoBotUser();
  if (!bot) {
    res.status(404).json({ error: 'Nano AI account is initializing.' });
    return;
  }
  const memories = listMemoriesForUser(req.user!.id);
  res.json({
    bot,
    engine: getNanoAiEngineStatus(),
    totalLearned: memories.totalLearned,
    ownerUsername: 'arnold_chirchir',
    ownerDisplayName: 'Arnold Chirchir',
    starterPrompts: [
      'First president of Kenya',
      'Latest Kenya & world news',
      'Today in history',
      'Who is the owner?',
      'Explain Nanogram architecture',
      'Daily briefing',
      'Time in Nairobi',
      'My stats',
    ],
  });
});

// GET /api/ai/awareness — live self-awareness snapshot (identity, owner, viewer, memory, platform)
router.get('/awareness', requireAuth, (req: AuthedRequest, res) => {
  res.json(getSelfAwarenessReport(req.user!.id));
});

// GET /api/ai/memories — list learned user memories and global knowledge
router.get('/memories', requireAuth, (req: AuthedRequest, res) => {
  const memories = listMemoriesForUser(req.user!.id);
  res.json({
    ...memories,
    engine: getNanoAiEngineStatus(),
    canTeachGlobal:
      req.user!.role === 'admin' || req.user!.username.toLowerCase() === 'arnold_chirchir',
  });
});

// POST /api/ai/memories — manually teach Nano AI a personal or global fact
router.post('/memories', requireAuth, (req: AuthedRequest, res) => {
  const parsed = memoryCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid memory.' });
    return;
  }
  const isOwner =
    req.user!.role === 'admin' || req.user!.username.toLowerCase() === 'arnold_chirchir';
  const scope: 'user' | 'global' = parsed.data.scope === 'global' && isOwner ? 'global' : 'user';
  const slug = parsed.data.value.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 42);
  const memory = saveMemoryEntry({
    userId: scope === 'global' ? null : req.user!.id,
    scope,
    category: parsed.data.category,
    key: `${scope}:${slug || 'note'}`,
    value: parsed.data.value,
    sourceText: 'Added manually in Nano AI Memory',
    confidence: 0.99,
  });
  res.status(201).json({ memory });
});

// DELETE /api/ai/memories/:id — forget a specific learned memory
router.delete('/memories/:id', requireAuth, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid memory ID.' });
    return;
  }
  const isAdmin =
    req.user!.role === 'admin' || req.user!.username.toLowerCase() === 'arnold_chirchir';
  const deleted = deleteMemoryEntry(id, req.user!.id, isAdmin);
  if (!deleted) {
    res.status(404).json({ error: 'Memory not found or not allowed to remove.' });
    return;
  }
  res.json({ ok: true });
});

// DELETE /api/ai/memories — clear all personal memories for the caller
router.delete('/memories', requireAuth, (req: AuthedRequest, res) => {
  const deletedCount = clearPersonalMemoriesForUser(req.user!.id);
  res.json({ ok: true, deletedCount });
});

// POST /api/ai/caption — one-tap Magic Caption generator powered by Nano AI
router.post('/caption', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = captionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid caption request.' });
    return;
  }
  try {
    const caption = await generateCaptionWithNanoAi({
      mode: parsed.data.mode,
      topic: parsed.data.topic,
      tone: parsed.data.tone,
      username: req.user!.username,
    });
    res.json({ caption, engine: getNanoAiEngineStatus().mode });
  } catch (err) {
    const details = extractGeminiErrorDetails(err);
    res.status(details.isRateLimited ? 429 : details.isInvalidKey ? 401 : 502).json({
      error: formatGeminiErrorForChat(err),
    });
  }
});

// POST /api/ai/note-idea — short 24h status note suggestion
router.post('/note-idea', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = noteIdeaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid note idea request.' });
    return;
  }
  try {
    const text = await generateNoteIdeaWithNanoAi(parsed.data.mood);
    res.json({ text, engine: getNanoAiEngineStatus().mode });
  } catch (err) {
    const details = extractGeminiErrorDetails(err);
    res.status(details.isRateLimited ? 429 : details.isInvalidKey ? 401 : 502).json({
      error: formatGeminiErrorForChat(err),
    });
  }
});

// POST /api/ai/insight-ask — Nano AI summary & interactive Q&A inside "About this Insight"
router.post('/insight-ask', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      postId: z.number().int().positive(),
      question: z.string().trim().max(260).optional().default(''),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid question.' });
    return;
  }

  const db = getDb();
  const row = db
    .prepare(
      `SELECT p.id, p.caption, p.media_kind, p.audio_title, p.audio_artist, u.username, u.display_name
       FROM posts p
       JOIN users u ON u.id = p.user_id
       WHERE p.id = ? AND u.is_banned = 0`
    )
    .get(parsed.data.postId) as
    | {
        id: number;
        caption: string;
        media_kind: 'image' | 'video';
        audio_title: string;
        audio_artist: string;
        username: string;
        display_name: string;
      }
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Insight not found.' });
    return;
  }

  try {
    const result = await askAboutInsightWithNanoAi({
      caption: row.caption || '',
      authorUsername: row.username,
      authorDisplayName: row.display_name || row.username,
      audioTitle: row.audio_title || '',
      audioArtist: row.audio_artist || '',
      mediaKind: row.media_kind === 'video' ? 'video' : 'image',
      question: parsed.data.question,
    });
    res.json({
      ...result,
      engine: getNanoAiEngineStatus().mode,
    });
  } catch (err) {
    const details = extractGeminiErrorDetails(err);
    res.status(details.isRateLimited ? 429 : details.isInvalidKey ? 401 : 502).json({
      error: formatGeminiErrorForChat(err),
    });
  }
});

// POST /api/ai/reset — clear caller's DM conversation history with @nano_ai
router.post('/reset', requireAuth, (req: AuthedRequest, res) => {
  const bot = getNanoBotUser();
  if (!bot) {
    res.status(404).json({ error: 'Nano AI not found.' });
    return;
  }
  const db = getDb();
  const info = db
    .prepare(`
      DELETE FROM messages
      WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
    `)
    .run(req.user!.id, bot.id, bot.id, req.user!.id);
  db.prepare('DELETE FROM message_typing WHERE user_id = ? AND peer_id = ?').run(bot.id, req.user!.id);
  res.json({ ok: true, deletedCount: info.changes });
});

export default router;
