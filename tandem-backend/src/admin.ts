import {getApps, initializeApp} from "firebase-admin/app";
import {getFirestore} from "firebase-admin/firestore";

// The Admin SDK runs with server privileges and bypasses Firestore security
// rules. That is why every function must check `request.auth` itself before
// it reads or writes on a user's behalf.
if (getApps().length === 0) {
  initializeApp();
}

export const db = getFirestore();
