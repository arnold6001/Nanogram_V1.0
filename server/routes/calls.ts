import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification } from '../notifications.ts';
import { emitRealtimeEvent } from '../realtime.ts';

const router = Router();

interface CallParticipant {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
}

interface IceEntry {
  seq: number;
  candidate: unknown;
}

interface CallSession {
  id: string;
  callerId: number;
  caller: CallParticipant;
  calleeId: number;
  callee: CallParticipant;
  kind: 'audio' | 'video';
  status: 'ringing' | 'active' | 'ended' | 'declined';
  offer: unknown | null;
  answer: unknown | null;
  callerCandidates: IceEntry[];
  calleeCandidates: IceEntry[];
  createdAt: number;
  updatedAt: number;
  answeredAt: number | null;
  endedAt: number | null;
  endReason: string | null;
}

const activeCalls = new Map<string, CallSession>();
const SESSION_TTL_MS = 3 * 60 * 1000;
const RING_TIMEOUT_MS = 45 * 1000;

function pruneCalls(): void {
  const now = Date.now();
  for (const [id, session] of activeCalls.entries()) {
    const expiredEnded = session.endedAt && now - session.endedAt > 60_000;
    const staleRing = session.status === 'ringing' && now - session.createdAt > RING_TIMEOUT_MS;
    const staleSession = now - session.updatedAt > SESSION_TTL_MS;
    if (expiredEnded || staleRing || staleSession) {
      activeCalls.delete(id);
    }
  }
  if (activeCalls.size > 400) {
    const entries = Array.from(activeCalls.entries()).sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    for (const [id] of entries.slice(0, activeCalls.size - 300)) {
      activeCalls.delete(id);
    }
  }
}

const startCallSchema = z.object({
  calleeId: z.number().int().positive(),
  kind: z.enum(['audio', 'video']),
  offer: z.unknown().optional(),
});

const answerCallSchema = z.object({
  answer: z.unknown(),
});

const candidateSchema = z.object({
  candidate: z.unknown(),
});

const endCallSchema = z.object({
  reason: z.enum(['hangup', 'declined', 'missed']).optional().default('hangup'),
});

// POST /api/calls/start — initiate a 1-on-1 audio or video call session
router.post('/start', requireAuth, (req: AuthedRequest, res) => {
  pruneCalls();
  const parsed = startCallSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid call request.' });
    return;
  }

  const caller = req.user!;
  const { calleeId, kind, offer } = parsed.data;
  if (calleeId === caller.id) {
    res.status(400).json({ error: 'Cannot call yourself.' });
    return;
  }

  const db = getDb();
  const callee = db
    .prepare('SELECT id, username, display_name, avatar_url, is_banned FROM users WHERE id = ?')
    .get(calleeId) as
    | { id: number; username: string; display_name: string; avatar_url: string; is_banned: number }
    | undefined;

  if (!callee || callee.is_banned === 1) {
    res.status(404).json({ error: 'Recipient not found.' });
    return;
  }

  const blocked = db
    .prepare(
      'SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)'
    )
    .get(caller.id, calleeId, calleeId, caller.id);
  if (blocked) {
    res.status(403).json({ error: 'Unable to call this user.' });
    return;
  }

  // End any stale ringing sessions initiated by this caller
  const now = Date.now();
  for (const session of activeCalls.values()) {
    if (session.callerId === caller.id && session.status === 'ringing') {
      session.status = 'ended';
      session.endedAt = now;
      session.updatedAt = now;
      session.endReason = 'superseded';
    }
  }

  const isAiPeer = callee.username === 'nano_ai';
  const callId = crypto.randomBytes(8).toString('hex');
  const session: CallSession = {
    id: callId,
    callerId: caller.id,
    caller: {
      id: caller.id,
      username: caller.username,
      displayName: caller.display_name,
      avatarUrl: caller.avatar_url,
    },
    calleeId: callee.id,
    callee: {
      id: callee.id,
      username: callee.username,
      displayName: callee.display_name,
      avatarUrl: callee.avatar_url,
    },
    kind,
    status: isAiPeer ? 'ended' : 'ringing',
    offer: offer ?? null,
    answer: null,
    callerCandidates: [],
    calleeCandidates: [],
    createdAt: now,
    updatedAt: now,
    answeredAt: null,
    endedAt: isAiPeer ? now : null,
    endReason: isAiPeer ? 'ai_unavailable' : null,
  };

  if (!isAiPeer) {
    activeCalls.set(callId, session);
    const calleePref = db
      .prepare('SELECT mute_calls FROM dm_thread_prefs WHERE owner_user_id = ? AND peer_id = ?')
      .get(callee.id, caller.id) as { mute_calls: number } | undefined;
    if (calleePref?.mute_calls !== 1) {
      emitRealtimeEvent([callee.id], 'call:incoming', { call: session });
      createAndPushNotification({
        recipientId: callee.id,
        actorId: caller.id,
        type: 'message',
        title: `Incoming ${kind === 'video' ? 'video' : 'voice'} call`,
        body: `${caller.display_name || caller.username} (@${caller.username}) is calling you`,
        targetUrl: `/messages?peer=${caller.id}&callId=${callId}`,
        isCall: true,
        callId,
        buttons: [
          { id: 'answer', text: 'Answer' },
          { id: 'decline', text: 'Decline' },
        ],
      });
    }
  }

  res.status(201).json({ call: session, isAiPeer });
});

// GET /api/calls/incoming — poll for incoming ringing calls for the signed-in user
router.get('/incoming', requireAuth, (req: AuthedRequest, res) => {
  pruneCalls();
  const db = getDb();
  const viewerId = req.user!.id;
  const now = Date.now();
  let newest: CallSession | null = null;
  for (const session of activeCalls.values()) {
    if (
      session.calleeId === viewerId &&
      session.status === 'ringing' &&
      now - session.createdAt <= RING_TIMEOUT_MS
    ) {
      const pref = db
        .prepare('SELECT mute_calls FROM dm_thread_prefs WHERE owner_user_id = ? AND peer_id = ?')
        .get(viewerId, session.callerId) as { mute_calls: number } | undefined;
      if (pref?.mute_calls === 1) continue;
      if (!newest || session.createdAt > newest.createdAt) {
        newest = session;
      }
    }
  }
  res.json({ call: newest });
});

// GET /api/calls/:callId — poll session state + SDP + ICE candidates
router.get('/:callId', requireAuth, (req: AuthedRequest, res) => {
  pruneCalls();
  const callId = String(req.params.callId || '');
  const session = activeCalls.get(callId);
  if (!session) {
    res.status(404).json({ error: 'Call session not found.' });
    return;
  }
  const viewerId = req.user!.id;
  if (session.callerId !== viewerId && session.calleeId !== viewerId) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  session.updatedAt = Date.now();
  res.json({ call: session });
});

// POST /api/calls/:callId/offer — update caller SDP offer
router.post('/:callId/offer', requireAuth, (req: AuthedRequest, res) => {
  const callId = String(req.params.callId || '');
  const session = activeCalls.get(callId);
  if (!session) {
    res.status(404).json({ error: 'Call session not found.' });
    return;
  }
  if (session.callerId !== req.user!.id) {
    res.status(403).json({ error: 'Only caller can set offer.' });
    return;
  }
  session.offer = req.body?.offer ?? null;
  session.updatedAt = Date.now();
  res.json({ ok: true });
});

// POST /api/calls/:callId/answer — callee answers call with SDP answer
router.post('/:callId/answer', requireAuth, (req: AuthedRequest, res) => {
  const parsed = answerCallSchema.safeParse(req.body);
  const callId = String(req.params.callId || '');
  const session = activeCalls.get(callId);
  if (!session) {
    res.status(404).json({ error: 'Call session not found.' });
    return;
  }
  if (session.calleeId !== req.user!.id) {
    res.status(403).json({ error: 'Only recipient can answer this call.' });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid answer payload.' });
    return;
  }
  const now = Date.now();
  session.answer = parsed.data.answer;
  session.status = 'active';
  session.answeredAt = now;
  session.updatedAt = now;
  res.json({ call: session });
});

// POST /api/calls/:callId/candidate — exchange ICE candidates
router.post('/:callId/candidate', requireAuth, (req: AuthedRequest, res) => {
  const parsed = candidateSchema.safeParse(req.body);
  const callId = String(req.params.callId || '');
  const session = activeCalls.get(callId);
  if (!session) {
    res.status(404).json({ error: 'Call session not found.' });
    return;
  }
  const viewerId = req.user!.id;
  if (session.callerId !== viewerId && session.calleeId !== viewerId) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  if (!parsed.success || !parsed.data.candidate) {
    res.status(400).json({ error: 'Invalid ICE candidate.' });
    return;
  }

  const targetList = viewerId === session.callerId ? session.callerCandidates : session.calleeCandidates;
  if (targetList.length < 100) {
    targetList.push({ seq: targetList.length + 1, candidate: parsed.data.candidate });
  }
  session.updatedAt = Date.now();
  res.json({ ok: true });
});

// POST /api/calls/:callId/end — hangup or decline a call
router.post('/:callId/end', requireAuth, (req: AuthedRequest, res) => {
  const parsed = endCallSchema.safeParse(req.body ?? {});
  const callId = String(req.params.callId || '');
  const session = activeCalls.get(callId);
  if (!session) {
    res.json({ ok: true });
    return;
  }
  const viewerId = req.user!.id;
  if (session.callerId !== viewerId && session.calleeId !== viewerId) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const reason = parsed.success ? parsed.data.reason : 'hangup';
  const now = Date.now();
  session.status = reason === 'declined' ? 'declined' : 'ended';
  session.endReason = reason;
  session.endedAt = now;
  session.updatedAt = now;
  res.json({ ok: true });
});

export default router;
