# Nanogram Firestore Security Specification

## 1. Data Invariants
1. Every document in `/users/{userId}` must belong to the authenticated, email-verified user whose UID equals `{userId}` (`ownerUid == request.auth.uid`).
2. Personally identifiable information (`email`, `phoneNumber`) is strictly isolated in `/users/{userId}/private/contact` and may only be read or written by `{userId}` or a verified platform admin.
3. Every synced post (`/users/{userId}/posts/{postId}`) and chronicle (`/users/{userId}/chronicles/{chronicleId}`) requires an existing parent profile document at `/users/{userId}` owned by `request.auth.uid` (Master Gate).
4. Timestamps (`createdAt`, `updatedAt`) are strictly bound to `request.time` on creation/update, and `createdAt` and `ownerUid` are immutable after creation.
5. Client users cannot write to `/admins/{adminId}` or `/sync_snapshots/{snapshotId}` (snapshots are strictly restricted to the verified owner admin).
6. All document IDs match `^[a-zA-Z0-9_\-]+$` and are at most 128 characters.

## 2. The "Dirty Dozen" Payloads (Must Return PERMISSION_DENIED)
1. **Identity Spoofing on Profile Create:** User `alice` writes `/users/alice` with `ownerUid: "bob"`.
2. **Shadow Field Injection (RBAC Escalation):** User `alice` writes `/users/alice` with an extra key `isAdmin: true` or `role: "admin"`.
3. **Unverified Email Write:** User with `email_verified: false` creates `/users/alice`.
4. **PII Cross-User Read:** User `bob` calls `get` on `/users/alice/private/contact`.
5. **Email Spoofing Admin Bypass:** Attacker with email `arnoldkipruto193@gmail.com` and `email_verified: false` reads `/sync_snapshots/snap1`.
6. **Self-Assigned Admin Record:** User `alice` writes `/admins/alice` with `{ email: "alice@example.com", grantedAt: request.time }`.
7. **Orphaned Subcollection Post:** User `alice` writes `/users/alice/posts/post1` before `/users/alice` exists.
8. **ID Poisoning:** User `alice` writes `/users/alice/posts/` with a 1,500-char junk document ID containing spaces/symbols.
9. **Value Poisoning on Update:** User `alice` updates `/users/alice/posts/post1` setting `caption` to a 2,000-character string (exceeds `maxLength: 600`).
10. **Client-Forged Timestamp:** User `alice` creates `/users/alice/chronicles/c1` with `createdAt` set to a past date instead of server timestamp.
11. **Immutable Field Tampering:** User `alice` updates `/users/alice/chronicles/c1` modifying `createdAt` or `ownerUid`.
12. **Unscoped List Scraping:** User `bob` runs `list` on `/users/alice/posts` or `/sync_snapshots`.
