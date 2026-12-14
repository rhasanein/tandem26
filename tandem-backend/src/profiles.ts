import {FieldValue} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";
import {db} from "./admin";
import {
  optionalString,
  requireAuth,
  requireObject,
  requireString,
} from "./validation";

export const FIRST_NAME_MAX = 50;
// Instagram usernames: letters, numbers, periods and underscores, max 30.
const INSTAGRAM_HANDLE = /^[a-z0-9._]{1,30}$/;

export interface ProfileInput {
  firstName: string;
  instagramHandle: string | null;
}

/**
 * Validates and normalizes the createProfile request body. Kept separate
 * from the function so it can be unit tested without any emulator.
 * @param {unknown} raw The raw `request.data`.
 * @return {ProfileInput} Clean values that are safe to store.
 */
export function parseProfileInput(raw: unknown): ProfileInput {
  const data = requireObject(raw);
  const firstName = requireString(data, "firstName", FIRST_NAME_MAX);

  let instagramHandle = optionalString(data, "instagramHandle", 31);
  if (instagramHandle !== null) {
    // Accept "@alex" or "Alex" from the UI, store one canonical form.
    instagramHandle = instagramHandle.replace(/^@/, "").toLowerCase();
    if (!INSTAGRAM_HANDLE.test(instagramHandle)) {
      throw new HttpsError(
        "invalid-argument",
        "instagramHandle may only use letters, numbers, . and _ (max 30)."
      );
    }
  }

  return {firstName, instagramHandle};
}

/**
 * Creates the signed-in user's profile at users/{uid}.
 *
 * - The uid comes from the verified ID token, never from the request body.
 * - `create()` fails if the document exists, so a second call can't
 *   overwrite a profile, even if two calls race each other.
 */
export const createProfile = onCall(async (request) => {
  const uid = requireAuth(request.auth);
  const input = parseProfileInput(request.data);

  const profile = {
    firstName: input.firstName,
    instagramHandle: input.instagramHandle,
    photoPath: null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  try {
    await db.doc(`users/${uid}`).create(profile);
  } catch (err) {
    if (isAlreadyExists(err)) {
      throw new HttpsError("already-exists", "Profile already exists.");
    }
    throw err;
  }

  return {uid};
});

/**
 * Firestore reports "document already exists" as gRPC status 6.
 * @param {unknown} err The error thrown by `create()`.
 * @return {boolean} Whether it was an ALREADY_EXISTS error.
 */
function isAlreadyExists(err: unknown): boolean {
  return (err as {code?: unknown})?.code === 6;
}
