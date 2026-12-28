import { useEffect, useMemo, useState } from 'react';
import { Bookmark, Database, FolderPlus } from 'lucide-react';
import { PostCard } from '../components/PostCard';
import { apiRequest } from '../lib/api';
import type { PostItem } from '../types';

interface SavedPageProps {
  onNavigate: (path: string) => void;
}

interface CollectionRow {
  postId: number;
  collectionName: string;
  createdAt: number;
}

const DEFAULT_COLLECTIONS = ['Saved', 'Inspiration', 'Favorites', 'Travel'];

export function SavedPage({ onNavigate }: SavedPageProps) {
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [collections, setCollections] = useState<Record<number, string>>({});
  const [customFolders, setCustomFolders] = useState<string[]>([]);
  const [activeCollection, setActiveCollection] = useState<string>('All');
  const [customCollection, setCustomCollection] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [savingId, setSavingId] = useState<number | null>(null);

  useEffect(() => {
    Promise.all([
      apiRequest<{ posts: PostItem[] }>('/api/saved-posts'),
      apiRequest<{ collections: CollectionRow[] }>('/api/saved-collections').catch(() => ({
        collections: [],
      })),
    ])
      .then(([postsRes, colRes]) => {
        setPosts(postsRes.posts);
        const map: Record<number, string> = {};
        for (const row of colRes.collections) {
          map[row.postId] = row.collectionName;
        }
        setCollections(map);
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, []);

  const collectionNames = useMemo(() => {
    const set = new Set<string>([...DEFAULT_COLLECTIONS, ...customFolders]);
    Object.values(collections).forEach((name) => {
      if (name) set.add(name);
    });
    return ['All', ...Array.from(set)];
  }, [collections, customFolders]);

  const filteredPosts = useMemo(() => {
    if (activeCollection === 'All') return posts;
    return posts.filter((post) => (collections[post.id] || 'Saved') === activeCollection);
  }, [activeCollection, collections, posts]);

  const handleAssignCollection = async (post: PostItem, collectionName: string) => {
    const clean = collectionName.trim().slice(0, 40) || 'Saved';
    setSavingId(post.id);
    setNotice('');
    setError('');
    try {
      await apiRequest(`/api/saved-collections/${post.id}`, {
        method: 'PUT',
        body: { collectionName: clean },
      });
      setCollections((prev) => ({ ...prev, [post.id]: clean }));
      setNotice(`Saved to "${clean}" in Cloud SQL.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update collection.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 lg:py-10 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Bookmark className="w-6 h-6" />
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight">Saved posts</h1>
            <p className="text-sm ng-muted">
              Organize your saved posts into permanent collections.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] font-medium ng-muted px-3 py-1.5 rounded-full border ng-border ng-surface-alt">
          <Database className="w-3.5 h-3.5" style={{ color: 'var(--ng-brand-blue)' }} />
          <span>Cloud SQL Vault</span>
        </div>
      </div>

      {/* Collection filter tabs + new folder input */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {collectionNames.map((name) => {
            const selected = activeCollection === name;
            return (
              <button
                key={name}
                type="button"
                onClick={() => setActiveCollection(name)}
                className="px-3.5 py-1.5 rounded-full text-xs font-semibold shrink-0 border transition-colors"
                style={{
                  backgroundColor: selected ? 'var(--ng-accent)' : 'var(--ng-surface-alt)',
                  color: selected ? 'var(--ng-accent-fg)' : 'var(--ng-text-muted)',
                  borderColor: selected ? 'var(--ng-accent)' : 'var(--ng-border)',
                }}
              >
                {name}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={customCollection}
            onChange={(e) => setCustomCollection(e.target.value)}
            maxLength={40}
            placeholder="New collection name (e.g. Recipes)"
            className="flex-1 px-3 py-2 rounded-xl border ng-border ng-surface-alt text-xs outline-none"
            style={{ color: 'var(--ng-text)' }}
          />
          <button
            type="button"
            disabled={!customCollection.trim()}
            onClick={() => {
              const name = customCollection.trim().slice(0, 40);
              if (!name) return;
              setCustomFolders((prev) => (prev.includes(name) ? prev : [...prev, name]));
              setActiveCollection(name);
              if (posts[0]) void handleAssignCollection(posts[0], name);
              setCustomCollection('');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border ng-border ng-surface-alt disabled:opacity-45"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>Create</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className="text-xs px-3 py-2 rounded-xl border ng-border ng-surface-alt"
          style={{ color: 'var(--ng-brand-blue)' }}
        >
          {notice}
        </div>
      )}

      {loading ? (
        <p className="text-sm ng-muted text-center py-10">Loading saved posts...</p>
      ) : error ? (
        <p className="text-sm text-center py-10" style={{ color: 'var(--ng-danger)' }}>
          {error}
        </p>
      ) : filteredPosts.length === 0 ? (
        <div className="ng-surface border rounded-2xl p-10 text-center space-y-2">
          <Bookmark className="w-8 h-8 mx-auto ng-muted" />
          <p className="text-sm ng-muted">
            {posts.length === 0
              ? 'Posts you save will appear here.'
              : `No saved posts in "${activeCollection}" yet.`}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredPosts.map((post) => {
            const currentCol = collections[post.id] || 'Saved';
            return (
              <div key={post.id} className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-[11px] font-medium ng-muted">
                    Collection: <strong style={{ color: 'var(--ng-text)' }}>{currentCol}</strong>
                  </span>
                  <select
                    aria-label="Assign collection"
                    disabled={savingId === post.id}
                    value={currentCol}
                    onChange={(e) => void handleAssignCollection(post, e.target.value)}
                    className="text-[11px] px-2.5 py-1 rounded-lg border ng-border ng-surface-alt outline-none"
                    style={{ color: 'var(--ng-text)' }}
                  >
                    {collectionNames
                      .filter((n) => n !== 'All')
                      .map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                  </select>
                </div>
                <PostCard
                  post={post}
                  onNavigate={onNavigate}
                  onUpdate={(updated) => {
                    if (!updated.isSaved) {
                      setPosts((prev) => prev.filter((item) => item.id !== updated.id));
                      void apiRequest(`/api/saved-collections/${updated.id}`, {
                        method: 'DELETE',
                      }).catch(() => {});
                      setCollections((prev) => {
                        const next = { ...prev };
                        delete next[updated.id];
                        return next;
                      });
                    } else {
                      setPosts((prev) =>
                        prev.map((item) => (item.id === updated.id ? updated : item))
                      );
                    }
                  }}
                  onDelete={(id) => setPosts((prev) => prev.filter((item) => item.id !== id))}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
