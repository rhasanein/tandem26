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

## groups/{groupId}

| Field         | Type      | Rules                                       |
| ------------- | --------- | ------------------------------------------- |
| `name`        | string    | trimmed, 1–60 chars                         |
| `createdBy`   | uid       | the caller of `createGroup`                 |
| `createdAt`   | timestamp | server time                                 |
| `memberCount` | number    | kept in sync in the same transaction as joins and removals, max 50 |

**Written by:** `createGroup`, `joinGroup`, `removeMember`. **Read by:** members.

### groups/{groupId}/members/{uid}

| Field       | Type                    | Notes                                         |
| ----------- | ----------------------- | --------------------------------------------- |
| `uid`       | string                  | duplicated from the doc ID so collection-group queries can filter on it |
| `firstName` | string                  | copied from the profile at join time          |
| `role`      | `"owner"` \| `"member"` | exactly one owner per group                   |
| `joinedAt`  | timestamp               | server time                                   |

This document is the **single source of truth for access**. Functions check
it with `requireRole()` and security rules check it with `exists()`.

- **Why a subcollection and not a `memberIds` array on the group?** Roles
  and join dates need a place to live, and a doc per member scales without
  rewriting the whole group on every join. "Which groups am I in?" is a
  collection-group query: `collectionGroup("members").where("uid", "==", me)`.
- **Why copy `firstName`?** Profiles are private to their owner. Copying the
  name onto the member doc lets friends see who is in the group without
  opening up every profile. If someone renames themselves, a later
  `updateProfile` would update these copies.

## invites/{code}

| Field       | Type          | Notes                                    |
| ----------- | ------------- | ---------------------------------------- |
| `groupId`   | string        | group the code joins                     |
| `createdBy` | uid           | always an owner                          |
| `createdAt` | timestamp     | server time                              |
| `expiresAt` | timestamp     | 7 days after creation                    |
| `maxUses`   | number \| null | null = unlimited                        |
| `uses`      | number        | incremented in the join transaction      |

**Written and read by functions only.** Clients never read invites, so codes
can't be listed. The code is the document ID: joining is a direct lookup, and
`create()` guarantees that codes are unique.
