import {FieldValue} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {db} from "./admin";
import {memberRef, requireProfileName, requireRole} from "./membership";
import {requireAuth, requireObject, requireString} from "./validation";

export const GROUP_NAME_MAX = 60;

/**
 * Creates a group with the caller as its owner.
 *
 * The group doc and the owner's member doc are written in one transaction:
 * either both exist or neither does. Without that, a crash between the two
 * writes would leave a group with no members that nobody can ever manage.
 */
export const createGroup = onCall(async (request) => {
  const uid = requireAuth(request.auth);
  const data = requireObject(request.data);
  const name = requireString(data, "name", GROUP_NAME_MAX);

  const groupRef = db.collection("groups").doc();
  await db.runTransaction(async (tx) => {
    const firstName = await requireProfileName(tx, uid);
    tx.create(groupRef, {
      name,
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
      memberCount: 1,
    });
    tx.create(memberRef(groupRef.id, uid), {
      uid,
      firstName,
      role: "owner",
      joinedAt: FieldValue.serverTimestamp(),
    });
  });

  return {groupId: groupRef.id};
});

/**
 * Removes a member. Only the owner can do it, and the owner can't be
 * removed (a group always has exactly one owner).
 */
export const removeMember = onCall(async (request) => {
  const uid = requireAuth(request.auth);
  const data = requireObject(request.data);
  const groupId = requireString(data, "groupId", 128);
  const targetUid = requireString(data, "uid", 128);

  await db.runTransaction(async (tx) => {
    await requireRole(tx, groupId, uid, ["owner"]);
    const target = await tx.get(memberRef(groupId, targetUid));
    if (!target.exists) {
      throw new HttpsError("not-found", "That user isn't in this group.");
    }
    if (target.get("role") === "owner") {
      throw new HttpsError(
        "failed-precondition",
        "The owner can't be removed from their own group."
      );
    }
    tx.delete(target.ref);
    tx.update(db.doc(`groups/${groupId}`), {
      memberCount: FieldValue.increment(-1),
    });
  });

  return {removed: targetUid};
});
