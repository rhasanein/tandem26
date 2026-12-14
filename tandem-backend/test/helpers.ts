import {randomUUID} from "node:crypto";
import {deleteApp, initializeApp as initClientApp} from "firebase/app";
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
} from "firebase/auth";
import {
  connectFunctionsEmulator,
  getFunctions,
  httpsCallable,
} from "firebase/functions";
import {
  connectStorageEmulator,
  getStorage,
  ref,
  uploadBytes,
} from "firebase/storage";
import {getApps, initializeApp} from "firebase-admin/app";
import {getFirestore} from "firebase-admin/firestore";

// `demo-` project IDs can never reach a real Firebase project, so tests are
// safe to run anywhere. `firebase emulators:exec` sets the *_EMULATOR_HOST
// variables that the Admin SDK reads.
export const PROJECT_ID = "demo-tandem";
export const BUCKET = `${PROJECT_ID}.appspot.com`;
const CLIENT_CONFIG = {
  projectId: PROJECT_ID,
  apiKey: "fake-api-key",
  storageBucket: BUCKET,
};

if (getApps().length === 0) {
  initializeApp({projectId: PROJECT_ID});
}
/** Admin Firestore, used by tests to inspect what functions wrote. */
export const adminDb = getFirestore();

export interface TestUser {
  uid: string;
  /** Calls a callable function as this user. Resolves to its return value. */
  call<T = unknown>(name: string, data?: unknown): Promise<T>;
  /** Uploads bytes to Cloud Storage as this user (storage.rules apply). */
  upload(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  close(): Promise<void>;
}

/**
 * Signs up a brand-new user in the Auth emulator. Each user gets its own
 * client app instance, so several users can act at the same time, the same
 * way several phones would.
 * @return {Promise<TestUser>} The signed-in user.
 */
export async function newUser(): Promise<TestUser> {
  const app = initClientApp(
    CLIENT_CONFIG,
    `user-${randomUUID()}`
  );
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", {disableWarnings: true});
  const functions = getFunctions(app);
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);
  const storage = getStorage(app);
  connectStorageEmulator(storage, "127.0.0.1", 9199);

  const cred = await createUserWithEmailAndPassword(
    auth,
    `${randomUUID()}@example.com`,
    "password123"
  );

  return {
    uid: cred.user.uid,
    call: async <T>(name: string, data?: unknown) =>
      (await httpsCallable(functions, name)(data)).data as T,
    upload: async (path, bytes, contentType) => {
      await uploadBytes(ref(storage, path), bytes, {contentType});
    },
    close: () => deleteApp(app),
  };
}

/**
 * Calls a function without signing in.
 * @param {string} name The callable function name.
 * @param {unknown} data The request body.
 * @return {Promise<unknown>} The function's return value.
 */
export async function callSignedOut(
  name: string,
  data?: unknown
): Promise<unknown> {
  const app = initClientApp(
    CLIENT_CONFIG,
    `anon-${randomUUID()}`
  );
  const functions = getFunctions(app);
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);
  try {
    return (await httpsCallable(functions, name)(data)).data;
  } finally {
    await deleteApp(app);
  }
}

/**
 * Creates a user who already has a profile. Most features need one.
 * @param {string} firstName Profile first name.
 * @return {Promise<TestUser>} The signed-in user.
 */
export async function newUserWithProfile(
  firstName = "Alex"
): Promise<TestUser> {
  const user = await newUser();
  await user.call("createProfile", {firstName});
  return user;
}
