import {randomInt} from "node:crypto";
import {FieldValue, Timestamp} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {db} from "./admin";
import {
  MAX_GROUP_SIZE,
  memberRef,
  requireProfileName,
  requireRole,
} from "./membership";
import {requireAuth, requireObject, requireString} from "./validation";

// No 0/O or 1/I/L, so codes are easy to read aloud and type.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_USES_LIMIT = MAX_GROUP_SIZE;

/**
 * Generates a random invite code with a cryptographic RNG. 31^8 is about
 * 850 billion possibilities, so codes can't practically be guessed.
 * @return {string} An 8-character code.
 */
export function generateInviteCode(): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

/**
 * Creates an invite code for a group. Owner only.
 *
 * The code is the document ID (invites/{code}), so joining is a direct
 * lookup and `create()` guarantees two invites never share a code.
 */
export const createInvite = onCall(async (request) => {
  const uid = requireAuth(request.auth);
  const data = requireObject(request.data);
  const groupId = requireString(data, "groupId", 128);
  const maxUses = parseMaxUses(data.maxUses);

  const expiresAt = Timestamp.fromMillis(Date.now() + INVITE_TTL_MS);

  // A collision is astronomically unlikely, but retrying is cheap and makes
  // the code correct rather than "probably correct".
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateInviteCode();
    try {
      await db.runTransaction(async (tx) => {
        await requireRole(tx, groupId, uid, ["owner"]);
        tx.create(db.doc(`invites/${code}`), {
          groupId,
          createdBy: uid,
          createdAt: FieldValue.serverTimestamp(),
          expiresAt,
          maxUses,
          uses: 0,
        });
      });
      return {code, expiresAt: expiresAt.toDate().toISOString()};
    } catch (err) {
      if ((err as {code?: unknown})?.code !== 6) throw err;
    }
  }
  throw new HttpsError("internal", "Could not generate an invite code.");
});

/**
 * Joins the group an invite code points to.
 *
 * Everything happens in one transaction: read the invite, the group, the
 * caller's profile and membership; check expiry, use count and group size;
 * then write the member doc and bump both counters. If two people use the
 * last slot of an invite at the same moment, Firestore runs the transactions
 * one after the other (or aborts and retries one), so the second one sees
 * the updated `uses` and is rejected. The counters can never go past their
 * limits.
 */
export const joinGroup = onCall(async (request) => {
  const uid = requireAuth(request.auth);
  const data = requireObject(request.data);
  const code = requireString(data, "code", 32).toUpperCase();

  return db.runTransaction(async (tx) => {
    const inviteRef = db.doc(`invites/${code}`);
    const invite = await tx.get(inviteRef);
    if (!invite.exists) {
      throw new HttpsError("not-found", "Invite code not found.");
    }
    const groupId = invite.get("groupId") as string;
    const groupRef = db.doc(`groups/${groupId}`);

    const [group, member] = await tx.getAll(groupRef, memberRef(groupId, uid));
    const firstName = await requireProfileName(tx, uid);

    // Joining twice is a no-op, not an error. That makes the call safe to
    // retry (for example after a flaky network) and it doesn't use up the
    // invite again.
    if (member.exists) {
      return {groupId, alreadyMember: true};
    }
    if (!group.exists) {
      throw new HttpsError("not-found", "This group no longer exists.");
    }
    if ((invite.get("expiresAt") as Timestamp).toMillis() < Date.now()) {
      throw new HttpsError("failed-precondition", "This invite has expired.");
    }
    const maxUses = invite.get("maxUses") as number | null;
    if (maxUses !== null && invite.get("uses") >= maxUses) {
      throw new HttpsError("resource-exhausted", "This invite is used up.");
    }
    if (group.get("memberCount") >= MAX_GROUP_SIZE) {
      throw new HttpsError("resource-exhausted", "This group is full.");
    }

    tx.create(memberRef(groupId, uid), {
      uid,
      firstName,
      role: "member",
      joinedAt: FieldValue.serverTimestamp(),
    });
    tx.update(groupRef, {memberCount: FieldValue.increment(1)});
    tx.update(inviteRef, {uses: FieldValue.increment(1)});
    return {groupId, alreadyMember: false};
  });
});

/**
 * Parses the optional maxUses field. Missing means unlimited.
 * @param {unknown} value The raw value.
 * @return {number | null} A whole number from 1 to the limit, or null.
 */
function parseMaxUses(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_USES_LIMIT
  ) {
    throw new HttpsError(
      "invalid-argument",
      `maxUses must be a whole number from 1 to ${MAX_USES_LIMIT}.`
    );
  }
  return value;
}
