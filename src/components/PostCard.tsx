import { useRef, useState, type FormEvent } from 'react';
import { Heart, MessageCircle, Send } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatCount, formatRelativeTime } from '../lib/format';
import type { CommentItem, PostItem } from '../types';
import { Avatar } from './Avatar';
import { MediaFrame } from './MediaFrame';
import { ShareModal } from './ShareModal';
import { VerifiedBadge } from './VerifiedBadge';

interface PostCardProps {
  post: PostItem;
  onNavigate: (path: string) => void;
  onUpdate: (updated: PostItem) => void;
  defaultOpenComments?: boolean;
}

export function PostCard({ post, onNavigate, onUpdate, defaultOpenComments = false }: PostCardProps) {
  const { user } = useAuth();
  const [commentsOpen, setCommentsOpen] = useState(defaultOpenComments);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [nantagBusy, setNantagBusy] = useState(false);
  const [showHeartPop, setShowHeartPop] = useState(false);
  const lastTapRef = useRef<number>(0);

  const isSelf = user?.id === post.author.id;

  const sendLikeRequest = async (forceLike = false) => {
    if (forceLike && post.isLiked) return;
    try {
      const res = await apiRequest<{ isLiked: boolean; likesCount: number }>(
        `/api/posts/${post.id}/like`,
        { method: 'POST' }
      );
      onUpdate({ ...post, isLiked: res.isLiked, likesCount: res.likesCount });
    } catch {
      // ignore like error
    }
  };

  const handleMediaDoubleTap = () => {
    if (post.mediaKind === 'video') return;
    const now = Date.now();
    if (now - lastTapRef.current < 320) {
      setShowHeartPop(true);
      window.setTimeout(() => setShowHeartPop(false), 740);
      sendLikeRequest(true);
    }
    lastTapRef.current = now;
  };

  const handleNantag = async () => {
    if (nantagBusy || isSelf) return;
    setNantagBusy(true);
    try {
      const res = await apiRequest<{ isNantagged: boolean }>(`/api/nantag/${post.author.id}`, {
        method: 'POST',
      });
      onUpdate({
        ...post,
        author: { ...post.author, isNantagged: res.isNantagged },
      });
    } catch {
      // ignore
    } finally {
      setNantagBusy(false);
    }
  };

  const toggleComments = async () => {
    const next = !commentsOpen;
    setCommentsOpen(next);
    if (next && comments.length === 0) {
      setLoadingComments(true);
      try {
        const res = await apiRequest<{ comments: CommentItem[] }>(`/api/posts/${post.id}/comments`);
        setComments(res.comments);
      } catch {
        // ignore
      } finally {
        setLoadingComments(false);
      }
    }
  };

  const submitComment = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed || submittingComment) return;
    setSubmittingComment(true);
    try {
      const res = await apiRequest<{ comment: CommentItem; commentsCount: number }>(
        `/api/posts/${post.id}/comments`,
        { method: 'POST', body: { body: trimmed } }
      );
      setComments((prev) => [...prev, res.comment]);
      setCommentText('');
      if (!commentsOpen) setCommentsOpen(true);
      onUpdate({ ...post, commentsCount: res.commentsCount });
    } catch {
      // ignore
    } finally {
      setSubmittingComment(false);
    }
  };

  return (
    <article className="ng-surface border rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onNavigate(`/profile/${post.author.username}`)}
            className="flex items-center gap-3 min-w-0 text-left"
          >
            <Avatar src={post.author.avatarUrl} name={post.author.displayName} size="sm" ring />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-sm">
                <span className="font-semibold truncate">{post.author.username}</span>
                {post.author.hasBadge && <VerifiedBadge size="xs" />}
                <span className="ng-muted" aria-hidden="true">·</span>
                <span className="text-xs ng-muted font-mono-num shrink-0">
                  {formatRelativeTime(post.createdAt)}
                </span>
              </div>
              <div className="text-[11px] ng-muted truncate">{post.author.displayName}</div>
            </div>
          </button>

          {!isSelf && (
            <button
              type="button"
              onClick={handleNantag}
              disabled={nantagBusy}
              className="text-xs font-semibold whitespace-nowrap shrink-0 ml-1 hover:opacity-75 transition-opacity"
              style={{
                color: post.author.isNantagged ? 'var(--ng-text-muted)' : 'var(--ng-brand-blue)',
              }}
            >
              {post.author.isNantagged ? 'Nantagged' : 'Nantag'}
            </button>
          )}
        </div>
      </div>

      {/* Media with double-tap heart animation */}
      <div
        className="w-full aspect-[4/4] sm:aspect-[4/3.6] bg-black/5 overflow-hidden relative select-none"
        onClick={handleMediaDoubleTap}
      >
        <MediaFrame
          src={post.mediaUrl}
          kind={post.mediaKind}
          alt={post.caption || post.author.displayName}
        />
        {showHeartPop && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <Heart
              className="w-24 h-24 text-white drop-shadow-2xl animate-heart-pop"
              fill="#ffffff"
              strokeWidth={1}
            />
          </div>
        )}
      </div>

      {/* Instagram-style Actions & Copy */}
      <div className="px-4 pt-3 pb-3.5 space-y-2">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => sendLikeRequest(false)}
            className="min-w-[32px] min-h-[32px] flex items-center justify-center transition-transform active:scale-90"
            style={{ color: post.isLiked ? 'var(--ng-like)' : 'var(--ng-text)' }}
            aria-label={post.isLiked ? 'Unlike post' : 'Like post'}
          >
            <Heart className="w-[24px] h-[24px]" fill={post.isLiked ? 'currentColor' : 'none'} strokeWidth={1.9} />
          </button>

          <button
            type="button"
            onClick={toggleComments}
            className="min-w-[32px] min-h-[32px] flex items-center justify-center transition-transform active:scale-90"
            style={{ color: 'var(--ng-text)' }}
            aria-label="Comments"
          >
            <MessageCircle className="w-[24px] h-[24px]" strokeWidth={1.9} />
          </button>

          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="min-w-[32px] min-h-[32px] flex items-center justify-center transition-transform active:scale-90"
            style={{ color: 'var(--ng-text)' }}
            aria-label="Share post"
          >
            <Send className="w-[22px] h-[22px]" strokeWidth={1.9} />
          </button>
        </div>

        <div className="text-sm font-semibold font-mono-num">
          {formatCount(post.likesCount)} {post.likesCount === 1 ? 'like' : 'likes'}
          {post.sharesCount > 0 && (
            <span className="ng-muted font-normal ml-2">
              · {formatCount(post.sharesCount)} {post.sharesCount === 1 ? 'share' : 'shares'}
            </span>
          )}
        </div>

        {post.caption && (
          <p className="text-sm leading-relaxed">
            <button
              type="button"
              onClick={() => onNavigate(`/profile/${post.author.username}`)}
              className="inline-flex items-center gap-1 font-semibold mr-1.5 hover:underline align-middle"
            >
              <span>{post.author.username}</span>
              {post.author.hasBadge && <VerifiedBadge size="xs" />}
            </button>
            <span>{post.caption}</span>
          </p>
        )}

        {post.commentsCount > 0 && !commentsOpen && (
          <button
            type="button"
            onClick={toggleComments}
            className="text-xs ng-muted hover:opacity-80"
          >
            View all {post.commentsCount} {post.commentsCount === 1 ? 'comment' : 'comments'}
          </button>
        )}

        {commentsOpen && (
          <div className="pt-2 space-y-2.5 max-h-52 overflow-y-auto pr-1">
            {loadingComments ? (
              <p className="text-xs ng-muted">Loading comments...</p>
            ) : comments.length === 0 ? (
              <p className="text-xs ng-muted">No comments yet. Say something nice.</p>
            ) : (
              comments.map((comment) => (
                <div key={comment.id} className="flex items-start gap-2.5 text-xs">
                  <Avatar src={comment.author.avatarUrl} name={comment.author.displayName} size="xs" />
                  <div className="min-w-0 flex-1">
                    <span className="inline-flex items-center gap-1 font-semibold mr-1.5 align-middle">
                      <span>{comment.author.username}</span>
                      {comment.author.hasBadge && <VerifiedBadge size="xs" />}
                    </span>
                    <span className="leading-relaxed">{comment.body}</span>
                    <div className="text-[11px] ng-muted font-mono-num mt-0.5">
                      {formatRelativeTime(comment.createdAt)}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Inline Instagram-style borderless comment bar */}
        <form onSubmit={submitComment} className="pt-2.5 border-t ng-border flex items-center gap-2">
          <input
            type="text"
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            placeholder="Add a comment..."
            maxLength={500}
            className="flex-1 bg-transparent text-sm outline-none py-1"
            style={{ color: 'var(--ng-text)' }}
          />
          {commentText.trim() && (
            <button
              type="submit"
              disabled={submittingComment}
              className="text-xs font-semibold shrink-0 disabled:opacity-40"
              style={{ color: 'var(--ng-brand-blue)' }}
            >
              Post
            </button>
          )}
        </form>
      </div>

      {shareOpen && (
        <ShareModal
          post={post}
          onClose={() => setShareOpen(false)}
          onShared={(newCount) => onUpdate({ ...post, sharesCount: newCount })}
        />
      )}
    </article>
  );
}
