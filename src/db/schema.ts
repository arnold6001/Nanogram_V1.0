import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

// Core relational users table (bridges Firebase Auth UID + Nanogram user accounts)
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').unique(), // Firebase Auth UID when linked
  nanogramUserId: integer('nanogram_user_id').unique(),
  username: text('username').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default(''),
  bio: text('bio').notNull().default(''),
  avatarUrl: text('avatar_url').notNull().default(''),
  role: text('role').notNull().default('user'),
  isVerified: boolean('is_verified').notNull().default(false),
  hasBadge: boolean('has_badge').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Permanent relational posts & insights table
export const posts = pgTable('posts', {
  id: serial('id').primaryKey(),
  nanogramPostId: integer('nanogram_post_id').notNull().unique(),
  authorId: integer('author_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  postType: text('post_type').notNull().default('post'),
  caption: text('caption').notNull().default(''),
  mediaUrl: text('media_url').notNull().default(''),
  mediaKind: text('media_kind').notNull().default('image'),
  sharesCount: integer('shares_count').notNull().default(0),
  createdAtMs: bigint('created_at_ms', { mode: 'number' }).notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Permanent relational chronicles metadata table
export const chronicles = pgTable('chronicles', {
  id: serial('id').primaryKey(),
  nanogramChronicleId: integer('nanogram_chronicle_id').notNull().unique(),
  authorId: integer('author_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  caption: text('caption').notNull().default(''),
  mediaUrl: text('media_url').notNull().default(''),
  mediaKind: text('media_kind').notNull().default('image'),
  audioTitle: text('audio_title').notNull().default(''),
  audioArtist: text('audio_artist').notNull().default(''),
  expiresAtMs: bigint('expires_at_ms', { mode: 'number' }).notNull().default(0),
  createdAtMs: bigint('created_at_ms', { mode: 'number' }).notNull().default(0),
});

// Permanent relational messages table (including @nanobot AI conversations)
export const messages = pgTable('messages', {
  id: serial('id').primaryKey(),
  nanogramMessageId: integer('nanogram_message_id').notNull().unique(),
  senderId: integer('sender_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  receiverId: integer('receiver_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  body: text('body').notNull().default(''),
  mediaKind: text('media_kind').notNull().default(''),
  createdAtMs: bigint('created_at_ms', { mode: 'number' }).notNull().default(0),
});

// Permanent 24-hour status notes table
export const statusNotes = pgTable('status_notes', {
  id: serial('id').primaryKey(),
  authorId: integer('author_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  mood: text('mood').notNull().default(''),
  text: text('text').notNull().default(''),
  songTitle: text('song_title').notNull().default(''),
  songArtist: text('song_artist').notNull().default(''),
  songLyrics: text('song_lyrics').notNull().default(''),
  expiresAtMs: bigint('expires_at_ms', { mode: 'number' }).notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Durable full-database snapshot vault stored in Cloud SQL PostgreSQL
// Ensures every table (likes, comments, follows, mutes, push subs, etc.) persists forever across container restarts
export const nanogramSnapshots = pgTable('nanogram_snapshots', {
  id: text('id').primaryKey(),
  checksum: text('checksum').notNull(),
  payloadGzipBase64: text('payload_gzip_base64').notNull(),
  usersCount: integer('users_count').notNull().default(0),
  postsCount: integer('posts_count').notNull().default(0),
  messagesCount: integer('messages_count').notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Durable media blob store in Cloud SQL PostgreSQL so /uploads/* media never vanishes on container sleep/restarts
export const nanogramMediaBlobs = pgTable('nanogram_media_blobs', {
  id: text('id').primaryKey(),
  mimeType: text('mime_type').notNull(),
  dataBase64: text('data_base64').notNull(),
  sizeBytes: integer('size_bytes').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  posts: many(posts),
  chronicles: many(chronicles),
  sentMessages: many(messages, { relationName: 'sent' }),
  receivedMessages: many(messages, { relationName: 'received' }),
}));

export const postsRelations = relations(posts, ({ one }) => ({
  author: one(users, {
    fields: [posts.authorId],
    references: [users.id],
  }),
}));

export const chroniclesRelations = relations(chronicles, ({ one }) => ({
  author: one(users, {
    fields: [chronicles.authorId],
    references: [users.id],
  }),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  sender: one(users, {
    fields: [messages.senderId],
    references: [users.id],
    relationName: 'sent',
  }),
  receiver: one(users, {
    fields: [messages.receiverId],
    references: [users.id],
    relationName: 'received',
  }),
}));
