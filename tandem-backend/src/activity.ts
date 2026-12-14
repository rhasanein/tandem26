import {FieldValue, Transaction} from "firebase-admin/firestore";
import {db} from "./admin";

export type ActivityType = "item_added" | "item_completed" | "memory_added";

export interface ActivityEntry {
  type: ActivityType;
  actorUid: string;
  actorName: string;
  itemId?: string | null;
  itemTitle?: string | null;
  memoryId?: string | null;
}

/**
 * Adds an activity entry to the group's feed inside a transaction. Every
 * change that shows up in the feed is written in the same transaction as
 * the change itself, so the feed can't miss an event or show one that
 * didn't happen.
 * @param {Transaction} tx The running transaction.
 * @param {string} groupId The group.
 * @param {ActivityEntry} entry What happened.
 * @return {string} The new activity document ID.
 */
export function logActivity(
  tx: Transaction,
  groupId: string,
  entry: ActivityEntry
): string {
  const ref = db.collection(`groups/${groupId}/activity`).doc();
  tx.create(ref, {
    itemId: null,
    itemTitle: null,
    memoryId: null,
    ...entry,
    createdAt: FieldValue.serverTimestamp(),
  });
  return ref.id;
}
