import { useEffect, useState } from 'react';
import { Bookmark } from 'lucide-react';
import { PostCard } from '../components/PostCard';
import { apiRequest } from '../lib/api';
import type { PostItem } from '../types';

interface SavedPageProps {
  onNavigate: (path: string) => void;
}

export function SavedPage({ onNavigate }: SavedPageProps) {
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    apiRequest<{ posts: PostItem[] }>('/api/saved-posts')
      .then((res) => setPosts(res.posts))
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 lg:py-10 space-y-5">
      <div className="flex items-center gap-3">
        <Bookmark className="w-6 h-6" />
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Saved posts</h1>
          <p className="text-sm ng-muted">Only you can see your saved posts.</p>
        </div>
      </div>
      {loading ? (
        <p className="text-sm ng-muted text-center py-10">Loading saved posts...</p>
      ) : error ? (
        <p className="text-sm text-center py-10" style={{ color: 'var(--ng-danger)' }}>{error}</p>
      ) : posts.length === 0 ? (
        <div className="ng-surface border rounded-2xl p-10 text-center space-y-2">
          <Bookmark className="w-8 h-8 mx-auto ng-muted" />
          <p className="text-sm ng-muted">Posts you save will appear here.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {posts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              onNavigate={onNavigate}
              onUpdate={(updated) => {
                if (!updated.isSaved) setPosts((prev) => prev.filter((item) => item.id !== updated.id));
                else setPosts((prev) => prev.map((item) => item.id === updated.id ? updated : item));
              }}
              onDelete={(id) => setPosts((prev) => prev.filter((item) => item.id !== id))}
            />
          ))}
        </div>
      )}
    </div>
  );
}
