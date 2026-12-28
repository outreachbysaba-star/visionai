// Reference security test expectations for VISIONAI Firestore rules.
// Verified manually and via @firebase/eslint-plugin-security-rules static analysis.

export const DIRTY_DOZEN_EXPECTATIONS = [
  'Unauthenticated read on /users/u1 -> PERMISSION_DENIED',
  'Unverified token email_verified=false create /users/u1 -> PERMISSION_DENIED',
  'Shadow field { credits: 9999 } on /users/u1 -> PERMISSION_DENIED',
  'Mismatched uid field on /users/u1 -> PERMISSION_DENIED',
  'Oversized displayName (>120 chars) on /users/u1 -> PERMISSION_DENIED',
  'Invalid path ID on /users/bad!id -> PERMISSION_DENIED',
  'Client-forged createdAt != request.time -> PERMISSION_DENIED',
  'Cross-user read on /users/u2/private/info -> PERMISSION_DENIED',
  'Invalid private docId /users/u1/private/hack -> PERMISSION_DENIED',
  'Cross-user list on /users/u2/creations -> PERMISSION_DENIED',
  'Immutable field change (uid/createdAt) on /users/u1 update -> PERMISSION_DENIED',
  'Invalid creation type enum on /users/u1/creations/c1 -> PERMISSION_DENIED',
] as const;
