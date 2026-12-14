import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
} from "firebase/firestore";
import {afterAll, beforeAll, describe, it} from "vitest";
import {rulesEnv} from "./rulesEnv";

// These tests talk to Firestore directly, the way a modified app or a
// script with our public config could. They prove the rules hold even if
// someone skips our Cloud Functions entirely.
let env: RulesTestEnvironment;
const G = "rules-group";

beforeAll(async () => {
  env = await rulesEnv();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users/alice"), {firstName: "Alice"});
    await setDoc(doc(db, `groups/${G}`), {name: "G", memberCount: 2});
    await setDoc(doc(db, `groups/${G}/members/alice`), {
      uid: "alice",
      role: "owner",
    });
    await setDoc(doc(db, `groups/${G}/members/bob`), {
      uid: "bob",
      role: "member",
    });
    await setDoc(doc(db, "invites/CODE2345"), {groupId: G});
    await setDoc(doc(db, `groups/${G}/items/i1`), {title: "Hike"});
    await setDoc(doc(db, `groups/${G}/activity/a1`), {type: "item_added"});
  });
});
afterAll(() => env.cleanup());

const as = (uid: string) => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();

describe("users", () => {
  it("owner can read their profile", () =>
    assertSucceeds(getDoc(doc(as("alice"), "users/alice"))));
  it("others can't read it", () =>
    assertFails(getDoc(doc(as("bob"), "users/alice"))));
  it("signed-out users can't read it", () =>
    assertFails(getDoc(doc(anon(), "users/alice"))));
  it("nobody writes profiles directly", () =>
    assertFails(setDoc(doc(as("alice"), "users/alice"), {firstName: "X"})));
});

describe("groups", () => {
  it("members can read the group", () =>
    assertSucceeds(getDoc(doc(as("bob"), `groups/${G}`))));
  it("members can read each other's member docs", () =>
    assertSucceeds(getDoc(doc(as("bob"), `groups/${G}/members/alice`))));
  it("a user can query their own memberships", () =>
    assertSucceeds(getDocs(query(collectionGroup(as("bob"), "members"),
      where("uid", "==", "bob")))));
  it("outsiders can't read the group", () =>
    assertFails(getDoc(doc(as("eve"), `groups/${G}`))));
  it("outsiders can't read a member doc", () =>
    assertFails(getDoc(doc(as("eve"), `groups/${G}/members/bob`))));
  it("nobody can add themselves as a member", () =>
    assertFails(setDoc(doc(as("eve"), `groups/${G}/members/eve`), {
      uid: "eve",
      role: "owner",
    })));
  it("a member can't promote themselves", () =>
    assertFails(setDoc(doc(as("bob"), `groups/${G}/members/bob`), {
      uid: "bob",
      role: "owner",
    })));
  it("collection-group query for someone else's groups fails", () =>
    assertFails(getDocs(query(collectionGroup(as("eve"), "members"),
      where("uid", "==", "bob")))));
});

describe("invites", () => {
  it("can't be read by clients, even members", () =>
    assertFails(getDoc(doc(as("alice"), "invites/CODE2345"))));
});

describe("bucket list and activity", () => {
  it("members can read items and activity", async () => {
    await assertSucceeds(getDoc(doc(as("bob"), `groups/${G}/items/i1`)));
    await assertSucceeds(getDoc(doc(as("bob"), `groups/${G}/activity/a1`)));
  });
  it("outsiders can't read items or activity", async () => {
    await assertFails(getDoc(doc(as("eve"), `groups/${G}/items/i1`)));
    await assertFails(getDoc(doc(as("eve"), `groups/${G}/activity/a1`)));
  });
  it("members can't complete items directly", () =>
    assertFails(setDoc(doc(as("bob"), `groups/${G}/items/i1`), {
      title: "Hike",
      completed: true,
    })));
  it("members can't forge activity entries", () =>
    assertFails(setDoc(doc(as("bob"), `groups/${G}/activity/fake`), {
      type: "item_completed",
    })));
});
