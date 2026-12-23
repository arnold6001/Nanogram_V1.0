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
import { deleteObject, getDownloadURL, ref as storageRef, uploadBytesResumable } from 'firebase/storage';
import { ensureFirebaseSession, getFirebaseDatabase, getFirebaseStorage } from './firebase';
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

async function getChatRoot(chatId: string): Promise<DatabaseReference> {
  await ensureFirebaseSession();
  return ref(getFirebaseDatabase(), `chats/${chatId}`);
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
  const chatRoot = await getChatRoot(input.chatId);
  const messageRef = push(ref(getFirebaseDatabase(), `chats/${input.chatId}/messages`));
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

  await update(ref(getFirebaseDatabase()), {
    [`chats/${input.chatId}/messages/${message.id}`]: message,
    [`chats/${input.chatId}/participants`]: [input.senderId, input.recipientId],
    [`chats/${input.chatId}/lastMessage`]: input.text || (input.mediaType === 'audio' ? 'Voice message' : 'Media'),
    [`chats/${input.chatId}/lastUpdated`]: serverTimestamp(),
    [`chats/${input.chatId}/unreadCount/${input.recipientId}`]: increment(1),
  });
  return message;
}

export function listenToFirebaseMessages(chatId: string, listener: (messages: FirebaseChatMessage[]) => void): Unsubscribe {
  const messagesRef = ref(getFirebaseDatabase(), `chats/${chatId}/messages`);
  return onValue(messagesRef, (snapshot) => {
    const value = snapshot.val() as Record<string, FirebaseChatMessage> | null;
    const messages = value
      ? Object.entries(value).map(([id, message]) => ({ ...message, id })).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
      : [];
    listener(messages);
  });
}

export async function editFirebaseMessage(chatId: string, messageId: string, text: string): Promise<void> {
  await getChatRoot(chatId);
  await update(ref(getFirebaseDatabase(), `chats/${chatId}/messages/${messageId}`), {
    text,
    isEdited: true,
  });
}

export async function unsendFirebaseMessage(chatId: string, messageId: string, mediaUrl?: string): Promise<void> {
  await getChatRoot(chatId);
  await update(ref(getFirebaseDatabase(), `chats/${chatId}/messages/${messageId}`), {
    text: '',
    mediaUrl: null,
    isUnsent: true,
  });
  if (mediaUrl) {
    try {
      const pathname = new URL(mediaUrl).pathname;
      const marker = '/o/';
      const encodedPath = pathname.includes(marker) ? pathname.split(marker)[1].split('?')[0] : '';
      if (encodedPath) await deleteObject(storageRef(getFirebaseStorage(), decodeURIComponent(encodedPath)));
    } catch {
      // A missing Storage object is already gone.
    }
  }
}

export async function toggleFirebaseReaction(
  chatId: string,
  messageId: string,
  userId: number,
  emoji: string
): Promise<void> {
  await getChatRoot(chatId);
  const reactionRef = ref(getFirebaseDatabase(), `chats/${chatId}/messages/${messageId}/reactions/${userId}`);
  const snapshot = await get(reactionRef);
  if (snapshot.val() === emoji) {
    await remove(reactionRef);
  } else {
    await set(reactionRef, emoji);
  }
}

export async function setFirebaseTyping(chatId: string, userId: number, isTyping: boolean): Promise<void> {
  await getChatRoot(chatId);
  const typingRef = ref(getFirebaseDatabase(), `chats/${chatId}/typingUsers/${userId}`);
  await set(typingRef, isTyping);
  if (isTyping) await onDisconnect(typingRef).set(false);
}

export function listenToFirebaseTyping(
  chatId: string,
  peerId: number,
  listener: (isTyping: boolean) => void
): Unsubscribe {
  const typingRef = ref(getFirebaseDatabase(), `chats/${chatId}/typingUsers/${peerId}`);
  return onValue(typingRef, (snapshot) => listener(snapshot.val() === true));
}

export async function markFirebaseChatSeen(chatId: string, userId: number): Promise<void> {
  await getChatRoot(chatId);
  await update(ref(getFirebaseDatabase(), `chats/${chatId}/unreadCount`), { [userId]: 0 });
  const messagesRef = ref(getFirebaseDatabase(), `chats/${chatId}/messages`);
  const snapshot = await get(messagesRef);
  const value = snapshot.val() as Record<string, FirebaseChatMessage> | null;
  if (!value) return;
  await Promise.all(Object.entries(value).map(([id]) =>
    update(ref(getFirebaseDatabase(), `chats/${chatId}/messages/${id}/seenBy`), {
      [String(userId)]: true,
    })
  ));
}

export async function setFirebasePresence(userId: number, online: boolean): Promise<() => void> {
  await ensureFirebaseSession();
  const database = getFirebaseDatabase();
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
  const presenceRef = ref(getFirebaseDatabase(), `presence/${userId}`);
  return onValue(presenceRef, (snapshot) => {
    const value = snapshot.val() as { online?: boolean; lastSeen?: number } | null;
    listener(Boolean(value?.online), value?.lastSeen);
  });
}

export async function uploadFirebaseChatMedia(
  chatId: string,
  file: File,
  onProgress?: (progress: number) => void
): Promise<{ mediaUrl: string; mediaType: 'image' | 'video' | 'audio' }> {
  const kind: 'image' | 'video' | 'audio' = file.type.startsWith('video/')
    ? 'video'
    : file.type.startsWith('audio/')
      ? 'audio'
      : 'image';
  let firebaseError: unknown;
  try {
    await ensureFirebaseSession();
    const objectRef = storageRef(getFirebaseStorage(), `chat_media/${chatId}/${Date.now()}-${file.name}`);
    const task = uploadBytesResumable(objectRef, file, { contentType: file.type });
    await new Promise<void>((resolve, reject) => {
      task.on('state_changed',
        (snapshot) => onProgress?.(snapshot.bytesTransferred / snapshot.totalBytes),
        reject,
        () => resolve()
      );
    });
    return { mediaUrl: await getDownloadURL(objectRef), mediaType: kind };
  } catch (error) {
    firebaseError = error;
  }

  try {
    const formData = new FormData();
    formData.append('media', file);
    const fallback = await apiRequest<{ mediaUrl: string; mediaKind: 'image' | 'video' | 'audio' }>(
      '/api/messages/upload',
      { method: 'POST', body: formData }
    );
    onProgress?.(1);
    return { mediaUrl: fallback.mediaUrl, mediaType: fallback.mediaKind };
  } catch (fallbackError) {
    const firebaseMessage = firebaseError instanceof Error ? firebaseError.message : 'Firebase Storage upload failed.';
    const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : 'App server upload failed.';
    throw new Error(`Media upload failed. Firebase: ${firebaseMessage} App storage: ${fallbackMessage}`);
  }
}
