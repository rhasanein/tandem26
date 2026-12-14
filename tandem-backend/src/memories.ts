import {createHash} from "node:crypto";
import {getStorage} from "firebase-admin/storage";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {logActivity} from "./activity";
import {db} from "./admin";
import {requireRole} from "./membership";
import {
  optionalString,
  requireAuth,
  requireObject,
  requireString,
} from "./validation";

export const CAPTION_MAX = 200;

// groups/{groupId}/uploads/{uid}/{name}.{ext}, the only place storage.rules
// lets a member upload to.
const UPLOAD_PATH = new RegExp(
  "^groups/([^/]+)/uploads/([^/]+)/[A-Za-z0-9_-]{1,64}" +
    "\\.(jpe?g|png|webp|heic)$"
);

/**
 * Turns an uploaded photo into a memory.
 *
 * Upload flow, in two steps:
 * 1. The app uploads the photo straight to Cloud Storage. storage.rules
 *    checks membership, file type and size, so big files never pass
 *    through a function.
 * 2. The app calls this function with the photo's path. We check the path
 *    is the caller's own upload in this group, confirm the file really
 *    exists and is an image, then write the memory and its feed entry in
 *    one transaction.
 *
 * The memory ID is derived from the photo path, so calling this twice for
 * the same upload (a retry) returns the same memory instead of a duplicate.
 */
export const createMemory = onCall(async (request) => {
  const uid = requireAuth(request.auth);
  const data = requireObject(request.data);
  const groupId = requireString(data, "groupId", 128);
  const photoPath = requireString(data, "photoPath", 300);
  const caption = optionalString(data, "caption", CAPTION_MAX);
  const itemId = optionalString(data, "itemId", 128);

  const match = UPLOAD_PATH.exec(photoPath);
  if (!match || match[1] !== groupId || match[2] !== uid) {
    throw new HttpsError(
      "invalid-argument",
      "photoPath must be your own upload in this group."
    );
  }

  const file = getStorage().bucket().file(photoPath);
  const [exists] = await file.exists();
  if (!exists) {
    throw new HttpsError("failed-precondition", "Upload the photo first.");
  }
  const [metadata] = await file.getMetadata();
  if (!String(metadata.contentType ?? "").startsWith("image/")) {
    throw new HttpsError("invalid-argument", "That file isn't an image.");
  }

  const memoryId = createHash("sha256")
    .update(photoPath)
    .digest("hex")
    .slice(0, 20);
  const memoryRef = db.doc(`groups/${groupId}/memories/${memoryId}`);

  return db.runTransaction(async (tx) => {
    const me = await requireRole(tx, groupId, uid);
    const existing = await tx.get(memoryRef);
    let itemTitle: string | null = null;
    if (itemId !== null) {
      const item = await tx.get(db.doc(`groups/${groupId}/items/${itemId}`));
      if (!item.exists) {
        throw new HttpsError("not-found", "Bucket list item not found.");
      }
      itemTitle = item.get("title") as string;
    }
    if (existing.exists) {
      return {memoryId, alreadyExists: true};
    }

    tx.create(memoryRef, {
      photoPath,
      caption,
      itemId,
      itemTitle,
      createdBy: uid,
      createdByName: me.firstName,
      createdAt: FieldValue.serverTimestamp(),
    });
    logActivity(tx, groupId, {
      type: "memory_added",
      actorUid: uid,
      actorName: me.firstName,
      itemId,
      itemTitle,
      memoryId,
    });
    return {memoryId, alreadyExists: false};
  });
});
