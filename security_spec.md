# Security Specification for VISIONAI Firestore Rules

## 1. Data Invariants
1. A user document `/users/{userId}` can only be created, read, or updated by the verified authenticated user whose `request.auth.uid == userId`.
2. Private PII (`/users/{userId}/private/{docId}`) is strictly isolated (`docId == 'info'`) and readable/writable only by the verified owner (`request.auth.uid == userId`).
3. Creation metadata under `/users/{userId}/creations/{creationId}` belongs strictly to `{userId}` (`data.uid == request.auth.uid`) and is immutable once created (read/create/delete only by owner).
4. Client SDKs can never read another user's profile, email, or creations, and can never write authoritative credit balances (credits and daily resets are enforced strictly on the Express server in SQLite).

## 2. Adversarial Payloads ("Dirty Dozen")
1. Unauthenticated read on `/users/uid1`.
2. Unverified email (`email_verified == false`) attempting to create `/users/uid1`.
3. Shadow field injection (`isAdmin: true`, `credits: 9999`) on `/users/uid1` create.
4. UID spoofing (`uid: 'otherUser'`) on `/users/uid1` create.
5. Over-length `displayName` (> 120 chars) on `/users/uid1`.
6. Invalid ID path variable (`../etc` or 200+ chars) on `/users/{userId}`.
7. Client timestamp spoofing (`createdAt != request.time`) on `/users/uid1`.
8. Cross-user `get` on `/users/uid2/private/info`.
9. Writing unexpected docId `/users/uid1/private/other`.
10. Cross-user `list` query attempting to scrape `/users/{otherUid}/creations`.
11. Mutating immutable `uid` or `createdAt` on `/users/uid1` update.
12. Invalid `type` enum or missing required fields on `/users/uid1/creations/c1`.
