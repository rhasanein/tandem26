import {DocumentReference, Transaction} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";
import {db} from "./admin";

/**
 * Role-based access control for groups.
 *
 * Membership lives at groups/{groupId}/members/{uid}. That document is the
 * single source of truth for "is this user in the group, and with what
 * role". Both Cloud Functions (here) and security rules (firestore.rules,
 * storage.rules) read the same document, so they can't disagree.
 */
export type Role = "owner" | "member";

export const MAX_GROUP_SIZE = 50;

export interface Membership {
  role: Role;
  firstName: string;
}

/**
 * Reference to a member document.
 * @param {string} groupId The group.
 * @param {string} uid The user.
 * @return {DocumentReference} groups/{groupId}/members/{uid}
 */
export function memberRef(groupId: string, uid: string): DocumentReference {
  return db.doc(`groups/${groupId}/members/${uid}`);
}

/**
 * Inside a transaction, checks that `uid` belongs to the group with one of
 * the allowed roles. Reading the member doc inside the transaction means
 * that if the role changes before we commit, Firestore retries us and we
 * re-check against the new value.
 *
 * Non-members get `not-found` rather than `permission-denied`, so a caller
 * can't use error messages to probe which group IDs exist.
 * @param {Transaction} tx The running transaction.
 * @param {string} groupId The group.
 * @param {string} uid The caller.
 * @param {Role[]} allowed Roles allowed to perform the action.
 * @return {Promise<Membership>} The caller's role and name.
 */
export async function requireRole(
  tx: Transaction,
  groupId: string,
  uid: string,
  allowed: Role[] = ["owner", "member"]
): Promise<Membership> {
  const snap = await tx.get(memberRef(groupId, uid));
  if (!snap.exists) {
    throw new HttpsError("not-found", "Group not found.");
  }
  const role = snap.get("role") as Role;
  if (!allowed.includes(role)) {
    throw new HttpsError(
      "permission-denied",
      `Only a group ${allowed.join(" or ")} can do this.`
    );
  }
  return {role, firstName: snap.get("firstName") as string};
}

/**
 * Inside a transaction, reads the caller's profile. Group features need one
 * (we copy the first name onto the member doc).
 * @param {Transaction} tx The running transaction.
 * @param {string} uid The caller.
 * @return {Promise<string>} The caller's first name.
 */
export async function requireProfileName(
  tx: Transaction,
  uid: string
): Promise<string> {
  const snap = await tx.get(db.doc(`users/${uid}`));
  if (!snap.exists) {
    throw new HttpsError(
      "failed-precondition",
      "Create your profile before joining groups."
    );
  }
  return snap.get("firstName") as string;
}
