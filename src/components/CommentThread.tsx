import { useMemo, useState, type FormEvent } from 'react';
import { Check, CornerDownRight, Heart, MessageCircle, Pencil, Trash2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatCount, formatRelativeTime } from '../lib/format';
import type { CommentItem } from '../types';
import { Avatar } from './Avatar';
import { RichText } from './RichText';
import { VerifiedBadge } from './VerifiedBadge';

interface CommentThreadListProps {
  postId: number;
  comments: CommentItem[];
  loading?: boolean;
  emptyText?: string;
  maxHeightClass?: string;
  forceExpandParentId?: number | null;
  matchesHiddenWords?: (body: string) => boolean;
  onReply: (comment: CommentItem) => void;
  onCommentsChange: (updater: (prev: CommentItem[]) => CommentItem[]) => void;
  onCommentsCountChange: (count: number) => void;
  onNavigate?: (path: string) => void;
  onError?: (msg: string) => void;
}

export function CommentThreadList({
  postId,
  comments,
  loading = false,
  emptyText = 'No comments yet. Say something nice.',
  maxHeightClass = 'max-h-72',
  forceExpandParentId = null,
  matchesHiddenWords,
  onReply,
  onCommentsChange,
  onCommentsCountChange,
  onNavigate,
  onError,
}: CommentThreadListProps) {
  const { user } = useAuth();
  const [sortMode, setSortMode] = useState<'newest' | 'top'>('newest');
  const [expandedThreads, setExpandedThreads] = useState<Record<number, boolean>>({});
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const visibleComments = useMemo(
    () =>
      matchesHiddenWords
        ? comments.filter((c) => !matchesHiddenWords(c.body))
        : comments,
    [comments, matchesHiddenWords]
  );

  const { topLevelComments, repliesByRoot } = useMemo(() => {
    const byId = new Map<number, CommentItem>();
    for (const c of visibleComments) {
      byId.set(c.id, c);
    }

    const getRootId = (comment: CommentItem): number => {
      let current: CommentItem | undefined = comment;
      const seen = new Set<number>([comment.id]);
      while (current?.parentCommentId && byId.has(current.parentCommentId)) {
        const parent: CommentItem | undefined = byId.get(current.parentCommentId);
        if (!parent || seen.has(parent.id)) break;
        seen.add(parent.id);
        current = parent;
      }
      return current?.id ?? comment.id;
    };

    const roots: CommentItem[] = [];
    const replyMap = new Map<number, CommentItem[]>();

    for (const c of visibleComments) {
      if (!c.parentCommentId || !byId.has(c.parentCommentId)) {
        roots.push(c);
      } else {
        const rootId = getRootId(c);
        const list = replyMap.get(rootId) || [];
        list.push(c);
        replyMap.set(rootId, list);
      }
    }

    const sortedRoots = [...roots].sort((a, b) => {
      if (sortMode === 'top') {
        const likeDiff = (b.likesCount || 0) - (a.likesCount || 0);
        if (likeDiff !== 0) return likeDiff;
      }
      return a.createdAt - b.createdAt;
    });

    for (const [rootId, list] of replyMap.entries()) {
      replyMap.set(
        rootId,
        [...list].sort((a, b) => a.createdAt - b.createdAt)
      );
    }

    return { topLevelComments: sortedRoots, repliesByRoot: replyMap };
  }, [visibleComments, sortMode]);

  const toggleCommentLike = async (comment: CommentItem) => {
    const nextLiked = !comment.isLiked;
    const nextCount = Math.max(0, (comment.likesCount || 0) + (nextLiked ? 1 : -1));
    onCommentsChange((prev) =>
      prev.map((item) =>
        item.id === comment.id
          ? { ...item, isLiked: nextLiked, likesCount: nextCount }
          : item
      )
    );
    try {
      const res = await apiRequest<{ isLiked: boolean; likesCount: number }>(
        `/api/comments/${comment.id}/like`,
        { method: 'POST' }
      );
      onCommentsChange((prev) =>
        prev.map((item) =>
          item.id === comment.id
            ? { ...item, isLiked: res.isLiked, likesCount: res.likesCount }
            : item
        )
      );
    } catch {
      onCommentsChange((prev) =>
        prev.map((item) => (item.id === comment.id ? comment : item))
      );
    }
  };

  const deleteComment = async (commentId: number) => {
    try {
      const res = await apiRequest<{ ok: boolean; deletedIds?: number[]; commentsCount: number }>(
        `/api/posts/${postId}/comments/${commentId}`,
        { method: 'DELETE' }
      );
      const removed = new Set(res.deletedIds && res.deletedIds.length > 0 ? res.deletedIds : [commentId]);
      onCommentsChange((prev) => prev.filter((item) => !removed.has(item.id)));
      onCommentsCountChange(res.commentsCount);
    } catch (err) {
      onError?.((err as Error).message || 'Could not delete comment.');
    }
  };

  const submitEditComment = async (e: FormEvent, commentId: number) => {
    e.preventDefault();
    const trimmed = editDraft.trim();
    if (!trimmed || savingEdit) return;
    setSavingEdit(true);
    try {
      const res = await apiRequest<{ ok: boolean; body: string; editedAt: number }>(
        `/api/posts/${postId}/comments/${commentId}`,
        { method: 'PATCH', body: { body: trimmed } }
      );
      onCommentsChange((prev) =>
        prev.map((item) =>
          item.id === commentId ? { ...item, body: res.body, editedAt: res.editedAt } : item
        )
      );
      setEditingId(null);
      setEditDraft('');
    } catch (err) {
      onError?.((err as Error).message || 'Could not update comment.');
    } finally {
      setSavingEdit(false);
    }
  };

  const renderRow = (comment: CommentItem, isReply: boolean) => {
    const isAuthor = user?.id === comment.author.id;
    const isEditing = editingId === comment.id;
    const likesCount = comment.likesCount || 0;

    return (
      <div key={comment.id} className={`flex items-start gap-2.5 text-xs ${isReply ? 'pl-1' : ''}`}>
        <button
          type="button"
          onClick={() => onNavigate?.(`/profile/${encodeURIComponent(comment.author.username)}`)}
          className="shrink-0"
        >
          <Avatar src={comment.author.avatarUrl} name={comment.author.displayName} size="xs" />
        </button>

        <div className="min-w-0 flex-1">
          {isEditing ? (
            <form onSubmit={(e) => void submitEditComment(e, comment.id)} className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                maxLength={500}
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                className="flex-1 px-2.5 py-1.5 rounded-lg border ng-border ng-surface-alt text-xs outline-none"
                style={{ color: 'var(--ng-text)' }}
              />
              <button
                type="submit"
                disabled={savingEdit || !editDraft.trim()}
                aria-label="Save comment edit"
                className="p-1.5 rounded-lg text-white shrink-0 disabled:opacity-40"
                style={{ backgroundColor: 'var(--ng-brand-blue)' }}
              >
                <Check className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setEditDraft('');
                }}
                aria-label="Cancel edit"
                className="p-1.5 rounded-lg ng-muted shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          ) : (
            <>
              <div>
                <button
                  type="button"
                  onClick={() => onNavigate?.(`/profile/${encodeURIComponent(comment.author.username)}`)}
                  className="inline-flex items-center gap-1 font-semibold mr-1.5 align-middle hover:underline"
                >
                  <span>{comment.author.username}</span>
                  {comment.author.hasBadge && <VerifiedBadge size="xs" />}
                </button>
                {comment.replyToUsername && isReply && (
                  <span className="inline-flex items-center gap-0.5 text-[11px] font-medium mr-1.5" style={{ color: 'var(--ng-brand-blue)' }}>
                    <CornerDownRight className="w-3 h-3" />@{comment.replyToUsername}
                  </span>
                )}
                {comment.body && (
                  <span className="leading-relaxed break-words">
                    {onNavigate ? <RichText text={comment.body} onNavigate={onNavigate} /> : comment.body}
                  </span>
                )}
              </div>

              {comment.sticker && (
                <div className="mt-1.5 text-4xl leading-none select-none" aria-label="Sticker comment">
                  {comment.sticker}
                </div>
              )}

              {comment.mediaUrl && (() => {
                const isGifOrSticker = /giphy|tenor|\.gif(\?|$)/i.test(comment.mediaUrl);
                return (
                  <a
                    href={comment.mediaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`mt-1.5 block max-w-[190px] rounded-xl overflow-hidden ${
                      isGifOrSticker ? 'bg-transparent' : 'border ng-border bg-black/20'
                    }`}
                  >
                    <img
                      src={comment.mediaUrl}
                      alt={isGifOrSticker ? 'GIF or sticker comment' : 'Comment attachment'}
                      loading="lazy"
                      decoding="async"
                      className={
                        isGifOrSticker
                          ? 'w-full max-h-40 object-contain rounded-xl'
                          : 'w-full max-h-48 object-cover'
                      }
                    />
                  </a>
                );
              })()}

              <div className="flex flex-wrap items-center gap-3 text-[11px] ng-muted mt-1">
                <span className="font-mono-num">{formatRelativeTime(comment.createdAt)}</span>
                {comment.editedAt && <span>Edited</span>}
                <button
                  type="button"
                  onClick={() => onReply(comment)}
                  className="font-semibold hover:opacity-100 transition-opacity inline-flex items-center gap-1"
                >
                  <MessageCircle className="w-3 h-3" />
                  <span>Reply</span>
                </button>
                {likesCount > 0 && (
                  <span className="font-mono-num font-semibold">
                    {formatCount(likesCount)} {likesCount === 1 ? 'like' : 'likes'}
                  </span>
                )}
                {isAuthor && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(comment.id);
                      setEditDraft(comment.body);
                    }}
                    aria-label="Edit comment"
                    className="hover:opacity-100 inline-flex items-center gap-0.5"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                )}
                {comment.canDelete && (
                  <button
                    type="button"
                    onClick={() => void deleteComment(comment.id)}
                    aria-label="Delete comment"
                    className="hover:opacity-100 inline-flex items-center gap-0.5"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => void toggleCommentLike(comment)}
          aria-label={comment.isLiked ? 'Unlike comment' : 'Like comment'}
          className="p-1.5 -mr-1 shrink-0 transition-transform active:scale-90"
          style={{ color: comment.isLiked ? 'var(--ng-like)' : 'var(--ng-text-muted)' }}
        >
          <Heart className="w-3.5 h-3.5" fill={comment.isLiked ? 'currentColor' : 'none'} />
        </button>
      </div>
    );
  };

  if (loading) {
    return <p className="text-xs ng-muted py-2">Loading comments...</p>;
  }

  if (topLevelComments.length === 0) {
    return <p className="text-xs ng-muted py-2">{emptyText}</p>;
  }

  return (
    <div className="space-y-2">
      {topLevelComments.length >= 3 && (
        <div className="flex items-center justify-end gap-1 pb-0.5">
          <button
            type="button"
            onClick={() => setSortMode('newest')}
            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors ${
              sortMode === 'newest' ? 'ng-surface-alt border ng-border' : 'ng-muted'
            }`}
          >
            Chronological
          </button>
          <button
            type="button"
            onClick={() => setSortMode('top')}
            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors ${
              sortMode === 'top' ? 'ng-surface-alt border ng-border' : 'ng-muted'
            }`}
          >
            Top liked
          </button>
        </div>
      )}

      <div className={`space-y-3 overflow-y-auto pr-1 ${maxHeightClass}`}>
        {topLevelComments.map((root) => {
          const replies = repliesByRoot.get(root.id) || [];
          const isExpanded =
            Boolean(expandedThreads[root.id]) ||
            forceExpandParentId === root.id ||
            replies.length <= 1;
          const shownReplies = isExpanded ? replies : replies.slice(0, 1);
          const hiddenCount = replies.length - shownReplies.length;

          return (
            <div key={root.id} className="space-y-2">
              {renderRow(root, false)}
              {replies.length > 0 && (
                <div className="pl-7 ml-2.5 border-l ng-border space-y-2">
                  {shownReplies.map((reply) => renderRow(reply, true))}
                  {hiddenCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => setExpandedThreads((prev) => ({ ...prev, [root.id]: true }))}
                      className="text-[11px] font-semibold pl-1 hover:underline"
                      style={{ color: 'var(--ng-brand-blue)' }}
                    >
                      View {hiddenCount} more {hiddenCount === 1 ? 'reply' : 'replies'}
                    </button>
                  ) : (
                    replies.length > 1 &&
                    forceExpandParentId !== root.id && (
                      <button
                        type="button"
                        onClick={() => setExpandedThreads((prev) => ({ ...prev, [root.id]: false }))}
                        className="text-[11px] ng-muted pl-1 hover:underline"
                      >
                        Hide replies
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
