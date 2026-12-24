import {
  get,
  increment,
  off,
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  set,
  serverTimestamp,
  update,
  type DatabaseReference,
  type Unsubscribe,
} from 'firebase/database';
import { ensureFirebaseSession, getFirebaseDatabase } from './firebase';
import { apiRequest } from './api';

export interface FirebaseChatMessage {
  id: string;
  senderId: number;
  text: string;
  mediaUrl?: string | null;
  mediaType?: 'text' | 'image' | 'video' | 'audio';
  replyTo?: { messageId: string; senderName: string; snippet: string } | null;
  reactions?: Record<string, string>;
  isEdited?: boolean;
  isUnsent?: boolean;
  seenBy?: Record<string, boolean>;
  createdAt?: number;
}

export function getFirebaseChatId(firstUserId: number, secondUserId: number): string {
  return [firstUserId, secondUserId].sort((a, b) => a - b).join('_');
}

async function getChatRoot(chatId: string): Promise<DatabaseReference | null> {
  const database = getFirebaseDatabase();
  if (!database) return null;
  await ensureFirebaseSession();
  return ref(database, `chats/${chatId}`);
}

export async function sendFirebaseMessage(input: {
  chatId: string;
  senderId: number;
  recipientId: number;
  text: string;
  mediaUrl?: string;
  mediaType?: 'text' | 'image' | 'video' | 'audio';
  replyTo?: FirebaseChatMessage['replyTo'];
}): Promise<FirebaseChatMessage> {
  const database = getFirebaseDatabase();
  if (!database) {
    return {
      id: `local_${Date.now()}`,
      senderId: input.senderId,
      text: input.text,
      mediaUrl: input.mediaUrl ?? null,
      mediaType: input.mediaType || 'text',
      replyTo: input.replyTo || null,
      reactions: {},
      isEdited: false,
      isUnsent: false,
      seenBy: { [String(input.senderId)]: true },
      createdAt: Date.now(),
    };
  }
  await getChatRoot(input.chatId);
  const messageRef = push(ref(database, `chats/${input.chatId}/messages`));
  const message: FirebaseChatMessage = {
    id: messageRef.key!,
    senderId: input.senderId,
    text: input.text,
    mediaUrl: input.mediaUrl ?? null,
    mediaType: input.mediaType || 'text',
    replyTo: input.replyTo || null,
    reactions: {},
    isEdited: false,
    isUnsent: false,
    seenBy: { [String(input.senderId)]: true },
    createdAt: Date.now(),
  };

  await update(ref(database), {
    [`chats/${input.chatId}/messages/${message.id}`]: message,
    [`chats/${input.chatId}/participants`]: [input.senderId, input.recipientId],
    [`chats/${input.chatId}/lastMessage`]: input.text || (input.mediaType === 'audio' ? 'Voice message' : 'Media'),
    [`chats/${input.chatId}/lastUpdated`]: serverTimestamp(),
    [`chats/${input.chatId}/unreadCount/${input.recipientId}`]: increment(1),
  });
  return message;
}

export function listenToFirebaseMessages(chatId: string, listener: (messages: FirebaseChatMessage[]) => void): Unsubscribe {
  const database = getFirebaseDatabase();
  if (!database) return () => {};
  const messagesRef = ref(database, `chats/${chatId}/messages`);
  return onValue(messagesRef, (snapshot) => {
    const value = snapshot.val() as Record<string, FirebaseChatMessage> | null;
    const messages = value
      ? Object.entries(value).map(([id, message]) => ({ ...message, id })).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
      : [];
    listener(messages);
  });
}

export async function editFirebaseMessage(chatId: string, messageId: string, text: string): Promise<void> {
  const database = getFirebaseDatabase();
  if (!database) return;
  await getChatRoot(chatId);
  await update(ref(database, `chats/${chatId}/messages/${messageId}`), {
    text,
    isEdited: true,
  });
}

export async function unsendFirebaseMessage(chatId: string, messageId: string, _mediaUrl?: string): Promise<void> {
  const database = getFirebaseDatabase();
  if (!database) return;
  await getChatRoot(chatId);
  await update(ref(database, `chats/${chatId}/messages/${messageId}`), {
    text: '',
    mediaUrl: null,
    isUnsent: true,
  });
}

export async function toggleFirebaseReaction(
  chatId: string,
  messageId: string,
  userId: number,
  emoji: string
): Promise<void> {
  const database = getFirebaseDatabase();
  if (!database) return;
  await getChatRoot(chatId);
  const reactionRef = ref(database, `chats/${chatId}/messages/${messageId}/reactions/${userId}`);
  const snapshot = await get(reactionRef);
  if (snapshot.val() === emoji) {
    await remove(reactionRef);
  } else {
    await set(reactionRef, emoji);
  }
}

export async function setFirebaseTyping(chatId: string, userId: number, isTyping: boolean): Promise<void> {
  const database = getFirebaseDatabase();
  if (!database) return;
  await getChatRoot(chatId);
  const typingRef = ref(database, `chats/${chatId}/typingUsers/${userId}`);
  await set(typingRef, isTyping);
  if (isTyping) await onDisconnect(typingRef).set(false);
}

export function listenToFirebaseTyping(
  chatId: string,
  peerId: number,
  listener: (isTyping: boolean) => void
): Unsubscribe {
  const database = getFirebaseDatabase();
  if (!database) return () => {};
  const typingRef = ref(database, `chats/${chatId}/typingUsers/${peerId}`);
  return onValue(typingRef, (snapshot) => listener(snapshot.val() === true));
}

export async function markFirebaseChatSeen(chatId: string, userId: number): Promise<void> {
  const database = getFirebaseDatabase();
  if (!database) return;
  await getChatRoot(chatId);
  await update(ref(database, `chats/${chatId}/unreadCount`), { [userId]: 0 });
  const messagesRef = ref(database, `chats/${chatId}/messages`);
  const snapshot = await get(messagesRef);
  const value = snapshot.val() as Record<string, FirebaseChatMessage> | null;
  if (!value) return;
  await Promise.all(Object.entries(value).map(([id]) =>
    update(ref(database, `chats/${chatId}/messages/${id}/seenBy`), {
      [String(userId)]: true,
    })
  ));
}

export async function setFirebasePresence(userId: number, online: boolean): Promise<() => void> {
  const database = getFirebaseDatabase();
  if (!database) return () => {};
  await ensureFirebaseSession();
  const presenceRef = ref(database, `presence/${userId}`);
  await set(presenceRef, {
    online,
    lastSeen: serverTimestamp(),
  });
  const disconnectRef = onDisconnect(presenceRef);
  await disconnectRef.set({ online: false, lastSeen: serverTimestamp() });
  return () => {
    off(presenceRef);
  };
}

export function listenToFirebasePresence(userId: number, listener: (online: boolean, lastSeen?: number) => void): Unsubscribe {
  const database = getFirebaseDatabase();
  if (!database) return () => {};
  const presenceRef = ref(database, `presence/${userId}`);
  return onValue(presenceRef, (snapshot) => {
    const value = snapshot.val() as { online?: boolean; lastSeen?: number } | null;
    listener(Boolean(value?.online), value?.lastSeen);
  });
}

export async function uploadFirebaseChatMedia(
  _chatId: string,
  file: File,
  onProgress?: (progress: number) => void
): Promise<{ mediaUrl: string; mediaType: 'image' | 'video' | 'audio' }> {
  const formData = new FormData();
  formData.append('media', file);
  const uploaded = await apiRequest<{ mediaUrl: string; mediaKind: 'image' | 'video' | 'audio' }>(
    '/api/messages/upload',
    { method: 'POST', body: formData }
  );
  onProgress?.(1);
  return { mediaUrl: uploaded.mediaUrl, mediaType: uploaded.mediaKind };
}
