import {HttpsError} from "firebase-functions/v2/https";

/**
 * Small, dependency-free validators for callable function input.
 *
 * Client input is untrusted: anyone can call a function with any JSON, not
 * only our app. Each helper either returns a clean value or throws an
 * `invalid-argument` HttpsError, which the client receives as a readable
 * error instead of a generic 500.
 */

/**
 * Makes sure the request body is a plain object.
 * @param {unknown} data The raw `request.data` from a callable function.
 * @return {Record<string, unknown>} The same value, typed as an object.
 */
export function requireObject(data: unknown): Record<string, unknown> {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new HttpsError("invalid-argument", "Request body must be an object.");
  }
  return data as Record<string, unknown>;
}

/**
 * Reads a required string, trims it, and checks its length.
 * @param {Record<string, unknown>} data The request body.
 * @param {string} field The field name, used in error messages.
 * @param {number} maxLength Longest allowed value after trimming.
 * @return {string} The trimmed value.
 */
export function requireString(
  data: Record<string, unknown>,
  field: string,
  maxLength: number
): string {
  const value = data[field];
  if (typeof value !== "string") {
    throw new HttpsError("invalid-argument", `${field} must be a string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new HttpsError("invalid-argument", `${field} is required.`);
  }
  if (trimmed.length > maxLength) {
    throw new HttpsError(
      "invalid-argument",
      `${field} must be at most ${maxLength} characters.`
    );
  }
  return trimmed;
}

/**
 * Reads an optional string. Missing, null, or blank values become null, so
 * the stored document always has the field with a predictable type.
 * @param {Record<string, unknown>} data The request body.
 * @param {string} field The field name, used in error messages.
 * @param {number} maxLength Longest allowed value after trimming.
 * @return {string | null} The trimmed value, or null.
 */
export function optionalString(
  data: Record<string, unknown>,
  field: string,
  maxLength: number
): string | null {
  const value = data[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new HttpsError("invalid-argument", `${field} must be a string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > maxLength) {
    throw new HttpsError(
      "invalid-argument",
      `${field} must be at most ${maxLength} characters.`
    );
  }
  return trimmed;
}

/**
 * Throws `unauthenticated` unless the caller is signed in.
 * @param {{uid: string} | undefined} auth The callable `request.auth`.
 * @return {string} The verified uid of the caller.
 */
export function requireAuth(auth: {uid: string} | undefined): string {
  if (!auth?.uid) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  return auth.uid;
}
