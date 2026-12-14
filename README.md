# Tandem

Tandem is a mobile-first social utility built to help small groups of college friends (especially those nearing graduation) make the most of their remaining time together and in the places that shaped them. Designed for intentional connection, the app enables users to collaboratively track shared experiences, post meaningful memories, and reinforce group identity; tech stack: ReactNative/ TypeScript/ Expo, Firebase

UI Development on Figma: https://www.figma.com/design/rt0gEEW3a0dtWleSUUn796/Tandem--UI?node-id=0-1&t=G7WktxHOkXiFKwqz-1

## Backend

[![Backend](https://github.com/rhasanein/tandem26/actions/workflows/backend.yml/badge.svg)](https://github.com/rhasanein/tandem26/actions/workflows/backend.yml)

The backend replaces the app's local-only state (profiles, friend groups, the bucket list, and memories) with shared, secure, persistent data. It's built on Firebase: TypeScript Cloud Functions (v2), Firestore, Cloud Storage and Firebase Auth.

### Architecture

```mermaid
flowchart LR
  subgraph Phone["React Native app"]
    UI[Screens]
  end

  subgraph Firebase
    Auth[Firebase Auth]
    Fn["Cloud Functions<br/>(callable, Admin SDK)"]
    FS[(Firestore)]
    GCS[(Cloud Storage)]
    FR{{firestore.rules}}
    SR{{storage.rules}}
  end

  UI -- "sign up / sign in" --> Auth
  UI -- "writes: createProfile, createGroup,<br/>joinGroup, completeBucketItem, ..." --> Fn
  Fn -- "verified uid from ID token" --> Auth
  Fn -- "transactions" --> FS
  Fn -- "check upload exists" --> GCS
  UI -- "reads (members only)" --> FR --> FS
  UI -- "photo upload / download" --> SR --> GCS
  SR -. "membership check" .-> FS
```

**Writes go through functions, reads go straight to Firestore.** Every
mutation is a callable Cloud Function that verifies the caller's ID token,
validates input, checks their role, and writes in a transaction. Clients
read directly from Firestore and Storage, and the security rules only allow
members of a group to see that group's data. Photos are the one direct
client write: they upload straight to Storage, guarded by `storage.rules`.

### API

| Function | Who can call it | What it does |
| --- | --- | --- |
| `createProfile` | any signed-in user | creates `users/{uid}`, never overwrites |
| `createGroup` | users with a profile | group + owner membership, atomically |
| `createInvite` | group **owner** | random 8-character code, 7-day expiry, optional `maxUses` |
| `joinGroup` | users with a profile | redeems a code; checks expiry, uses and group size in one transaction |
| `removeMember` | group **owner** | removes a member (never the owner) |
| `addBucketItem` | members | shared or personal item, plus a feed entry |
| `completeBucketItem` | members (owner only for personal items) | marks it done and logs exactly one feed entry |
| `createMemory` | members | turns an uploaded photo into a memory, plus a feed entry |

Full schema: [`docs/data-model.md`](docs/data-model.md).

### Design decisions

| Decision | Why | Tradeoff |
| --- | --- | --- |
| **Identity comes from the ID token, never from request data** | A client can put any uid in a request body. A verified token can't be forged. | None worth having. |
| **All writes in callable functions; rules are read-only** | Validation and authorization live in tested TypeScript, and rules stay small. | Function latency, and no offline writes. |
| **`groups/{id}/members/{uid}` is the single source of truth for access** | Functions (`requireRole`), Firestore rules and Storage rules all check the same document. | Each rules check costs one document read. |
| **Transactions for read-check-write** (joins, completions, memories) | Two clients racing can't both pass a check like `uses < maxUses`. Proven by concurrency tests. | Contention on hot docs: about 1 write/s per group doc. |
| **The change and its feed entry are written in the same transaction** | The activity feed can't miss or invent events. | Every feature has to remember to log. |
| **Idempotent operations** (join twice, complete twice, retry `createMemory`) | Mobile networks retry, and duplicate taps happen. | Callers check `alreadyMember` / `alreadyCompleted` / `alreadyExists`. |
| **`create()` and deterministic IDs** (uid, invite code, `sha256(photoPath)`) | Uniqueness is enforced by Firestore, not by "check then write". | IDs carry meaning, so changing the scheme means a migration. |
| **Direct-to-Storage photo uploads** | Large files never pass through a function. | Abandoned uploads leave orphaned files, which need a cleanup job. |
| **Denormalized names and titles** (`firstName` on members, `itemTitle` in the feed) | Screens render with one query, because Firestore has no joins. | Renames need fan-out updates. |

### Running it locally

Requirements: Node 22 (`.node-version`), Java 21+, and `firebase-tools` installed globally.

```bash
npm --prefix tandem-backend ci
npm --prefix tandem-backend run lint
npm --prefix tandem-backend test                  # all tests, emulators started automatically
npm --prefix tandem-backend run test:rules        # security rules only
npm --prefix tandem-backend run test:concurrency  # race-condition tests only
firebase emulators:start --project demo-tandem    # play with it; UI at http://127.0.0.1:4000
```

Tests use the `demo-tandem` project ID. Firebase guarantees that `demo-*`
projects never touch real cloud resources.

### Tests

| Suite | What it proves |
| --- | --- |
| `*.unit.test.ts` | input validation, with no emulator needed |
| `profiles` / `groups` / `bucketList` / `memories` | each function through real HTTP calls with real ID tokens: auth, roles, validation, and happy paths |
| `firestore.rules` / `storage.rules` | what a malicious client could do by skipping our functions: it can't |
| `concurrency` | invariants hold when 5–10 clients hit the same documents at once |

CI ([`.github/workflows/backend.yml`](.github/workflows/backend.yml)) runs lint, type-checking and the full suite on every push and pull request that touches the backend.
