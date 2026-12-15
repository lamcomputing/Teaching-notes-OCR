# Security Specification — Báo giảng OCR Firestore Rules

## 1. Data Invariants
1. Every document across `students`, `student_aliases`, `translation_memory`, `glossary_terms`, `calibration_samples`, `reports`, and `user_settings` belongs strictly to a single verified authenticated owner (`ownerId == request.auth.uid`, with `request.auth.token.email_verified == true`), or is accessible by the bootstrapped administrator (`hieult.oeavietnam@gmail.com` with `email_verified == true`).
2. `ownerId` and `createdAt` are immutable after document creation.
3. Timestamps (`createdAt`, `updatedAt`) MUST equal `request.time` (server timestamp).
4. Document IDs on single-document operations (`get`, `create`, `update`, `delete`) must satisfy `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, length `<= 128`).
5. Every string and array field is explicitly type-checked and bounded in size to prevent resource exhaustion ("Denial of Wallet").
6. No unverified email or anonymous user may read or write any collection; default catch-all denies everything.
7. Every `allow list` rule explicitly enforces `resource.data.ownerId == request.auth.uid || isAdmin()` (never blanket `isSignedIn()`).
8. Every `allow create` enforces strict `hasAll(...) && hasOnly(...)` keys; every `allow update` calls the entity's validation helper first and enforces explicit `affectedKeys().hasOnly(...)` action branches.

## 2. The "Dirty Dozen" Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated read** on `/students` or `/reports`.
2. **Unverified email write** (`email_verified: false`, even with admin email string).
3. **Cross-user get/list** reading another user's `/students/{id}` or `/reports/{id}`.
4. **Identity spoofing on create**: creating a `Student` with `ownerId: "victim_uid"`.
5. **Owner hijack on update**: changing `ownerId` on an existing `Report`.
6. **Shadow field injection**: adding ghost field `isAdmin: true` or `role: "admin"` to `Student` or `UserSettings`.
7. **ID poisoning**: creating `/students/` with a 200-char or special-character document ID.
8. **Fake client timestamp**: passing a backdated timestamp instead of `serverTimestamp()` (`request.time`) for `createdAt`/`updatedAt`.
9. **Immutable `createdAt` tampering**: modifying `createdAt` during an `update`.
10. **Oversized payload ("Denial of Wallet")**: submitting `full_name` with 500 chars (`> 160`) or `student_comments` array with 100 items (`> 60`).
11. **Invalid enum injection**: setting `status: "hacked"` on a `Report` or `field_type: "evil"` on `TranslationMemoryEntry`.
12. **Terminal approved-report direct tampering without unapprove**: modifying fields on an `approved` report without transitioning status or via unauthorized keys.
