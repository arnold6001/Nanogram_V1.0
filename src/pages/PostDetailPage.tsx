import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { PostCard } from '../components/PostCard';
import { apiRequest } from '../lib/api';
import type { PostItem } from '../types';

interface PostDetailPageProps {
  postId: number;
  onNavigate: (path: string) => void;
}

export function PostDetailPage({ postId, onNavigate }: PostDetailPageProps) {
  const [post, setPost] = useState<PostItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    apiRequest<{ post: PostItem }>(`/api/posts/${postId}`)
      .then((res) => setPost(res.post))
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, [postId]);

  return (
    <div className="max-w-[640px] mx-auto px-4 py-6 lg:py-8 space-y-4">
      <button
        type="button"
        onClick={() => onNavigate('/')}
        className="flex items-center gap-2 text-sm font-medium ng-muted hover:opacity-80 min-h-[36px]"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to feed
      </button>

      {loading ? (
        <div className="ng-surface border rounded-2xl p-10 text-center text-sm ng-muted">
          Loading...
        </div>
      ) : !post ? (
        <div className="ng-surface border rounded-2xl p-10 text-center text-sm ng-muted">
          {error || 'This post is no longer available.'}
        </div>
      ) : (
        <PostCard
          post={post}
          onNavigate={onNavigate}
          onUpdate={(updated) => setPost(updated)}
          onDelete={() => onNavigate('/')}
          defaultOpenComments
        />
      )}
    </div>
  );
}
