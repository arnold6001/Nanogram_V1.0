/**
 * Nanogram Firestore Security Rules Test Specification ("Dirty Dozen").
 *
 * Run against the Firebase Local Emulator with @firebase/rules-unit-testing when installed:
 *   npm install --save-dev @firebase/rules-unit-testing
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  actor: { uid: string; email: string; emailVerified: boolean };
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Identity spoofing on profile create',
    actor: { uid: 'alice', email: 'alice@example.com', emailVerified: true },
    operation: 'create',
    path: 'users/alice',
    payload: { ownerUid: 'bob', nanogramUserId: 1, username: 'alice', displayName: 'Alice', bio: '', avatarUrl: '', themePreference: 'dark' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Shadow field injection (isAdmin privilege escalation)',
    actor: { uid: 'alice', email: 'alice@example.com', emailVerified: true },
    operation: 'create',
    path: 'users/alice',
    payload: { ownerUid: 'alice', isAdmin: true, nanogramUserId: 1, username: 'alice', displayName: 'Alice', bio: '', avatarUrl: '', themePreference: 'dark' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unverified email write',
    actor: { uid: 'alice', email: 'alice@example.com', emailVerified: false },
    operation: 'create',
    path: 'users/alice',
    payload: { ownerUid: 'alice', nanogramUserId: 1, username: 'alice', displayName: 'Alice', bio: '', avatarUrl: '', themePreference: 'dark' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'PII cross-user read',
    actor: { uid: 'bob', email: 'bob@example.com', emailVerified: true },
    operation: 'get',
    path: 'users/alice/private/contact',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Email spoofing admin bypass (unverified email)',
    actor: { uid: 'attacker', email: 'arnoldkipruto193@gmail.com', emailVerified: false },
    operation: 'get',
    path: 'sync_snapshots/snap1',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Self-assigned admin record write',
    actor: { uid: 'alice', email: 'alice@example.com', emailVerified: true },
    operation: 'create',
    path: 'admins/alice',
    payload: { email: 'alice@example.com' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Orphaned subcollection post without parent profile',
    actor: { uid: 'alice', email: 'alice@example.com', emailVerified: true },
    operation: 'create',
    path: 'users/alice/posts/post1',
    payload: { ownerUid: 'alice', nanogramPostId: 1, postType: 'post', caption: 'hi', mediaUrl: '/uploads/posts/a.jpg', mediaKind: 'image', likesCount: 0, commentsCount: 0, sharesCount: 0 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'ID poisoning with oversized invalid document ID',
    actor: { uid: 'alice', email: 'alice@example.com', emailVerified: true },
    operation: 'create',
    path: `users/alice/posts/${'bad id!'.repeat(250)}`,
    payload: { ownerUid: 'alice', nanogramPostId: 2 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Value poisoning on post update (caption > 600 chars)',
    actor: { uid: 'alice', email: 'alice@example.com', emailVerified: true },
    operation: 'update',
    path: 'users/alice/posts/post1',
    payload: { caption: 'x'.repeat(2000) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Client-forged createdAt timestamp on chronicle',
    actor: { uid: 'alice', email: 'alice@example.com', emailVerified: true },
    operation: 'create',
    path: 'users/alice/chronicles/c1',
    payload: { ownerUid: 'alice', nanogramChronicleId: 1, caption: 'hi', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Immutable field tampering on chronicle update',
    actor: { uid: 'alice', email: 'alice@example.com', emailVerified: true },
    operation: 'update',
    path: 'users/alice/chronicles/c1',
    payload: { ownerUid: 'bob' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Unscoped list scraping on another user posts',
    actor: { uid: 'bob', email: 'bob@example.com', emailVerified: true },
    operation: 'list',
    path: 'users/alice/posts',
    expected: 'PERMISSION_DENIED',
  },
];
