import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import {
  generateCaptionWithNanoAi,
  generateNoteIdeaWithNanoAi,
  getNanoBotUser,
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

// GET /api/ai/info — returns @nanobot user card details for quick-open buttons
router.get('/info', requireAuth, (_req: AuthedRequest, res) => {
  const bot = getNanoBotUser();
  if (!bot) {
    res.status(404).json({ error: 'Nano AI account is initializing.' });
    return;
  }
  res.json({
    bot,
    ownerUsername: 'arnold_chirchir',
    ownerDisplayName: 'Arnold Chirchir',
    starterPrompts: [
      'Who is your owner?',
      'Live Nanogram stats',
      'Give me 5 post ideas',
      'Write me a cool bio',
    ],
  });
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
    res.json({ caption });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Nano AI could not generate a caption right now.',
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
    res.json({ text });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Nano AI could not suggest a note right now.',
    });
  }
});

// POST /api/ai/reset — clear caller's DM conversation history with @nanobot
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
