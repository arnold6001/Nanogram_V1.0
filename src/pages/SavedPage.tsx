import { useEffect, useMemo, useState } from 'react';
import { Archive, Bookmark, Database, FolderPlus, RotateCcw } from 'lucide-react';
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
  const [vaultTab, setVaultTab] = useState<'saved' | 'archived'>('saved');
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [archivedPosts, setArchivedPosts] = useState<PostItem[]>([]);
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
      apiRequest<{ posts: PostItem[] }>('/api/posts/archived').catch(() => ({ posts: [] })),
    ])
      .then(([postsRes, colRes, archRes]) => {
        setPosts(postsRes.posts);
        setArchivedPosts(archRes.posts);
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
      setNotice(`Saved to "${clean}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update collection.');
    } finally {
      setSavingId(null);
    }
  };

  const handleUnarchive = async (postId: number) => {
    setSavingId(postId);
    setNotice('');
    setError('');
    try {
      await apiRequest(`/api/posts/${postId}/settings`, {
        method: 'PATCH',
        body: { isArchived: false },
      });
      setArchivedPosts((prev) => prev.filter((p) => p.id !== postId));
      setNotice('Post restored to your profile and feeds.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not unarchive post.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 lg:py-10 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {vaultTab === 'archived' ? <Archive className="w-6 h-6" /> : <Bookmark className="w-6 h-6" />}
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight">
              {vaultTab === 'archived' ? 'Archived posts' : 'Saved posts'}
            </h1>
            <p className="text-sm ng-muted">
              {vaultTab === 'archived'
                ? 'Hidden from public feeds and your profile until you restore them.'
                : 'Organize your saved posts into collections.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] font-medium ng-muted px-3 py-1.5 rounded-full border ng-border ng-surface-alt">
          <Database className="w-3.5 h-3.5" style={{ color: 'var(--ng-brand-blue)' }} />
          <span>Nanogram Vault</span>
        </div>
      </div>

      {/* Vault Mode Toggle: Saved vs Archived */}
      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl ng-surface-alt border ng-border">
        <button
          type="button"
          onClick={() => setVaultTab('saved')}
          className="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px]"
          style={{
            backgroundColor: vaultTab === 'saved' ? 'var(--ng-surface)' : 'transparent',
            color: vaultTab === 'saved' ? 'var(--ng-text)' : 'var(--ng-text-muted)',
            boxShadow: vaultTab === 'saved' ? 'var(--ng-shadow)' : 'none',
          }}
        >
          <Bookmark className="w-3.5 h-3.5" />
          <span>Saved ({posts.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setVaultTab('archived')}
          className="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px]"
          style={{
            backgroundColor: vaultTab === 'archived' ? 'var(--ng-surface)' : 'transparent',
            color: vaultTab === 'archived' ? 'var(--ng-text)' : 'var(--ng-text-muted)',
            boxShadow: vaultTab === 'archived' ? 'var(--ng-shadow)' : 'none',
          }}
        >
          <Archive className="w-3.5 h-3.5" />
          <span>Archived ({archivedPosts.length})</span>
        </button>
      </div>

      {vaultTab === 'saved' && (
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
      )}

      {notice && (
        <div
          className="text-xs px-3 py-2 rounded-xl border ng-border ng-surface-alt"
          style={{ color: 'var(--ng-brand-blue)' }}
        >
          {notice}
        </div>
      )}

      {loading ? (
        <p className="text-sm ng-muted text-center py-10">Loading vault...</p>
      ) : error ? (
        <p className="text-sm text-center py-10" style={{ color: 'var(--ng-danger)' }}>
          {error}
        </p>
      ) : vaultTab === 'archived' ? (
        archivedPosts.length === 0 ? (
          <div className="ng-surface border rounded-2xl p-10 text-center space-y-2">
            <Archive className="w-8 h-8 mx-auto ng-muted" />
            <p className="text-sm ng-muted">
              Posts you archive from the ··· menu will appear privately here.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {archivedPosts.map((post) => (
              <div key={post.id} className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold ng-muted">
                    <Archive className="w-3.5 h-3.5" /> Archived post
                  </span>
                  <button
                    type="button"
                    disabled={savingId === post.id}
                    onClick={() => void handleUnarchive(post.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border ng-border ng-surface-alt text-[11px] font-semibold hover:opacity-85 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3 h-3" /> Unarchive
                  </button>
                </div>
                <PostCard
                  post={post}
                  onNavigate={onNavigate}
                  onUpdate={(updated) => {
                    if (!updated.isArchived) {
                      setArchivedPosts((prev) => prev.filter((item) => item.id !== updated.id));
                      setNotice('Post restored to your profile and feeds.');
                    } else {
                      setArchivedPosts((prev) =>
                        prev.map((item) => (item.id === updated.id ? updated : item))
                      );
                    }
                  }}
                  onDelete={(id) => setArchivedPosts((prev) => prev.filter((item) => item.id !== id))}
                />
              </div>
            ))}
          </div>
        )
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
