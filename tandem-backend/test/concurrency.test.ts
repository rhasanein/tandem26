import {randomUUID} from "node:crypto";
import {afterAll, describe, expect, it} from "vitest";
import {adminDb, newUserWithProfile, TestUser} from "./helpers";

/**
 * Concurrency tests: many real clients hit the same documents at the same
 * moment, and we check the invariants still hold afterwards.
 *
 * Each TestUser is its own client app with its own ID token, so these are
 * separate HTTP requests racing through the Functions emulator into the
 * Firestore emulator, the same shape of traffic as several phones.
 */

const users: TestUser[] = [];
afterAll(() => Promise.all(users.map((u) => u.close())));

const makeUsers = async (n: number, prefix = "User") => {
  const created = await Promise.all(
    Array.from({length: n}, (_, i) => newUserWithProfile(`${prefix}${i}`))
  );
  users.push(...created);
  return created;
};

const fulfilled = <T>(results: PromiseSettledResult<T>[]) =>
  results.filter(
    (r): r is PromiseFulfilledResult<T> => r.status === "fulfilled"
  );

const rejectionCodes = (results: PromiseSettledResult<unknown>[]) =>
  results
    .filter((r): r is PromiseRejectedResult => r.status === "rejected")
    .map((r) => (r.reason as {code?: string}).code);

/**
 * Creates a group owned by a fresh user.
 * @return {Promise<{owner: TestUser, groupId: string}>} The group.
 */
async function newGroup() {
  const [owner] = await makeUsers(1, "Owner");
  const {groupId} = await owner.call<{groupId: string}>("createGroup", {
    name: `Race ${randomUUID().slice(0, 6)}`,
  });
  return {owner, groupId};
}

/**
 * Checks the denormalized counter matches the real number of member docs.
 * @param {string} groupId The group to check.
 */
async function expectMemberCountConsistent(groupId: string) {
  const [group, members] = await Promise.all([
    adminDb.doc(`groups/${groupId}`).get(),
    adminDb.collection(`groups/${groupId}/members`).get(),
  ]);
  expect(group.get("memberCount")).toBe(members.size);
}

describe("joining under contention", () => {
  it("a single-use invite admits exactly one of 8 simultaneous joiners",
    async () => {
      const {owner, groupId} = await newGroup();
      const {code} = await owner.call<{code: string}>("createInvite", {
        groupId,
        maxUses: 1,
      });
      const racers = await makeUsers(8);

      const results = await Promise.allSettled(
        racers.map((u) => u.call("joinGroup", {code}))
      );

      expect(fulfilled(results)).toHaveLength(1);
      expect(new Set(rejectionCodes(results))).toEqual(
        new Set(["functions/resource-exhausted"])
      );
      const invite = await adminDb.doc(`invites/${code}`).get();
      expect(invite.get("uses")).toBe(1);
      await expectMemberCountConsistent(groupId);
    });

  it("a 3-use invite admits exactly 3 of 10 simultaneous joiners",
    async () => {
      const {owner, groupId} = await newGroup();
      const {code} = await owner.call<{code: string}>("createInvite", {
        groupId,
        maxUses: 3,
      });
      const racers = await makeUsers(10);

      const results = await Promise.allSettled(
        racers.map((u) => u.call("joinGroup", {code}))
      );

      expect(fulfilled(results)).toHaveLength(3);
      expect((await adminDb.doc(`invites/${code}`).get()).get("uses")).toBe(3);
      await expectMemberCountConsistent(groupId);
    });

  it("the last seat in a full group goes to exactly one joiner", async () => {
    const {owner, groupId} = await newGroup();
    const {code} = await owner.call<{code: string}>("createInvite", {groupId});
    // Pretend 48 other people already joined: 49 of 50 seats taken.
    await adminDb.doc(`groups/${groupId}`).update({memberCount: 49});
    const racers = await makeUsers(5);

    const results = await Promise.allSettled(
      racers.map((u) => u.call("joinGroup", {code}))
    );

    expect(fulfilled(results)).toHaveLength(1);
    const group = await adminDb.doc(`groups/${groupId}`).get();
    expect(group.get("memberCount")).toBe(50);
  });

  it("one user double-tapping join is counted once", async () => {
    const {owner, groupId} = await newGroup();
    const {code} = await owner.call<{code: string}>("createInvite", {groupId});
    const [user] = await makeUsers(1);

    const results = await Promise.all(
      Array.from({length: 5}, () =>
        user.call<{alreadyMember: boolean}>("joinGroup", {code})
      )
    );

    expect(results.filter((r) => !r.alreadyMember)).toHaveLength(1);
    expect((await adminDb.doc(`invites/${code}`).get()).get("uses")).toBe(1);
    await expectMemberCountConsistent(groupId);
  });

  it("joins and removals interleaved keep memberCount exact", async () => {
    const {owner, groupId} = await newGroup();
    const {code} = await owner.call<{code: string}>("createInvite", {groupId});
    const first = await makeUsers(6);
    await Promise.all(first.map((u) => u.call("joinGroup", {code})));
    const second = await makeUsers(6);

    await Promise.allSettled([
      ...second.map((u) => u.call("joinGroup", {code})),
      ...first.map((u) =>
        owner.call("removeMember", {groupId, uid: u.uid})
      ),
      // Removing the same person twice at once must only count once.
      owner.call("removeMember", {groupId, uid: first[0].uid}),
    ]);

    await expectMemberCountConsistent(groupId);
    const group = await adminDb.doc(`groups/${groupId}`).get();
    expect(group.get("memberCount")).toBe(1 + second.length);
  });
});

describe("bucket list under contention", () => {
  it("6 members completing one item at once log exactly one entry",
    async () => {
      const {owner, groupId} = await newGroup();
      const {code} = await owner.call<{code: string}>("createInvite", {
        groupId,
      });
      const friends = await makeUsers(5);
      await Promise.all(friends.map((u) => u.call("joinGroup", {code})));
      const {itemId} = await owner.call<{itemId: string}>("addBucketItem", {
        groupId,
        title: "Fountain hop",
      });

      const results = await Promise.all(
        [owner, ...friends].map((u) =>
          u.call<{alreadyCompleted: boolean}>("completeBucketItem", {
            groupId,
            itemId,
          })
        )
      );

      expect(results.filter((r) => !r.alreadyCompleted)).toHaveLength(1);
      const feed = await adminDb
        .collection(`groups/${groupId}/activity`)
        .where("itemId", "==", itemId)
        .where("type", "==", "item_completed")
        .get();
      expect(feed.size).toBe(1);
      const item = await adminDb
        .doc(`groups/${groupId}/items/${itemId}`)
        .get();
      expect(feed.docs[0].get("actorUid")).toBe(item.get("completedBy"));
    });

  it("concurrent adds all land, each with its own feed entry", async () => {
    const {owner, groupId} = await newGroup();
    const titles = Array.from({length: 10}, (_, i) => `Idea ${i}`);

    const added = await Promise.all(
      titles.map((title) =>
        owner.call<{itemId: string}>("addBucketItem", {groupId, title})
      )
    );

    const items = await adminDb.collection(`groups/${groupId}/items`).get();
    expect(items.size).toBe(10);
    const feed = await adminDb
      .collection(`groups/${groupId}/activity`)
      .where("type", "==", "item_added")
      .get();
    expect(new Set(feed.docs.map((d) => d.get("itemId")))).toEqual(
      new Set(added.map((a) => a.itemId))
    );
  });
});

describe("memories under contention", () => {
  it("retrying createMemory in parallel makes one memory", async () => {
    const {owner, groupId} = await newGroup();
    const photoPath =
      `groups/${groupId}/uploads/${owner.uid}/${randomUUID()}.jpg`;
    await owner.upload(photoPath, new Uint8Array([1, 2, 3]), "image/jpeg");

    const results = await Promise.all(
      Array.from({length: 4}, () =>
        owner.call<{memoryId: string; alreadyExists: boolean}>(
          "createMemory",
          {groupId, photoPath}
        )
      )
    );

    expect(new Set(results.map((r) => r.memoryId)).size).toBe(1);
    expect(results.filter((r) => !r.alreadyExists)).toHaveLength(1);
    const feed = await adminDb
      .collection(`groups/${groupId}/activity`)
      .where("type", "==", "memory_added")
      .get();
    expect(feed.size).toBe(1);
  });
});
