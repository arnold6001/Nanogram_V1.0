export type ThemeMode = 'light' | 'dark';

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  phoneNumber?: string;
  displayName: string;
  bio: string;
  avatarUrl: string;
  role?: 'user' | 'admin';
  isVerified: boolean;
  hasBadge?: boolean;
  isPrivate?: boolean;
  showActivity?: boolean;
  themePreference: ThemeMode;
  createdAt: number;
}

export interface UserSummary {
  id: number;
  username: string;
  displayName: string;
  bio?: string;
  avatarUrl: string;
  hasBadge?: boolean;
  nantaggersCount?: number;
  isNantagged: boolean;
  followStatus?: 'none' | 'pending' | 'following';
  isPrivate?: boolean;
  isSelf?: boolean;
}

export interface PostTag {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  hasBadge?: boolean;
  x: number;
  y: number;
}

export interface PostItem {
  id: number;
  postType: 'post' | 'insight';
  caption: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  sharesCount: number;
  likesCount: number;
  commentsCount: number;
  isLiked: boolean;
  isSaved?: boolean;
  createdAt: number;
  taggedUsers?: PostTag[];
  author: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge?: boolean;
    isNantagged: boolean;
    followStatus?: 'none' | 'pending' | 'following';
  };
}

export interface CommentItem {
  id: number;
  postId: number;
  body: string;
  createdAt: number;
  canDelete?: boolean;
  author: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge?: boolean;
  };
}

export interface ChronicleReactionBreakdown {
  emoji: string;
  count: number;
}

export interface ChronicleCommentItem {
  id: number;
  chronicleId: number;
  body: string;
  createdAt: number;
  canDelete?: boolean;
  author: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge?: boolean;
  };
}

export interface ChronicleTextOverlay {
  id: string;
  text: string;
  x: number; // 0..100 percent
  y: number; // 0..100 percent
  color: string;
  bgStyle: 'none' | 'solid' | 'translucent';
  fontStyle: 'classic' | 'modern' | 'neon' | 'typewriter' | 'strong';
  align: 'left' | 'center' | 'right';
  size: number; // px relative to preview
  rotation: number; // degrees
}

export interface ChronicleStickerOverlay {
  id: string;
  type: 'emoji' | 'mention' | 'location' | 'time' | 'hashtag' | 'question' | 'music';
  text: string;
  subText?: string;
  x: number; // 0..100 percent
  y: number; // 0..100 percent
  scale: number;
  rotation: number;
  style?: 'light' | 'dark' | 'gradient';
}

export interface ChronicleEditorMeta {
  filterCss?: string;
  filterName?: string;
  rotation?: number;
  flipX?: boolean;
  zoom?: number;
  fitMode?: 'cover' | 'contain';
  vignette?: number;
  texts?: ChronicleTextOverlay[];
  stickers?: ChronicleStickerOverlay[];
  bakedImage?: boolean;
  pollPosition?: { x: number; y: number };
}

export interface ChroniclePoll {
  question: string;
  optionA: string;
  optionB: string;
  votesA: number;
  votesB: number;
  myVote: 'a' | 'b' | null;
}

export interface ChronicleItem {
  id: number;
  caption: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  audioUrl?: string;
  audioTitle?: string;
  audioArtist?: string;
  editorMeta?: ChronicleEditorMeta | null;
  audience?: 'public' | 'close_friends';
  poll?: ChroniclePoll | null;
  expiresAt: number;
  createdAt: number;
  reactionsCount?: number;
  commentsCount?: number;
  myReaction?: string | null;
  reactionBreakdown?: ChronicleReactionBreakdown[];
}

export interface ChronicleGroup {
  user: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge?: boolean;
  };
  items: ChronicleItem[];
}

export interface UserProfile {
  id: number;
  username: string;
  displayName: string;
  bio: string;
  avatarUrl: string;
  hasBadge?: boolean;
  createdAt: number;
  nantagCount: number;
  nantaggersCount: number;
  postsCount: number;
  insightsCount: number;
  isNantagged: boolean;
  followStatus?: 'none' | 'pending' | 'following';
  isPrivate?: boolean;
  canViewPosts?: boolean;
  isSelf: boolean;
}

export interface ConversationItem {
  peer: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge?: boolean;
  };
  lastMessage: {
    id: number;
    fromSelf: boolean;
    body: string;
    createdAt: number;
  };
  unreadCount: number;
}

export interface DirectMessage {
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
  reactions: Array<{ emoji: string; count: number; reactedByMe: boolean }>;
  sharedPost: {
    id: number;
    postType: 'post' | 'insight';
    caption: string;
    mediaUrl: string;
    mediaKind: 'image' | 'video';
    authorUsername: string;
    authorAvatarUrl: string;
  } | null;
}

export interface AdminUserRow {
  id: number;
  username: string;
  email: string;
  phoneNumber?: string;
  displayName: string;
  avatarUrl: string;
  role: 'user' | 'admin';
  isVerified: boolean;
  hasBadge: boolean;
  isBanned: boolean;
  postsCount: number;
  chroniclesCount: number;
  createdAt: number;
}

export interface AdminLogRow {
  id: number;
  level: 'info' | 'warning' | 'error';
  category: string;
  action: string;
  actorUsername: string | null;
  targetLabel: string | null;
  details: string;
  ipAddress: string;
  createdAt: number;
}

export interface NotificationItem {
  id: number;
  type: 'message' | 'like' | 'comment' | 'nantag' | 'share' | 'badge' | 'admin' | 'system';
  title: string;
  body: string;
  targetUrl: string;
  readAt: number | null;
  createdAt: number;
  actor: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge?: boolean;
  } | null;
  postPreview: {
    id: number;
    mediaUrl: string;
    mediaKind: 'image' | 'video';
    postType: 'post' | 'insight';
  } | null;
}

