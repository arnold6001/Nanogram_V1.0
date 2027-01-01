export type ThemeMode = 'light' | 'dark';
export type ProfileAccentTheme = 'default' | 'ocean' | 'sunset' | 'emerald' | 'crimson' | 'gold';
export type EarnedBadgeId = 'verified' | 'early_adopter' | 'streak_master';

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
  profileAccent?: ProfileAccentTheme;
  badges?: EarnedBadgeId[];
  websiteUrl?: string;
  profileSongTitle?: string;
  profileSongArtist?: string;
  profileSongUrl?: string;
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

export interface PostMediaSlide {
  url: string;
  kind: 'image' | 'video';
}

export interface PostItem {
  id: number;
  postType: 'post' | 'insight';
  caption: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  filterUsed?: string;
  mediaGallery?: PostMediaSlide[];
  location?: string;
  isPinned?: boolean;
  isArchived?: boolean;
  hideLikes?: boolean;
  hideShares?: boolean;
  commentsDisabled?: boolean;
  allowReuse?: boolean;
  isViewsPublic?: boolean;
  viewsCount?: number;
  fitMode?: 'cover' | 'contain';
  promptText?: string;
  poll?: {
    question: string;
    optionA: string;
    optionB: string;
    votesA: number;
    votesB: number;
    myVote: 'a' | 'b' | null;
  } | null;
  audioUrl?: string;
  audioTitle?: string;
  audioArtist?: string;
  audioCoverUrl?: string;
  audioStartSec?: number;
  audioDurationSec?: number;
  sharesCount: number;
  repostsCount?: number;
  likesCount: number;
  commentsCount: number;
  isLiked: boolean;
  isReposted?: boolean;
  isSaved?: boolean;
  repostedBy?: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    repostedAt: number;
    note?: string;
  } | null;
  repostedFrom?: {
    postId: number | null;
    authorId: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge?: boolean;
  } | null;
  feedbackStatus?: 'interested' | 'not_interested' | null;
  friendActivity?: Array<{
    userId: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    text: string;
    kind: 'comment' | 'like';
  }>;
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
  parentCommentId?: number | null;
  replyToUsername?: string | null;
  body: string;
  mediaUrl?: string;
  sticker?: string;
  createdAt: number;
  editedAt?: number | null;
  canDelete?: boolean;
  likesCount?: number;
  isLiked?: boolean;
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
  type: 'emoji' | 'mention' | 'location' | 'time' | 'hashtag' | 'question' | 'music' | 'prompt';
  text: string;
  subText?: string;
  promptId?: string;
  x: number; // 0..100 percent
  y: number; // 0..100 percent
  scale: number;
  rotation: number;
  style?: 'light' | 'dark' | 'gradient';
}

export interface ChronicleDrawStroke {
  points: Array<{ x: number; y: number }>;
  color: string;
  size: number;
  kind: 'pen' | 'highlighter' | 'neon';
}

export interface ChronicleEditorMeta {
  filterCss?: string;
  filterName?: string;
  dateStamp?: boolean;
  rotation?: number;
  flipX?: boolean;
  zoom?: number;
  fitMode?: 'cover' | 'contain';
  userPickedFit?: boolean;
  durationSec?: number;
  vignette?: number;
  texts?: ChronicleTextOverlay[];
  stickers?: ChronicleStickerOverlay[];
  drawings?: ChronicleDrawStroke[];
  playbackRate?: number;
  muteVideoAudio?: boolean;
  bakedImage?: boolean;
  pollPosition?: { x: number; y: number };
  trimStartSec?: number;
  trimEndSec?: number;
  isTextOnly?: boolean;
  bgColor?: string;
  text?: string;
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
  promptId?: string;
  promptText?: string;
  promptCount?: number;
  sharedThreadId?: number | null;
  authorUsername?: string;
  authorDisplayName?: string;
  authorAvatarUrl?: string;
  poll?: ChroniclePoll | null;
  unlockAt?: number | null;
  teaserCaption?: string;
  isLocked?: boolean;
  isUnlockSubscribed?: boolean;
  expiresAt: number;
  createdAt: number;
  reactionsCount?: number;
  commentsCount?: number;
  viewsCount?: number;
  viewerAvatars?: Array<{ id: number; avatarUrl: string; displayName: string }>;
  hasViewed?: boolean;
  myReaction?: string | null;
  reactionBreakdown?: ChronicleReactionBreakdown[];
  isSponsored?: boolean;
  adId?: number;
  adTargetUrl?: string;
  adCtaLabel?: string;
  repostedFrom?: {
    chronicleId: number | null;
    authorId: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge?: boolean;
  } | null;
}

export interface ChronicleViewerEntry {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  hasBadge: boolean;
  viewedAt: number;
  reactionEmoji: string | null;
  hasActiveChronicle: boolean;
  isHidden: boolean;
}

export interface SharedChronicleThreadInfo {
  id: number;
  title: string;
  creatorId: number;
  memberCount: number;
  members: Array<{
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
  }>;
}

export interface ChronicleGroup {
  user: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge?: boolean;
  };
  sharedThread?: SharedChronicleThreadInfo | null;
  isSponsored?: boolean;
  adId?: number;
  adTargetUrl?: string;
  adCtaLabel?: string;
  items: ChronicleItem[];
}

export interface AdItem {
  id: number;
  postId: number | null;
  chronicleId: number | null;
  placement: 'post' | 'insight' | 'chronicle';
  caption: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  targetUrl: string;
  ctaLabel: string;
  algorithm: 'balanced' | 'engagement' | 'reach' | 'boost';
  frequencyEvery: number;
  targetAudience: 'all' | 'high_engagement' | 'new_users' | 'creators';
  priority: number;
  isActive: boolean;
  isPinnedTop?: boolean;
  startsAt: number;
  endsAt: number | null;
  impressionsCount: number;
  clicksCount: number;
  ctr: number;
  createdAt: number;
  advertiser: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: boolean;
  };
}

export interface AdSettings {
  feedAdsEnabled: boolean;
  feedFrequency: number;
  hideForVerified: boolean;
  adsensePublisherId: string;
  adsenseSlotId: string;
  customBannerUrl: string;
  customBannerTargetUrl: string;
  customBannerTitle: string;
}

export interface PublicAdSettings {
  adsensePublisherId: string;
  adsenseSlotId: string;
  customBannerUrl: string;
  customBannerTargetUrl: string;
  customBannerTitle: string;
  feedFrequency: number;
}

export interface UserProfile {
  id: number;
  username: string;
  displayName: string;
  bio: string;
  avatarUrl: string;
  hasBadge?: boolean;
  profileAccent?: ProfileAccentTheme;
  badges?: EarnedBadgeId[];
  createdAt: number;
  nantagCount: number;
  nantaggersCount: number;
  postsCount: number;
  insightsCount: number;
  isNantagged: boolean;
  nantagsViewer?: boolean;
  followStatus?: 'none' | 'pending' | 'following';
  isPrivate?: boolean;
  isOnline?: boolean;
  lastActiveAt?: number | null;
  canViewPosts?: boolean;
  websiteUrl?: string;
  profileSongTitle?: string;
  profileSongArtist?: string;
  profileSongUrl?: string;
  isSelf: boolean;
}

export interface DmThreadPrefs {
  themeId: ChatThemeId;
  customBgUrl?: string;
  peerNickname: string;
  myNickname: string;
  whisperMode: boolean;
  folder?: 'primary' | 'general';
  isPinned?: boolean;
  isMarkedUnread?: boolean;
  label?: string;
  muteMessages?: boolean;
  muteCalls?: boolean;
  reminderAt?: number | null;
  reminderNote?: string;
}

export interface ConversationItem {
  peer: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge?: boolean;
    isOnline?: boolean;
    lastActiveAt?: number | null;
    isTyping?: boolean;
  };
  lastMessage: {
    id: number;
    fromSelf: boolean;
    body: string;
    createdAt: number;
    readAt?: number | null;
  };
  unreadCount: number;
  streakDays?: number;
  peerNickname?: string;
  folder?: 'primary' | 'general';
  isPinned?: boolean;
  isMarkedUnread?: boolean;
  label?: string;
  muteMessages?: boolean;
  muteCalls?: boolean;
  reminderAt?: number | null;
  reminderNote?: string;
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
  viewOnce?: boolean;
  viewedOnceAt?: number | null;
  isWhisper?: boolean;
  whisperRevealedAt?: number | null;
  isForwarded?: boolean;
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
  sharedChronicle?: {
    id: number;
    caption: string;
    mediaUrl: string;
    mediaKind: 'image' | 'video';
    authorUsername: string;
    authorDisplayName: string;
    authorAvatarUrl: string;
    expired?: boolean;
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
    isNantagged?: boolean;
  } | null;
  postPreview: {
    id: number;
    mediaUrl: string;
    mediaKind: 'image' | 'video';
    postType: 'post' | 'insight';
  } | null;
}

export interface ChronicleHighlight {
  id: number;
  title: string;
  coverUrl: string;
  createdAt: number;
  items: ChronicleItem[];
}

export type UserListType = 'inner_circle' | 'restricted' | 'favorite' | 'muted';

export interface UserPreferences {
  profileType: 'personal' | 'creator' | 'business';
  hideLikeCounts: boolean;
  limitInteractions: boolean;
  hiddenWords: string;
  messageReplies: 'everyone' | 'nantaggers' | 'off';
  tagsMode: 'everyone' | 'nantaggers' | 'off';
  commentsMode: 'everyone' | 'nantaggers' | 'off';
  allowReuse: boolean;
  saveChroniclesArchive: boolean;
  showLocationOnChronicles: boolean;
  crosspostEchoes: boolean;
  reducedMotion: boolean;
  highContrastCaptions: boolean;
  language: string;
  dailyLimitMinutes: number;
  breakReminderEnabled: boolean;
  teenSupervision: boolean;
  wideLayout: boolean;
}

export interface ActivitySummary {
  postsCount: number;
  insightsCount: number;
  repostsCount: number;
  savedCount: number;
  echoesCount: number;
  likesGivenCount: number;
  likesReceivedCount: number;
  commentsGivenCount: number;
  commentsReceivedCount: number;
  chroniclesCount: number;
  messagesCount: number;
  nantaggersCount: number;
  nantagCount: number;
  highlightsCount: number;
  lists: {
    inner_circle: number;
    restricted: number;
    favorite: number;
    muted: number;
    blocked: number;
  };
  standing: {
    isVerified: boolean;
    hasBadge: boolean;
    role: 'user' | 'admin';
    status: string;
  };
}

export interface EchoPoll {
  optionA: string;
  optionB: string;
  votesA: number;
  votesB: number;
  myVote: 'a' | 'b' | null;
}

export interface EchoReplyItem {
  id: number;
  echoId: number;
  body: string;
  canDelete: boolean;
  createdAt: number;
  author: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: boolean;
  };
}

export interface EchoItem {
  id: number;
  body: string;
  topic: string;
  likesCount: number;
  repliesCount: number;
  isLiked: boolean;
  canDelete: boolean;
  poll: EchoPoll | null;
  createdAt: number;
  author: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: boolean;
  };
}

export interface LinkedAccountItem {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  hasBadge: boolean;
  isPrivate: boolean;
  unreadCount: number;
  isCurrent: boolean;
}

export interface PulseRoom {
  id: number;
  creatorId: number;
  title: string;
  description: string;
  themeColor: string;
  avatarUrl?: string;
  pinnedMessageId?: number | null;
  membersCount: number;
  messagesCount?: number;
  isMember: boolean;
  isCreator: boolean;
  createdAt: number;
  lastMessageBody?: string | null;
  lastMessageAt?: number | null;
  creator: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: boolean;
  };
}

export interface PulseRoomMember {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  hasBadge: boolean;
  isCreator: boolean;
  joinedAt: number;
}

export interface PulseRoomMessage {
  id: number;
  roomId: number;
  body: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video' | '';
  createdAt: number;
  reactions: Array<{ emoji: string; count: number; reactedByMe: boolean }>;
  author: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: boolean;
  };
}

export type GroupRole = 'owner' | 'admin' | 'member';
export type ChatThemeId = 'berry' | 'ocean' | 'emerald' | 'classic' | 'sunset' | 'obsidian';

export interface GroupChatSummary {
  id: number;
  name: string;
  description: string;
  avatarUrl: string;
  creatorId: number;
  onlyAdminsSend: boolean;
  onlyAdminsEdit: boolean;
  inviteCode: string;
  pinnedMessageId: number | null;
  themeId: ChatThemeId;
  quickReaction?: string;
  createdAt: number;
  myRole: GroupRole;
  muted: boolean;
  membersCount: number;
  unreadCount: number;
  hasOnlineMember?: boolean;
  lastMemberActiveAt?: number | null;
  lastMessage: {
    id: number;
    senderUsername: string;
    fromSelf: boolean;
    isSystem: boolean;
    body: string;
    createdAt: number;
  } | null;
}

export interface GroupMemberItem {
  id: number;
  username: string;
  displayName: string;
  nickname?: string;
  avatarUrl: string;
  hasBadge: boolean;
  role: GroupRole;
  joinedAt: number;
  addedById?: number | null;
  addedByName?: string;
}

export interface LiveStreamItem {
  id: number;
  hostId: number;
  title: string;
  mode: 'camera' | 'screen';
  screenScope: 'entire_screen' | 'single_app';
  audioMode: 'none' | 'device' | 'mic' | 'both';
  facecamMode: 'off' | 'front' | 'back';
  showTouches: boolean;
  status: 'live' | 'paused' | 'ended';
  audience: 'public' | 'friends' | 'inner_circle';
  viewersCount: number;
  likesCount: number;
  startedAt: number;
  endedAt: number | null;
  updatedAt: number;
  host: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: boolean;
  };
}

export interface LiveStreamComment {
  id: number;
  streamId: number;
  body: string;
  createdAt: number;
  author: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: boolean;
  };
}

export interface GroupPollData {
  id: number;
  creatorId: number;
  question: string;
  options: Array<{ text: string; votes: number; votedByMe: boolean }>;
  totalVotes: number;
  allowMultiple: boolean;
  closed: boolean;
}

export interface GroupMessageItem {
  id: number;
  groupId: number;
  fromSelf: boolean;
  isSystem: boolean;
  body: string;
  createdAt: number;
  editedAt: number | null;
  isUnsent: boolean;
  sender: {
    id: number;
    username: string;
    displayName: string;
    avatarUrl: string;
    hasBadge: boolean;
    role: GroupRole;
  };
  replyTo: {
    id: number;
    body: string;
    senderUsername: string;
    fromSelf: boolean;
  } | null;
  mediaUrl: string | null;
  mediaKind: 'image' | 'video' | 'audio' | null;
  viewOnce: boolean;
  openedByMe: boolean;
  openedCount: number;
  poll: GroupPollData | null;
  reactions: Array<{ emoji: string; count: number; reactedByMe: boolean }>;
}

export interface GroupSharedMediaItem {
  id: number;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  senderUsername: string;
  createdAt: number;
}

