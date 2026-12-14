import {FieldValue, Transaction} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {db} from "./admin";
import {requireRole} from "./membership";
import {requireAuth, requireObject, requireString} from "./validation";

export const ITEM_TITLE_MAX = 100;

export type ActivityType = "item_added" | "item_completed";

/**
 * Adds an activity entry to the group's feed inside a transaction. Every
 * change that shows up in the feed is written in the same transaction as
 * the change itself, so the feed can't miss an event or show one that
 * didn't happen.
 * @param {Transaction} tx The running transaction.
 * @param {string} groupId The group.
 * @param {object} entry What happened.
 * @return {string} The new activity document ID.
 */
function logActivity(
  tx: Transaction,
  groupId: string,
  entry: {
    type: ActivityType;
    actorUid: string;
    actorName: string;
    itemId: string;
    itemTitle: string;
  }
): string {
  const ref = db.collection(`groups/${groupId}/activity`).doc();
  tx.create(ref, {...entry, createdAt: FieldValue.serverTimestamp()});
  return ref.id;
}

/**
 * Adds an item to a group's bucket list. Members only.
 *
 * `personal: true` puts it on the caller's own list inside the group (the
 * app's per-person lists). Otherwise it's a shared item.
 */
export const addBucketItem = onCall(async (request) => {
  const uid = requireAuth(request.auth);
  const data = requireObject(request.data);
  const groupId = requireString(data, "groupId", 128);
  const title = requireString(data, "title", ITEM_TITLE_MAX);
  if (data.personal != null && typeof data.personal !== "boolean") {
    throw new HttpsError("invalid-argument", "personal must be a boolean.");
  }
  const personal = data.personal === true;

  const itemRef = db.collection(`groups/${groupId}/items`).doc();
  await db.runTransaction(async (tx) => {
    const me = await requireRole(tx, groupId, uid);
    tx.create(itemRef, {
      title,
      ownerUid: personal ? uid : null,
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
      completed: false,
      completedBy: null,
      completedAt: null,
    });
    logActivity(tx, groupId, {
      type: "item_added",
      actorUid: uid,
      actorName: me.firstName,
      itemId: itemRef.id,
      itemTitle: title,
    });
  });

  return {itemId: itemRef.id};
});

/**
 * Marks a bucket-list item as done and records it in the activity feed.
 *
 * Read the item, check it isn't done yet, then update it and create the
 * activity entry, all in one transaction. If two friends tap "done" at the
 * same moment, only one transaction sees `completed: false`. The other
 * re-reads after it and returns `alreadyCompleted`, so the feed gets
 * exactly one "completed" entry.
 */
export const completeBucketItem = onCall(async (request) => {
  const uid = requireAuth(request.auth);
  const data = requireObject(request.data);
  const groupId = requireString(data, "groupId", 128);
  const itemId = requireString(data, "itemId", 128);

  return db.runTransaction(async (tx) => {
    const me = await requireRole(tx, groupId, uid);
    const itemRef = db.doc(`groups/${groupId}/items/${itemId}`);
    const item = await tx.get(itemRef);
    if (!item.exists) {
      throw new HttpsError("not-found", "Bucket list item not found.");
    }
    const ownerUid = item.get("ownerUid") as string | null;
    if (ownerUid !== null && ownerUid !== uid) {
      throw new HttpsError(
        "permission-denied",
        "Only its owner can complete a personal item."
      );
    }
    if (item.get("completed") === true) {
      return {alreadyCompleted: true, activityId: null};
    }

    tx.update(itemRef, {
      completed: true,
      completedBy: uid,
      completedAt: FieldValue.serverTimestamp(),
    });
    const activityId = logActivity(tx, groupId, {
      type: "item_completed",
      actorUid: uid,
      actorName: me.firstName,
      itemId,
      itemTitle: item.get("title") as string,
    });
    return {alreadyCompleted: false, activityId};
  });
});
