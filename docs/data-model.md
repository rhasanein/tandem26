# Tandem data model

Firestore is a document database. Every path below is a collection or a
document. All writes go through Cloud Functions (`tandem-backend/src`), so the
security rules in `firestore.rules` only grant the reads the app makes
directly.

## users/{uid}

One profile per Firebase Auth user. The document ID **is** the Auth uid.

| Field             | Type              | Required | Rules                                                     |
| ----------------- | ----------------- | -------- | --------------------------------------------------------- |
| `firstName`       | string            | yes      | trimmed, 1–50 chars                                       |
| `instagramHandle` | string \| null    | no       | leading `@` removed, lowercased, `[a-z0-9._]`, max 30     |
| `photoPath`       | string \| null    | no       | Storage path, set later (null on create)                  |
| `createdAt`       | timestamp         | yes      | server time                                               |
| `updatedAt`       | timestamp         | yes      | server time                                               |

**Written by:** `createProfile` only. **Read by:** the owner.

Why these choices:

- **uid as the document ID.** "One profile per user" becomes a property of
  the path, not something code has to check. Looking up a profile is a direct
  read with no query.
- **`create()` instead of `set()`.** `create()` fails if the document exists,
  and Firestore checks that atomically. A second call, even one racing the
  first, can't overwrite an existing profile.
- **Server timestamps.** `FieldValue.serverTimestamp()` is filled in by
  Firestore, so a client with a wrong (or faked) clock can't change them.
- **Absent optional values are stored as `null`.** Every profile has the same
  shape, which keeps reads in the app simple.
