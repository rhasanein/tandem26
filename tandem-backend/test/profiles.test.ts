import {describe, expect, it} from "vitest";
import {adminDb, callSignedOut, newUser} from "./helpers";

// Integration tests: real HTTP calls into the Functions emulator, with real
// ID tokens from the Auth emulator, writing to the Firestore emulator.
describe("createProfile", () => {
  it("rejects callers who are not signed in", async () => {
    await expect(
      callSignedOut("createProfile", {firstName: "Alex"})
    ).rejects.toMatchObject({code: "functions/unauthenticated"});
  });

  it("creates users/{uid} for the caller", async () => {
    const user = await newUser();
    const result = await user.call("createProfile", {
      firstName: " Alex ",
      instagramHandle: "@Alex_1",
    });
    expect(result).toEqual({uid: user.uid});

    const snap = await adminDb.doc(`users/${user.uid}`).get();
    expect(snap.data()).toMatchObject({
      firstName: "Alex",
      instagramHandle: "alex_1",
      photoPath: null,
    });
    // Timestamps come from the server clock, not the client.
    expect(snap.get("createdAt").toDate()).toBeInstanceOf(Date);
    await user.close();
  });

  it("ignores a uid in the request body", async () => {
    const attacker = await newUser();
    await attacker.call("createProfile", {firstName: "Eve", uid: "victim"});
    expect((await adminDb.doc("users/victim").get()).exists).toBe(false);
    expect((await adminDb.doc(`users/${attacker.uid}`).get()).exists).toBe(
      true
    );
    await attacker.close();
  });

  it("rejects invalid input without writing anything", async () => {
    const user = await newUser();
    await expect(
      user.call("createProfile", {firstName: ""})
    ).rejects.toMatchObject({code: "functions/invalid-argument"});
    expect((await adminDb.doc(`users/${user.uid}`).get()).exists).toBe(false);
    await user.close();
  });

  it("never overwrites an existing profile", async () => {
    const user = await newUser();
    await user.call("createProfile", {firstName: "Alex"});
    await expect(
      user.call("createProfile", {firstName: "Mallory"})
    ).rejects.toMatchObject({code: "functions/already-exists"});

    const snap = await adminDb.doc(`users/${user.uid}`).get();
    expect(snap.get("firstName")).toBe("Alex");
    await user.close();
  });

  it("lets exactly one of two simultaneous calls win", async () => {
    const user = await newUser();
    const results = await Promise.allSettled([
      user.call("createProfile", {firstName: "First"}),
      user.call("createProfile", {firstName: "Second"}),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await user.close();
  });
});
