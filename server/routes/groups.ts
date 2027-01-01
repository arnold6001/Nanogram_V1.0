import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.ts';
import { recordActivityLog } from '../logger.ts';
import { requireAuth, type AuthedRequest } from '../middleware.ts';
import { createAndPushNotification } from '../notifications.ts';
import { emitRealtimeEvent } from '../realtime.ts';
import { getClientIp } from '../security.ts';

const router = Router();

type GroupRole = 'owner' | 'admin' | 'member';
type ThemeId = 'berry' | 'ocean' | 'emerald' | 'classic' | 'sunset' | 'obsidian';

const createGroupSchema = z.object({
  name: z.string().trim().min(1, 'Enter a group name.').max(64),
  description: z.string().trim().max(240).optional().default(''),
  avatarUrl: z
    .union([
      z.string().regex(/^\/uploads\/messages\/[\w.-]+$/),
      z.string().regex(/^\/api\/media\/mega\/[a-zA-Z0-9_-]{4,32}$/),
      z.string().url(),
      z.literal(''),
    ])
    .optional()
    .default(''),
  memberIds: z.array(z.number().int().positive()).max(50).optional().default([]),
  onlyAdminsSend: z.boolean().optional().default(false),
  onlyAdminsEdit: z.boolean().optional().default(true),
  themeId: z.enum(['berry', 'ocean', 'emerald', 'classic', 'sunset', 'obsidian']).optional().default('berry'),
});

const updateGroupSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  description: z.string().trim().max(240).optional(),
  avatarUrl: z
    .union([
      z.string().regex(/^\/uploads\/messages\/[\w.-]+$/),
      z.string().regex(/^\/api\/media\/mega\/[a-zA-Z0-9_-]{4,32}$/),
      z.string().url(),
      z.literal(''),
    ])
    .optional(),
  onlyAdminsSend: z.boolean().optional(),
  onlyAdminsEdit: z.boolean().optional(),
  themeId: z.enum(['berry', 'ocean', 'emerald', 'classic', 'sunset', 'obsidian']).optional(),
  quickReaction: z.string().trim().min(1).max(16).optional(),
});

const addMembersSchema = z.object({
  memberIds: z.array(z.number().int().positive()).min(1).max(30),
});

const roleSchema = z.object({
  role: z.enum(['admin', 'member']),
});

const sendGroupMessageSchema = z.object({
  body: z.string().trim().max(1200).optional().default(''),
  replyToId: z.number().int().positive().optional(),
  mediaUrl: z
    .union([
      z.string().regex(/^\/uploads\/(?:messages|posts|chronicles)\/[\w.-]+$/),
      z.string().regex(/^\/api\/media\/mega\/[a-zA-Z0-9_-]{4,32}$/),
      z.string().url(),
    ])
    .optional(),
  mediaKind: z.enum(['image', 'video', 'audio']).optional(),
  viewOnce: z.boolean().optional().default(false),
  poll: z
    .object({
      question: z.string().trim().min(1).max(160),
      options: z.array(z.string().trim().min(1).max(60)).min(2).max(6),
      allowMultiple: z.boolean().optional().default(false),
    })
    .optional(),
}).refine((val) => Boolean(val.mediaUrl) === Boolean(val.mediaKind), {
  message: 'Invalid attachment metadata.',
});

const reactionSchema = z.object({
  emoji: z.string().trim().min(1).max(16),
});

const voteSchema = z.object({
  optionIndex: z.number().int().min(0).max(5),
});

function generateInviteCode(): string {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function getMembership(
  db: ReturnType<typeof getDb>,
  groupId: number,
  userId: number
): { role: GroupRole; muted: number; last_read_at: number } | undefined {
  return db
    .prepare('SELECT role, muted, last_read_at FROM group_members WHERE group_id = ? AND user_id = ?')
    .get(groupId, userId) as { role: GroupRole; muted: number; last_read_at: number } | undefined;
}

function isAdminRole(role: GroupRole | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

function insertSystemMessage(
  db: ReturnType<typeof getDb>,
  groupId: number,
  actorId: number,
  body: string,
  now = Date.now()
): void {
  db.prepare(`
    INSERT INTO group_messages (group_id, sender_id, body, is_system, created_at)
    VALUES (?, ?, ?, 1, ?)
  `).run(groupId, actorId, body, now);
}

function hydrateGroupSummary(
  db: ReturnType<typeof getDb>,
  groupId: number,
  viewerId: number
) {
  const row = db
    .prepare(`
      SELECT
        g.id, g.name, g.description, g.avatar_url, g.creator_id,
        g.only_admins_send, g.only_admins_edit, g.invite_code,
        g.pinned_message_id, g.theme_id, g.quick_reaction, g.created_at,
        m.role AS my_role, m.muted AS my_muted, m.last_read_at AS my_last_read_at,
        (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = g.id) AS members_count
      FROM group_chats g
      JOIN group_members m ON m.group_id = g.id AND m.user_id = ?
      WHERE g.id = ?
    `)
    .get(viewerId, groupId) as
    | {
        id: number;
        name: string;
        description: string;
        avatar_url: string;
        creator_id: number;
        only_admins_send: number;
        only_admins_edit: number;
        invite_code: string;
        pinned_message_id: number | null;
        theme_id: ThemeId;
        quick_reaction: string | null;
        created_at: number;
        my_role: GroupRole;
        my_muted: number;
        my_last_read_at: number;
        members_count: number;
      }
    | undefined;

  if (!row) return null;

  const last = db
    .prepare(`
      SELECT gm.id, gm.sender_id, gm.body, gm.media_kind, gm.view_once, gm.poll_id, gm.is_system, gm.unsent_at, gm.created_at,
             u.username AS sender_username, u.display_name AS sender_display_name
      FROM group_messages gm
      JOIN users u ON u.id = gm.sender_id
      WHERE gm.group_id = ?
      ORDER BY gm.created_at DESC, gm.id DESC
      LIMIT 1
    `)
    .get(groupId) as
    | {
        id: number;
        sender_id: number;
        body: string;
        media_kind: string | null;
        view_once: number;
        poll_id: number | null;
        is_system: number;
        unsent_at: number | null;
        created_at: number;
        sender_username: string;
        sender_display_name: string;
      }
    | undefined;

  const unread = db
    .prepare(`
      SELECT COUNT(*) AS cnt
      FROM group_messages
      WHERE group_id = ?
        AND sender_id != ?
        AND unsent_at IS NULL
        AND is_system = 0
        AND created_at > ?
    `)
    .get(groupId, viewerId, row.my_last_read_at) as { cnt: number };

  let lastPreview = '';
  if (last) {
    if (last.unsent_at) {
      lastPreview = 'Message deleted';
    } else if (last.is_system) {
      lastPreview = last.body;
    } else if (last.poll_id) {
      lastPreview = `Poll: ${last.body || 'Vote now'}`;
    } else if (last.body) {
      lastPreview = last.body;
    } else if (last.view_once && last.media_kind) {
      lastPreview = `View-once ${last.media_kind === 'video' ? 'video' : 'photo'}`;
    } else if (last.media_kind === 'audio') {
      lastPreview = 'Voice note';
    } else if (last.media_kind) {
      lastPreview = `Sent a ${last.media_kind === 'image' ? 'photo' : last.media_kind}`;
    }
  }

  const presenceRow = db
    .prepare(`
      SELECT MAX(u.last_active_at) AS max_active
      FROM group_members gm
      JOIN users u ON u.id = gm.user_id
      WHERE gm.group_id = ?
        AND gm.user_id != ?
        AND u.is_banned = 0
        AND u.show_activity = 1
        AND u.last_active_at > 0
    `)
    .get(groupId, viewerId) as { max_active: number | null } | undefined;

  const now = Date.now();
  const lastMemberActiveAt = presenceRow?.max_active && presenceRow.max_active > 0 ? presenceRow.max_active : null;
  const hasOnlineMember = Boolean(lastMemberActiveAt && now - lastMemberActiveAt < 120_000);

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    avatarUrl: row.avatar_url,
    creatorId: row.creator_id,
    onlyAdminsSend: row.only_admins_send === 1,
    onlyAdminsEdit: row.only_admins_edit === 1,
    inviteCode: row.invite_code,
    pinnedMessageId: row.pinned_message_id,
    themeId: (['berry', 'ocean', 'emerald', 'classic', 'sunset', 'obsidian'].includes(row.theme_id)
      ? row.theme_id
      : 'berry') as ThemeId,
    quickReaction: row.quick_reaction || '👍',
    createdAt: row.created_at,
    myRole: row.my_role,
    muted: row.my_muted === 1,
    membersCount: row.members_count,
    unreadCount: unread.cnt,
    hasOnlineMember,
    lastMemberActiveAt,
    lastMessage: last
      ? {
          id: last.id,
          senderUsername: last.sender_username,
          fromSelf: last.sender_id === viewerId,
          isSystem: last.is_system === 1,
          body: lastPreview,
          createdAt: last.created_at,
        }
      : null,
  };
}

// GET /api/groups — list all groups the current user belongs to
router.get('/', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const viewerId = req.user!.id;

  const groupIds = db
    .prepare('SELECT group_id FROM group_members WHERE user_id = ?')
    .all(viewerId) as Array<{ group_id: number }>;

  const groups = groupIds
    .map(({ group_id }) => hydrateGroupSummary(db, group_id, viewerId))
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => {
      const aTime = a.lastMessage?.createdAt ?? a.createdAt;
      const bTime = b.lastMessage?.createdAt ?? b.createdAt;
      return bTime - aTime;
    });

  res.json({ groups });
});

// POST /api/groups — create a new group chat with creator as owner/admin
router.post('/', requireAuth, (req: AuthedRequest, res) => {
  const parsed = createGroupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid group details.' });
    return;
  }

  const db = getDb();
  const creatorId = req.user!.id;
  const now = Date.now();
  const { name, description, avatarUrl, memberIds, onlyAdminsSend, onlyAdminsEdit, themeId } = parsed.data;

  // Validate distinct valid non-banned, non-blocked users
  const candidateIds = Array.from(new Set(memberIds.filter((id) => id !== creatorId)));
  const validMembers: Array<{ id: number; username: string }> = [];
  for (const id of candidateIds) {
    const u = db
      .prepare('SELECT id, username, is_banned FROM users WHERE id = ?')
      .get(id) as { id: number; username: string; is_banned: number } | undefined;
    if (!u || u.is_banned === 1) continue;
    const blocked = db
      .prepare(
        'SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)'
      )
      .get(creatorId, id, id, creatorId);
    if (!blocked) {
      validMembers.push({ id: u.id, username: u.username });
    }
  }

  let inviteCode = generateInviteCode();
  for (let i = 0; i < 5; i++) {
    const exists = db.prepare('SELECT 1 FROM group_chats WHERE invite_code = ?').get(inviteCode);
    if (!exists) break;
    inviteCode = generateInviteCode();
  }

  const groupId = db.transaction(() => {
    const info = db
      .prepare(`
        INSERT INTO group_chats (
          name, description, avatar_url, creator_id,
          only_admins_send, only_admins_edit, invite_code, theme_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        name,
        description,
        avatarUrl,
        creatorId,
        onlyAdminsSend ? 1 : 0,
        onlyAdminsEdit ? 1 : 0,
        inviteCode,
        themeId,
        now
      );

    const newGroupId = Number(info.lastInsertRowid);
    const insertMember = db.prepare(`
      INSERT INTO group_members (group_id, user_id, role, muted, last_read_at, joined_at)
      VALUES (?, ?, ?, 0, ?, ?)
    `);

    insertMember.run(newGroupId, creatorId, 'owner', now, now);
    for (const m of validMembers) {
      insertMember.run(newGroupId, m.id, 'member', 0, now);
    }

    const intro =
      validMembers.length > 0
        ? `@${req.user!.username} created "${name}" with ${validMembers.length} member${validMembers.length === 1 ? '' : 's'}`
        : `@${req.user!.username} created "${name}"`;
    insertSystemMessage(db, newGroupId, creatorId, intro, now);

    return newGroupId;
  })();

  for (const m of validMembers) {
    createAndPushNotification({
      recipientId: m.id,
      actorId: creatorId,
      type: 'message',
      title: `Added to group "${name}"`,
      body: `@${req.user!.username} added you to a Nanogram group chat`,
      targetUrl: `/messages?group=${groupId}`,
    });
  }

  recordActivityLog({
    level: 'info',
    category: 'message',
    action: 'group_created',
    actorUsername: req.user!.username,
    targetLabel: name,
    details: `Created group:${groupId} with ${validMembers.length + 1} members.`,
    ipAddress: getClientIp(req),
  });

  const group = hydrateGroupSummary(db, groupId, creatorId);
  res.status(201).json({ group });
});

// POST /api/groups/join — join via invite code
router.post('/join', requireAuth, (req: AuthedRequest, res) => {
  const parsed = z.object({ inviteCode: z.string().trim().min(4).max(24) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid group invite code.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const code = parsed.data.inviteCode.trim().toUpperCase();

  const group = db
    .prepare('SELECT id, name FROM group_chats WHERE UPPER(invite_code) = ? LIMIT 1')
    .get(code) as { id: number; name: string } | undefined;

  if (!group) {
    res.status(404).json({ error: 'No group matches that invite code.' });
    return;
  }

  const existing = getMembership(db, group.id, viewerId);
  if (!existing) {
    const now = Date.now();
    db.prepare(`
      INSERT INTO group_members (group_id, user_id, role, muted, last_read_at, joined_at)
      VALUES (?, ?, 'member', 0, ?, ?)
    `).run(group.id, viewerId, now, now);
    insertSystemMessage(db, group.id, viewerId, `@${req.user!.username} joined via invite code`, now);
  }

  const summary = hydrateGroupSummary(db, group.id, viewerId);
  res.json({ group: summary });
});

// GET /api/groups/:groupId — load full group metadata, members, polls, pinned message, and messages
router.get('/:groupId', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  if (!Number.isInteger(groupId) || groupId <= 0) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const membership = getMembership(db, groupId, viewerId);
  if (!membership) {
    res.status(404).json({ error: 'Group not found or access denied.' });
    return;
  }

  const now = Date.now();
  db.prepare('UPDATE group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?').run(
    now,
    groupId,
    viewerId
  );

  const group = hydrateGroupSummary(db, groupId, viewerId);
  if (!group) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  const memberRows = db
    .prepare(`
      SELECT u.id, u.username, u.display_name, u.avatar_url, u.has_badge, gm.role, gm.nickname, gm.joined_at,
             gm.added_by_id, ab.display_name AS added_by_name, ab.username AS added_by_username
      FROM group_members gm
      JOIN users u ON u.id = gm.user_id
      LEFT JOIN users ab ON ab.id = gm.added_by_id
      WHERE gm.group_id = ? AND u.is_banned = 0
      ORDER BY
        CASE gm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END ASC,
        gm.joined_at ASC
    `)
    .all(groupId) as Array<{
    id: number;
    username: string;
    display_name: string;
    avatar_url: string;
    has_badge: number;
    role: GroupRole;
    nickname: string;
    joined_at: number;
    added_by_id: number | null;
    added_by_name: string | null;
    added_by_username: string | null;
  }>;

  const msgRows = db
    .prepare(`
      SELECT
        m.id, m.group_id, m.sender_id, m.body, m.media_url, m.media_kind,
        m.reply_to_id, m.view_once, m.poll_id, m.is_system,
        m.edited_at, m.unsent_at, m.created_at,
        u.username AS sender_username, u.display_name AS sender_display_name,
        u.avatar_url AS sender_avatar_url, u.has_badge AS sender_has_badge,
        gm.role AS sender_role, gm.nickname AS sender_nickname,
        reply.body AS reply_body, reply.sender_id AS reply_sender_id, reply.unsent_at AS reply_unsent_at,
        ru.username AS reply_username
      FROM group_messages m
      JOIN users u ON u.id = m.sender_id
      LEFT JOIN group_members gm ON gm.group_id = m.group_id AND gm.user_id = m.sender_id
      LEFT JOIN group_messages reply ON reply.id = m.reply_to_id
      LEFT JOIN users ru ON ru.id = reply.sender_id
      WHERE m.group_id = ?
      ORDER BY m.created_at ASC, m.id ASC
      LIMIT 250
    `)
    .all(groupId) as Array<{
    id: number;
    group_id: number;
    sender_id: number;
    body: string;
    media_url: string | null;
    media_kind: 'image' | 'video' | 'audio' | null;
    reply_to_id: number | null;
    view_once: number;
    poll_id: number | null;
    is_system: number;
    edited_at: number | null;
    unsent_at: number | null;
    created_at: number;
    sender_username: string;
    sender_display_name: string;
    sender_avatar_url: string;
    sender_has_badge: number;
    sender_role: GroupRole | null;
    sender_nickname: string | null;
    reply_body: string | null;
    reply_sender_id: number | null;
    reply_unsent_at: number | null;
    reply_username: string | null;
  }>;

  const messageIds = msgRows.map((m) => m.id);
  const reactionRows =
    messageIds.length > 0
      ? (db
          .prepare(`
            SELECT message_id, user_id, emoji, COUNT(*) OVER (PARTITION BY message_id, emoji) AS reaction_count
            FROM group_message_reactions
            WHERE message_id IN (${messageIds.map(() => '?').join(',')})
          `)
          .all(...messageIds) as Array<{
          message_id: number;
          user_id: number;
          emoji: string;
          reaction_count: number;
        }>)
      : [];

  const viewOnceOpenRows =
    messageIds.length > 0
      ? (db
          .prepare(`
            SELECT message_id, user_id, opened_at
            FROM group_view_once_opens
            WHERE message_id IN (${messageIds.map(() => '?').join(',')})
          `)
          .all(...messageIds) as Array<{ message_id: number; user_id: number; opened_at: number }>)
      : [];

  const pollIds = msgRows.map((m) => m.poll_id).filter((id): id is number => Boolean(id));
  const pollRows =
    pollIds.length > 0
      ? (db
          .prepare(`
            SELECT id, creator_id, question, options_json, allow_multiple, closed, created_at
            FROM group_polls
            WHERE id IN (${pollIds.map(() => '?').join(',')})
          `)
          .all(...pollIds) as Array<{
          id: number;
          creator_id: number;
          question: string;
          options_json: string;
          allow_multiple: number;
          closed: number;
          created_at: number;
        }>)
      : [];

  const pollVoteRows =
    pollIds.length > 0
      ? (db
          .prepare(`
            SELECT poll_id, user_id, option_index
            FROM group_poll_votes
            WHERE poll_id IN (${pollIds.map(() => '?').join(',')})
          `)
          .all(...pollIds) as Array<{ poll_id: number; user_id: number; option_index: number }>)
      : [];

  const pollMap = new Map<number, {
    id: number;
    creatorId: number;
    question: string;
    options: Array<{ text: string; votes: number; votedByMe: boolean }>;
    totalVotes: number;
    allowMultiple: boolean;
    closed: boolean;
  }>();

  for (const p of pollRows) {
    let parsedOptions: string[] = [];
    try {
      const arr = JSON.parse(p.options_json);
      if (Array.isArray(arr)) parsedOptions = arr.map(String);
    } catch {
      parsedOptions = [];
    }
    const votes = pollVoteRows.filter((v) => v.poll_id === p.id);
    const options = parsedOptions.map((text, idx) => {
      const optVotes = votes.filter((v) => v.option_index === idx);
      return {
        text,
        votes: optVotes.length,
        votedByMe: optVotes.some((v) => v.user_id === viewerId),
      };
    });
    pollMap.set(p.id, {
      id: p.id,
      creatorId: p.creator_id,
      question: p.question,
      options,
      totalVotes: votes.length,
      allowMultiple: p.allow_multiple === 1,
      closed: p.closed === 1,
    });
  }

  const messages = msgRows.map((m) => {
    const opens = viewOnceOpenRows.filter((o) => o.message_id === m.id);
    const openedByMe = opens.some((o) => o.user_id === viewerId);
    return {
      id: m.id,
      groupId: m.group_id,
      fromSelf: m.sender_id === viewerId,
      isSystem: m.is_system === 1,
      body: m.body,
      createdAt: m.created_at,
      editedAt: m.edited_at,
      isUnsent: Boolean(m.unsent_at),
      sender: {
        id: m.sender_id,
        username: m.sender_username,
        displayName: m.sender_nickname ? m.sender_nickname : m.sender_display_name,
        avatarUrl: m.sender_avatar_url,
        hasBadge: m.sender_has_badge === 1,
        role: (m.sender_role || 'member') as GroupRole,
      },
      replyTo: m.reply_to_id
        ? {
            id: m.reply_to_id,
            body: m.reply_unsent_at ? '' : m.reply_body || '',
            senderUsername: m.reply_username || 'member',
            fromSelf: m.reply_sender_id === viewerId,
          }
        : null,
      mediaUrl: m.view_once === 1 ? null : m.media_url,
      mediaKind: m.media_kind,
      viewOnce: m.view_once === 1,
      openedByMe,
      openedCount: opens.length,
      poll: m.poll_id ? pollMap.get(m.poll_id) || null : null,
      reactions: reactionRows
        .filter((r) => r.message_id === m.id)
        .reduce<Array<{ emoji: string; count: number; reactedByMe: boolean }>>((acc, reaction) => {
          const hit = acc.find((item) => item.emoji === reaction.emoji);
          if (hit) {
            hit.reactedByMe ||= reaction.user_id === viewerId;
          } else {
            acc.push({
              emoji: reaction.emoji,
              count: reaction.reaction_count,
              reactedByMe: reaction.user_id === viewerId,
            });
          }
          return acc;
        }, []),
    };
  });

  const pinnedMessage = group.pinnedMessageId
    ? messages.find((m) => m.id === group.pinnedMessageId && !m.isUnsent) || null
    : null;

  const sharedMedia = messages
    .filter((m) => !m.isUnsent && !m.viewOnce && m.mediaUrl && (m.mediaKind === 'image' || m.mediaKind === 'video'))
    .slice(-24)
    .reverse()
    .map((m) => ({
      id: m.id,
      mediaUrl: m.mediaUrl!,
      mediaKind: m.mediaKind as 'image' | 'video',
      senderUsername: m.sender.username,
      createdAt: m.createdAt,
    }));

  res.json({
    group,
    members: memberRows.map((m) => ({
      id: m.id,
      username: m.username,
      displayName: m.display_name,
      nickname: m.nickname || '',
      avatarUrl: m.avatar_url,
      hasBadge: m.has_badge === 1,
      role: m.role,
      joinedAt: m.joined_at,
      addedById: m.added_by_id ?? null,
      addedByName: m.added_by_name || m.added_by_username || '',
    })),
    pinnedMessage,
    sharedMedia,
    messages,
  });
});

// PATCH /api/groups/:groupId — update group settings & permissions
router.patch('/:groupId', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const parsed = updateGroupSchema.safeParse(req.body);
  if (!Number.isInteger(groupId) || groupId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid group settings update.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const membership = getMembership(db, groupId, viewerId);
  if (!membership) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  const current = db
    .prepare('SELECT name, description, avatar_url, only_admins_send, only_admins_edit, theme_id, quick_reaction FROM group_chats WHERE id = ?')
    .get(groupId) as
    | {
        name: string;
        description: string;
        avatar_url: string;
        only_admins_send: number;
        only_admins_edit: number;
        theme_id: ThemeId;
        quick_reaction: string | null;
      }
    | undefined;
  if (!current) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  const data = parsed.data;
  const touchesPermissions = data.onlyAdminsSend !== undefined || data.onlyAdminsEdit !== undefined;
  if (touchesPermissions && !isAdminRole(membership.role)) {
    res.status(403).json({ error: 'Only group admins can change group authority settings.' });
    return;
  }

  const touchesCoreDetails =
    data.name !== undefined || data.description !== undefined || data.avatarUrl !== undefined;
  if (touchesCoreDetails && current.only_admins_edit === 1 && !isAdminRole(membership.role)) {
    res.status(403).json({ error: 'Only group admins can edit group details.' });
    return;
  }

  const nextName = data.name ?? current.name;
  const nextDesc = data.description ?? current.description;
  const nextAvatar = data.avatarUrl ?? current.avatar_url;
  const nextAdminsSend = data.onlyAdminsSend !== undefined ? (data.onlyAdminsSend ? 1 : 0) : current.only_admins_send;
  const nextAdminsEdit = data.onlyAdminsEdit !== undefined ? (data.onlyAdminsEdit ? 1 : 0) : current.only_admins_edit;
  const nextTheme = data.themeId ?? current.theme_id;
  const nextQuickReaction = data.quickReaction ?? current.quick_reaction ?? '👍';

  const now = Date.now();
  db.prepare(`
    UPDATE group_chats
    SET name = ?, description = ?, avatar_url = ?, only_admins_send = ?, only_admins_edit = ?, theme_id = ?, quick_reaction = ?
    WHERE id = ?
  `).run(nextName, nextDesc, nextAvatar, nextAdminsSend, nextAdminsEdit, nextTheme, nextQuickReaction, groupId);

  if (data.onlyAdminsSend !== undefined && nextAdminsSend !== current.only_admins_send) {
    insertSystemMessage(
      db,
      groupId,
      viewerId,
      nextAdminsSend === 1
        ? `@${req.user!.username} restricted messaging to admins only`
        : `@${req.user!.username} allowed all members to send messages`,
      now
    );
  } else if (data.name && data.name !== current.name) {
    insertSystemMessage(db, groupId, viewerId, `@${req.user!.username} renamed the group to "${nextName}"`, now);
  } else if (data.quickReaction && data.quickReaction !== current.quick_reaction) {
    insertSystemMessage(db, groupId, viewerId, `@${req.user!.username} set the quick reaction to ${nextQuickReaction}`, now);
  } else if (data.avatarUrl !== undefined && data.avatarUrl !== current.avatar_url) {
    insertSystemMessage(
      db,
      groupId,
      viewerId,
      data.avatarUrl ? `@${req.user!.username} changed the group photo` : `@${req.user!.username} removed the group photo`,
      now
    );
  }

  res.json({ group: hydrateGroupSummary(db, groupId, viewerId) });
});

// POST /api/groups/:groupId/invite/reset — regenerate invite link code (admins/owner)
router.post('/:groupId/invite/reset', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  if (!Number.isInteger(groupId) || groupId <= 0) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  const db = getDb();
  const membership = getMembership(db, groupId, req.user!.id);
  if (!membership || !isAdminRole(membership.role)) {
    res.status(403).json({ error: 'Only group admins can reset the invite code.' });
    return;
  }

  const nextCode = generateInviteCode();
  db.prepare('UPDATE group_chats SET invite_code = ? WHERE id = ?').run(nextCode, groupId);
  insertSystemMessage(db, groupId, req.user!.id, `@${req.user!.username} reset the group invite code`);
  res.json({ inviteCode: nextCode });
});

// POST /api/groups/:groupId/mute — mute/unmute notifications for self
router.post('/:groupId/mute', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  if (!Number.isInteger(groupId) || groupId <= 0) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  const db = getDb();
  const membership = getMembership(db, groupId, req.user!.id);
  if (!membership) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }
  const nextMuted = membership.muted === 1 ? 0 : 1;
  db.prepare('UPDATE group_members SET muted = ? WHERE group_id = ? AND user_id = ?').run(
    nextMuted,
    groupId,
    req.user!.id
  );
  res.json({ muted: nextMuted === 1 });
});

// POST /api/groups/:groupId/members — add members to group
router.post('/:groupId/members', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const parsed = addMembersSchema.safeParse(req.body);
  if (!Number.isInteger(groupId) || groupId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Select valid members to add.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const membership = getMembership(db, groupId, viewerId);
  if (!membership) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  const groupRow = db
    .prepare('SELECT id, name, only_admins_edit FROM group_chats WHERE id = ?')
    .get(groupId) as { id: number; name: string; only_admins_edit: number } | undefined;
  if (!groupRow) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  if (groupRow.only_admins_edit === 1 && !isAdminRole(membership.role)) {
    res.status(403).json({ error: 'Only group admins can add new members.' });
    return;
  }

  const now = Date.now();
  const addedUsernames: string[] = [];
  const addedIds: number[] = [];

  for (const targetId of Array.from(new Set(parsed.data.memberIds))) {
    const existing = getMembership(db, groupId, targetId);
    if (existing) continue;
    const u = db
      .prepare('SELECT id, username, is_banned FROM users WHERE id = ?')
      .get(targetId) as { id: number; username: string; is_banned: number } | undefined;
    if (!u || u.is_banned === 1) continue;
    db.prepare(`
      INSERT INTO group_members (group_id, user_id, role, muted, last_read_at, joined_at, added_by_id)
      VALUES (?, ?, 'member', 0, 0, ?, ?)
    `).run(groupId, u.id, now, viewerId);
    addedUsernames.push(`@${u.username}`);
    addedIds.push(u.id);
  }

  if (addedUsernames.length > 0) {
    insertSystemMessage(db, groupId, viewerId, `@${req.user!.username} added ${addedUsernames.join(', ')}`, now);
    for (const id of addedIds) {
      createAndPushNotification({
        recipientId: id,
        actorId: viewerId,
        type: 'message',
        title: `Added to "${groupRow.name}"`,
        body: `@${req.user!.username} added you to the group chat`,
        targetUrl: `/messages?group=${groupId}`,
      });
    }
  }

  res.json({ addedCount: addedIds.length });
});

// PATCH /api/groups/:groupId/members/:userId/role — promote or demote admin authority
router.patch('/:groupId/members/:userId/role', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const targetUserId = Number(req.params.userId);
  const parsed = roleSchema.safeParse(req.body);
  if (!Number.isInteger(groupId) || !Number.isInteger(targetUserId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid role update.' });
    return;
  }

  const db = getDb();
  const actorId = req.user!.id;
  const actorMem = getMembership(db, groupId, actorId);
  const targetMem = getMembership(db, groupId, targetUserId);
  if (!actorMem || !targetMem) {
    res.status(404).json({ error: 'Member not found in this group.' });
    return;
  }
  if (!isAdminRole(actorMem.role)) {
    res.status(403).json({ error: 'Only group admins can manage member roles.' });
    return;
  }
  if (targetMem.role === 'owner') {
    res.status(403).json({ error: 'Group ownership cannot be changed here. Use Transfer Ownership instead.' });
    return;
  }
  if (parsed.data.role === 'member' && actorMem.role !== 'owner') {
    res.status(403).json({ error: 'Only the group creator can demote an admin.' });
    return;
  }

  const targetUser = db.prepare('SELECT username FROM users WHERE id = ?').get(targetUserId) as
    | { username: string }
    | undefined;
  db.prepare('UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?').run(
    parsed.data.role,
    groupId,
    targetUserId
  );

  if (targetMem.role !== parsed.data.role && targetUser) {
    insertSystemMessage(
      db,
      groupId,
      actorId,
      parsed.data.role === 'admin'
        ? `@${req.user!.username} promoted @${targetUser.username} to Admin`
        : `@${req.user!.username} removed Admin role from @${targetUser.username}`
    );
  }

  res.json({ ok: true, role: parsed.data.role });
});

// POST /api/groups/:groupId/transfer-owner — owner hands full ownership to another member
router.post('/:groupId/transfer-owner', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const parsed = z.object({ userId: z.number().int().positive() }).safeParse(req.body);
  if (!Number.isInteger(groupId) || groupId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid user selection.' });
    return;
  }

  const db = getDb();
  const actorId = req.user!.id;
  const targetUserId = parsed.data.userId;
  const actorMem = getMembership(db, groupId, actorId);
  const targetMem = getMembership(db, groupId, targetUserId);
  if (!actorMem || !targetMem) {
    res.status(404).json({ error: 'Member not found.' });
    return;
  }
  if (actorMem.role !== 'owner') {
    res.status(403).json({ error: 'Only the group owner can transfer ownership.' });
    return;
  }
  if (targetUserId === actorId) {
    res.status(400).json({ error: 'You are already the group owner.' });
    return;
  }

  const targetUser = db.prepare('SELECT username FROM users WHERE id = ?').get(targetUserId) as
    | { username: string }
    | undefined;

  db.transaction(() => {
    db.prepare("UPDATE group_members SET role = 'admin' WHERE group_id = ? AND user_id = ?").run(groupId, actorId);
    db.prepare("UPDATE group_members SET role = 'owner' WHERE group_id = ? AND user_id = ?").run(groupId, targetUserId);
    db.prepare('UPDATE group_chats SET creator_id = ? WHERE id = ?').run(targetUserId, groupId);
    if (targetUser) {
      insertSystemMessage(
        db,
        groupId,
        actorId,
        `@${req.user!.username} transferred group ownership to @${targetUser.username}`
      );
    }
  })();

  res.json({ ok: true });
});

// DELETE /api/groups/:groupId/members/:userId — kick member or leave group
router.delete('/:groupId/members/:userId', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const targetUserId = Number(req.params.userId);
  if (!Number.isInteger(groupId) || !Number.isInteger(targetUserId)) {
    res.status(400).json({ error: 'Invalid request.' });
    return;
  }

  const db = getDb();
  const actorId = req.user!.id;
  const actorMem = getMembership(db, groupId, actorId);
  const targetMem = getMembership(db, groupId, targetUserId);
  if (!actorMem || !targetMem) {
    res.status(404).json({ error: 'Member not found.' });
    return;
  }

  const isSelfLeave = actorId === targetUserId;
  if (!isSelfLeave) {
    if (!isAdminRole(actorMem.role)) {
      res.status(403).json({ error: 'Only group admins can remove members.' });
      return;
    }
    if (targetMem.role === 'owner' || (targetMem.role === 'admin' && actorMem.role !== 'owner')) {
      res.status(403).json({ error: 'You do not have authority to remove this member.' });
      return;
    }
  }

  const targetUser = db.prepare('SELECT username FROM users WHERE id = ?').get(targetUserId) as
    | { username: string }
    | undefined;

  let groupDisbanded = false;
  db.transaction(() => {
    db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(groupId, targetUserId);

    if (targetMem.role === 'owner') {
      const successor = db
        .prepare(`
          SELECT user_id FROM group_members
          WHERE group_id = ?
          ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END ASC, joined_at ASC
          LIMIT 1
        `)
        .get(groupId) as { user_id: number } | undefined;

      if (!successor) {
        db.prepare('DELETE FROM group_chats WHERE id = ?').run(groupId);
        groupDisbanded = true;
        return;
      }
      db.prepare("UPDATE group_members SET role = 'owner' WHERE group_id = ? AND user_id = ?").run(
        groupId,
        successor.user_id
      );
      db.prepare('UPDATE group_chats SET creator_id = ? WHERE id = ?').run(successor.user_id, groupId);
    }

    if (!groupDisbanded && targetUser) {
      insertSystemMessage(
        db,
        groupId,
        actorId,
        isSelfLeave
          ? `@${targetUser.username} left the group`
          : `@${req.user!.username} removed @${targetUser.username}`
      );
    }
  })();

  res.json({ ok: true, groupDisbanded });
});

// DELETE /api/groups/:groupId — owner disbands entire group
router.delete('/:groupId', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  if (!Number.isInteger(groupId) || groupId <= 0) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }

  const db = getDb();
  const actorMem = getMembership(db, groupId, req.user!.id);
  if (!actorMem || actorMem.role !== 'owner') {
    res.status(403).json({ error: 'Only the group creator can disband the group.' });
    return;
  }

  db.prepare('DELETE FROM group_chats WHERE id = ?').run(groupId);
  res.json({ ok: true });
});

// POST /api/groups/:groupId/messages — send message, media, view-once, or poll
router.post('/:groupId/messages', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const parsed = sendGroupMessageSchema.safeParse(req.body);
  if (!Number.isInteger(groupId) || groupId <= 0 || !parsed.success) {
    res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Invalid message payload.' });
    return;
  }

  const db = getDb();
  const senderId = req.user!.id;
  const membership = getMembership(db, groupId, senderId);
  if (!membership) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  const groupRow = db
    .prepare('SELECT id, name, only_admins_send FROM group_chats WHERE id = ?')
    .get(groupId) as { id: number; name: string; only_admins_send: number } | undefined;
  if (!groupRow) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  if (groupRow.only_admins_send === 1 && !isAdminRole(membership.role)) {
    res.status(403).json({ error: 'Only group admins can send messages in this group.' });
    return;
  }

  const { body, replyToId, mediaUrl, mediaKind, viewOnce, poll } = parsed.data;
  const isViewOnce = Boolean(viewOnce && mediaUrl && (mediaKind === 'image' || mediaKind === 'video'));
  if (!body && !mediaUrl && !poll) {
    res.status(400).json({ error: 'Write a message, attach media, or create a poll.' });
    return;
  }

  if (replyToId) {
    const replyExists = db
      .prepare('SELECT 1 FROM group_messages WHERE id = ? AND group_id = ? AND unsent_at IS NULL')
      .get(replyToId, groupId);
    if (!replyExists) {
      res.status(404).json({ error: 'The message you are replying to is unavailable.' });
      return;
    }
  }

  const now = Date.now();
  const messageId = db.transaction(() => {
    let pollId: number | null = null;
    if (poll) {
      const pollInfo = db
        .prepare(`
          INSERT INTO group_polls (group_id, creator_id, question, options_json, allow_multiple, closed, created_at)
          VALUES (?, ?, ?, ?, ?, 0, ?)
        `)
        .run(groupId, senderId, poll.question, JSON.stringify(poll.options), poll.allowMultiple ? 1 : 0, now);
      pollId = Number(pollInfo.lastInsertRowid);
    }

    const msgInfo = db
      .prepare(`
        INSERT INTO group_messages (
          group_id, sender_id, body, media_url, media_kind, reply_to_id, view_once, poll_id, is_system, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `)
      .run(
        groupId,
        senderId,
        poll ? poll.question : body,
        mediaUrl || null,
        mediaKind || null,
        replyToId || null,
        isViewOnce ? 1 : 0,
        pollId,
        now
      );

    db.prepare('UPDATE group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?').run(
      now,
      groupId,
      senderId
    );
    return Number(msgInfo.lastInsertRowid);
  })();

  // Notify unmuted group members
  const recipients = db
    .prepare('SELECT user_id FROM group_members WHERE group_id = ? AND user_id != ? AND muted = 0')
    .all(groupId, senderId) as Array<{ user_id: number }>;

  const previewText = poll
    ? `Poll: ${poll.question}`
    : body
      ? body.slice(0, 120)
      : isViewOnce
        ? `Sent a view-once ${mediaKind === 'video' ? 'video' : 'photo'}`
        : mediaKind === 'audio'
          ? 'Sent a voice message'
          : 'Sent an attachment';

  for (const r of recipients.slice(0, 25)) {
    createAndPushNotification({
      recipientId: r.user_id,
      actorId: senderId,
      type: 'message',
      title: `${groupRow.name}`,
      body: `@${req.user!.username}: ${previewText}`,
      targetUrl: `/messages?group=${groupId}`,
    });
  }

  const allMemberIds = (
    db.prepare('SELECT user_id FROM group_members WHERE group_id = ?').all(groupId) as Array<{ user_id: number }>
  ).map((m) => m.user_id);
  emitRealtimeEvent(allMemberIds, 'group:new', {
    groupId,
    messageId,
    senderId,
    createdAt: now,
  });

  res.status(201).json({ messageId });
});

// POST /api/groups/:groupId/polls/:pollId/vote — vote or toggle option in a group poll
router.post('/:groupId/polls/:pollId/vote', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const pollId = Number(req.params.pollId);
  const parsed = voteSchema.safeParse(req.body);
  if (!Number.isInteger(groupId) || !Number.isInteger(pollId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid poll vote.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  if (!getMembership(db, groupId, viewerId)) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  const poll = db
    .prepare('SELECT id, options_json, allow_multiple, closed FROM group_polls WHERE id = ? AND group_id = ?')
    .get(pollId, groupId) as
    | { id: number; options_json: string; allow_multiple: number; closed: number }
    | undefined;
  if (!poll) {
    res.status(404).json({ error: 'Poll not found.' });
    return;
  }
  if (poll.closed === 1) {
    res.status(400).json({ error: 'This poll is closed.' });
    return;
  }

  let optionsCount = 0;
  try {
    optionsCount = (JSON.parse(poll.options_json) as unknown[]).length;
  } catch {
    optionsCount = 0;
  }
  if (parsed.data.optionIndex < 0 || parsed.data.optionIndex >= optionsCount) {
    res.status(400).json({ error: 'Invalid poll option.' });
    return;
  }

  const existing = db
    .prepare('SELECT 1 FROM group_poll_votes WHERE poll_id = ? AND user_id = ? AND option_index = ?')
    .get(pollId, viewerId, parsed.data.optionIndex);

  if (poll.allow_multiple === 1) {
    if (existing) {
      db.prepare('DELETE FROM group_poll_votes WHERE poll_id = ? AND user_id = ? AND option_index = ?').run(
        pollId,
        viewerId,
        parsed.data.optionIndex
      );
    } else {
      db.prepare(
        'INSERT INTO group_poll_votes (poll_id, user_id, option_index, created_at) VALUES (?, ?, ?, ?)'
      ).run(pollId, viewerId, parsed.data.optionIndex, Date.now());
    }
  } else {
    db.prepare('DELETE FROM group_poll_votes WHERE poll_id = ? AND user_id = ?').run(pollId, viewerId);
    if (!existing) {
      db.prepare(
        'INSERT INTO group_poll_votes (poll_id, user_id, option_index, created_at) VALUES (?, ?, ?, ?)'
      ).run(pollId, viewerId, parsed.data.optionIndex, Date.now());
    }
  }

  res.json({ ok: true });
});

// POST /api/groups/:groupId/polls/:pollId/close — close poll (creator or admin/owner)
router.post('/:groupId/polls/:pollId/close', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const pollId = Number(req.params.pollId);
  if (!Number.isInteger(groupId) || !Number.isInteger(pollId)) {
    res.status(400).json({ error: 'Invalid poll ID.' });
    return;
  }
  const db = getDb();
  const membership = getMembership(db, groupId, req.user!.id);
  const poll = db
    .prepare('SELECT creator_id FROM group_polls WHERE id = ? AND group_id = ?')
    .get(pollId, groupId) as { creator_id: number } | undefined;
  if (!membership || !poll) {
    res.status(404).json({ error: 'Poll not found.' });
    return;
  }
  if (poll.creator_id !== req.user!.id && !isAdminRole(membership.role)) {
    res.status(403).json({ error: 'Only the poll creator or group admins can close this poll.' });
    return;
  }
  db.prepare('UPDATE group_polls SET closed = 1 WHERE id = ?').run(pollId);
  res.json({ ok: true });
});

// POST /api/groups/:groupId/pin/:messageId — pin or unpin announcement (admin/owner)
router.post('/:groupId/pin/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const messageId = Number(req.params.messageId);
  if (!Number.isInteger(groupId) || !Number.isInteger(messageId) || messageId < 0) {
    res.status(400).json({ error: 'Invalid pin target.' });
    return;
  }

  const db = getDb();
  const membership = getMembership(db, groupId, req.user!.id);
  if (!membership || !isAdminRole(membership.role)) {
    res.status(403).json({ error: 'Only group admins can pin or unpin announcements.' });
    return;
  }

  const groupRow = db.prepare('SELECT pinned_message_id FROM group_chats WHERE id = ?').get(groupId) as
    | { pinned_message_id: number | null }
    | undefined;
  if (!groupRow) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  if (messageId === 0 || groupRow.pinned_message_id === messageId) {
    db.prepare('UPDATE group_chats SET pinned_message_id = NULL WHERE id = ?').run(groupId);
    insertSystemMessage(db, groupId, req.user!.id, `@${req.user!.username} unpinned the announcement`);
    res.json({ pinnedMessageId: null });
    return;
  }

  const msg = db
    .prepare('SELECT id FROM group_messages WHERE id = ? AND group_id = ? AND unsent_at IS NULL')
    .get(messageId, groupId);
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }

  db.prepare('UPDATE group_chats SET pinned_message_id = ? WHERE id = ?').run(messageId, groupId);
  insertSystemMessage(db, groupId, req.user!.id, `@${req.user!.username} pinned a message`);
  res.json({ pinnedMessageId: messageId });
});

// POST /api/groups/:groupId/messages/:messageId/reaction — toggle reaction
router.post('/:groupId/messages/:messageId/reaction', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const messageId = Number(req.params.messageId);
  const parsed = reactionSchema.safeParse(req.body);
  if (!Number.isInteger(groupId) || !Number.isInteger(messageId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid reaction.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  if (!getMembership(db, groupId, viewerId)) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  const msg = db
    .prepare('SELECT id FROM group_messages WHERE id = ? AND group_id = ? AND unsent_at IS NULL AND is_system = 0')
    .get(messageId, groupId);
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }

  const existing = db
    .prepare('SELECT emoji FROM group_message_reactions WHERE message_id = ? AND user_id = ?')
    .get(messageId, viewerId) as { emoji: string } | undefined;

  let emoji: string | null = parsed.data.emoji;
  if (existing?.emoji === emoji) {
    db.prepare('DELETE FROM group_message_reactions WHERE message_id = ? AND user_id = ?').run(messageId, viewerId);
    emoji = null;
  } else {
    db.prepare(`
      INSERT INTO group_message_reactions (message_id, user_id, emoji, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at
    `).run(messageId, viewerId, emoji, Date.now());
  }

  res.json({ emoji });
});

// PATCH /api/groups/:groupId/messages/:messageId — edit own message
router.patch('/:groupId/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const messageId = Number(req.params.messageId);
  const parsed = z.object({ body: z.string().trim().min(1).max(1200) }).safeParse(req.body);
  if (!Number.isInteger(groupId) || !Number.isInteger(messageId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid edit.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  if (!getMembership(db, groupId, viewerId)) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  const msg = db
    .prepare('SELECT sender_id, is_system, unsent_at, created_at FROM group_messages WHERE id = ? AND group_id = ?')
    .get(messageId, groupId) as
    | { sender_id: number; is_system: number; unsent_at: number | null; created_at: number }
    | undefined;
  if (!msg || msg.sender_id !== viewerId || msg.is_system === 1 || msg.unsent_at) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  if (Date.now() - msg.created_at > 15 * 60 * 1000) {
    res.status(400).json({ error: 'Messages can only be edited for 15 minutes after sending.' });
    return;
  }

  const editedAt = Date.now();
  db.prepare('UPDATE group_messages SET body = ?, edited_at = ? WHERE id = ?').run(parsed.data.body, editedAt, messageId);
  res.json({ id: messageId, body: parsed.data.body, editedAt });
});

// DELETE /api/groups/:groupId/messages/:messageId — sender unsends OR admin/owner moderates any message
router.delete('/:groupId/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const messageId = Number(req.params.messageId);
  if (!Number.isInteger(groupId) || !Number.isInteger(messageId)) {
    res.status(400).json({ error: 'Invalid message ID.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  const membership = getMembership(db, groupId, viewerId);
  if (!membership) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  const msg = db
    .prepare('SELECT sender_id, is_system, unsent_at FROM group_messages WHERE id = ? AND group_id = ?')
    .get(messageId, groupId) as { sender_id: number; is_system: number; unsent_at: number | null } | undefined;
  if (!msg || msg.is_system === 1 || msg.unsent_at) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }

  if (msg.sender_id !== viewerId && !isAdminRole(membership.role)) {
    res.status(403).json({ error: 'Only the sender or a group admin can remove this message.' });
    return;
  }

  const unsentAt = Date.now();
  db.transaction(() => {
    db.prepare(`
      UPDATE group_messages
      SET body = '', media_url = NULL, media_kind = NULL, poll_id = NULL, unsent_at = ?
      WHERE id = ?
    `).run(unsentAt, messageId);
    db.prepare('DELETE FROM group_message_reactions WHERE message_id = ?').run(messageId);
    db.prepare('UPDATE group_chats SET pinned_message_id = NULL WHERE id = ? AND pinned_message_id = ?').run(
      groupId,
      messageId
    );
  })();

  res.json({ id: messageId, isUnsent: true, unsentAt });
});

// POST /api/groups/:groupId/messages/:messageId/view-once — per-member one-time media open
router.post('/:groupId/messages/:messageId/view-once', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const messageId = Number(req.params.messageId);
  if (!Number.isInteger(groupId) || !Number.isInteger(messageId)) {
    res.status(400).json({ error: 'Invalid message ID.' });
    return;
  }

  const db = getDb();
  const viewerId = req.user!.id;
  if (!getMembership(db, groupId, viewerId)) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }

  const msg = db
    .prepare('SELECT sender_id, media_url, media_kind, view_once, unsent_at FROM group_messages WHERE id = ? AND group_id = ?')
    .get(messageId, groupId) as
    | {
        sender_id: number;
        media_url: string | null;
        media_kind: 'image' | 'video' | 'audio' | null;
        view_once: number;
        unsent_at: number | null;
      }
    | undefined;

  if (!msg || msg.unsent_at || msg.view_once !== 1 || !msg.media_url) {
    res.status(404).json({ error: 'View-once media not found.' });
    return;
  }
  if (msg.sender_id === viewerId) {
    res.status(403).json({ error: 'Only group recipients can open a View Once item.' });
    return;
  }

  const already = db
    .prepare('SELECT 1 FROM group_view_once_opens WHERE message_id = ? AND user_id = ?')
    .get(messageId, viewerId);
  if (already) {
    res.status(410).json({ error: 'You have already opened this view-once media.', expired: true });
    return;
  }

  const now = Date.now();
  db.prepare('INSERT INTO group_view_once_opens (message_id, user_id, opened_at) VALUES (?, ?, ?)').run(
    messageId,
    viewerId,
    now
  );

  res.json({
    mediaUrl: msg.media_url,
    mediaKind: msg.media_kind,
    openedAt: now,
  });
});

// PATCH /api/groups/:groupId/members/:userId/nickname — set or clear a circle nickname for a member
router.patch('/:groupId/members/:userId/nickname', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  const targetUserId = Number(req.params.userId);
  const parsed = z.object({ nickname: z.string().trim().max(40) }).safeParse(req.body);
  if (!Number.isInteger(groupId) || !Number.isInteger(targetUserId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid nickname update.' });
    return;
  }

  const db = getDb();
  const actorId = req.user!.id;
  const actorMem = getMembership(db, groupId, actorId);
  const targetMem = getMembership(db, groupId, targetUserId);
  if (!actorMem || !targetMem) {
    res.status(404).json({ error: 'Member not found in this circle.' });
    return;
  }

  const groupRow = db
    .prepare('SELECT only_admins_edit FROM group_chats WHERE id = ?')
    .get(groupId) as { only_admins_edit: number } | undefined;
  if (groupRow?.only_admins_edit === 1 && actorId !== targetUserId && !isAdminRole(actorMem.role)) {
    res.status(403).json({ error: 'Only circle admins can set nicknames for other members.' });
    return;
  }

  const nick = parsed.data.nickname;
  db.prepare('UPDATE group_members SET nickname = ? WHERE group_id = ? AND user_id = ?').run(
    nick,
    groupId,
    targetUserId
  );

  const targetUser = db.prepare('SELECT username FROM users WHERE id = ?').get(targetUserId) as
    | { username: string }
    | undefined;
  if (targetUser) {
    insertSystemMessage(
      db,
      groupId,
      actorId,
      nick
        ? `@${req.user!.username} set @${targetUser.username}'s nickname to "${nick}"`
        : `@${req.user!.username} cleared @${targetUser.username}'s nickname`
    );
  }

  res.json({ ok: true, nickname: nick });
});

// POST /api/groups/:groupId/mark-unread — mark group chat unread for current member
router.post('/:groupId/mark-unread', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  if (!Number.isInteger(groupId) || groupId <= 0) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  const db = getDb();
  const viewerId = req.user!.id;
  const mem = getMembership(db, groupId, viewerId);
  if (!mem) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }
  const latest = db
    .prepare('SELECT created_at FROM group_messages WHERE group_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(groupId) as { created_at: number } | undefined;
  const backAt = latest ? Math.max(0, latest.created_at - 1000) : 0;
  db.prepare('UPDATE group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?').run(
    backAt,
    groupId,
    viewerId
  );
  res.json({ ok: true });
});

// POST /api/groups/:groupId/leave — convenience endpoint to leave a group
router.post('/:groupId/leave', requireAuth, (req: AuthedRequest, res) => {
  const groupId = Number(req.params.groupId);
  if (!Number.isInteger(groupId) || groupId <= 0) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  const db = getDb();
  const viewerId = req.user!.id;
  const mem = getMembership(db, groupId, viewerId);
  if (!mem) {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }
  db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(groupId, viewerId);
  insertSystemMessage(db, groupId, viewerId, `@${req.user!.username} left the group`);
  res.json({ ok: true });
});

export default router;
