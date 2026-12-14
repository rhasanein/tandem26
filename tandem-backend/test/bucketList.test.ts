import {afterAll, beforeAll, describe, expect, it} from "vitest";
import {adminDb, newUserWithProfile, TestUser} from "./helpers";

describe("bucket list", () => {
  let owner: TestUser;
  let friend: TestUser;
  let outsider: TestUser;
  let groupId: string;

  beforeAll(async () => {
    [owner, friend, outsider] = await Promise.all([
      newUserWithProfile("Olivia"),
      newUserWithProfile("Farah"),
      newUserWithProfile("Eve"),
    ]);
    ({groupId} = await owner.call<{groupId: string}>("createGroup", {
      name: "Seniors",
    }));
    const {code} = await owner.call<{code: string}>("createInvite", {groupId});
    await friend.call("joinGroup", {code});
  });
  afterAll(() =>
    Promise.all([owner.close(), friend.close(), outsider.close()])
  );

  const add = (user: TestUser, title: string, personal?: boolean) =>
    user.call<{itemId: string}>("addBucketItem", {groupId, title, personal});
  const complete = (user: TestUser, itemId: string) =>
    user.call<{alreadyCompleted: boolean; activityId: string | null}>(
      "completeBucketItem",
      {groupId, itemId}
    );
  const activityFor = async (itemId: string, type: string) =>
    (
      await adminDb
        .collection(`groups/${groupId}/activity`)
        .where("itemId", "==", itemId)
        .where("type", "==", type)
        .get()
    ).docs;

  it("adds a shared item and logs it", async () => {
    const {itemId} = await add(friend, "Fountain Hop");
    const item = await adminDb.doc(`groups/${groupId}/items/${itemId}`).get();
    expect(item.data()).toMatchObject({
      title: "Fountain Hop",
      ownerUid: null,
      createdBy: friend.uid,
      completed: false,
    });
    const logged = await activityFor(itemId, "item_added");
    expect(logged).toHaveLength(1);
    expect(logged[0].get("actorName")).toBe("Farah");
  });

  it("completes an item and writes exactly one activity entry", async () => {
    const {itemId} = await add(owner, "Picnic at the Oval");
    const result = await complete(friend, itemId);
    expect(result.alreadyCompleted).toBe(false);

    const item = await adminDb.doc(`groups/${groupId}/items/${itemId}`).get();
    expect(item.get("completed")).toBe(true);
    expect(item.get("completedBy")).toBe(friend.uid);

    const logged = await activityFor(itemId, "item_completed");
    expect(logged.map((d) => d.id)).toEqual([result.activityId]);
  });

  it("completing twice is a no-op", async () => {
    const {itemId} = await add(owner, "Sunrise hike");
    await complete(owner, itemId);
    expect(await complete(friend, itemId)).toEqual({
      alreadyCompleted: true,
      activityId: null,
    });
    expect(await activityFor(itemId, "item_completed")).toHaveLength(1);
  });

  it("only the owner of a personal item can complete it", async () => {
    const {itemId} = await add(owner, "Learn to surf", true);
    await expect(complete(friend, itemId)).rejects.toMatchObject({
      code: "functions/permission-denied",
    });
    await complete(owner, itemId);
  });

  it("outsiders can't add or complete", async () => {
    await expect(add(outsider, "Sneak in")).rejects.toMatchObject({
      code: "functions/not-found",
    });
    const {itemId} = await add(owner, "Movie night");
    await expect(complete(outsider, itemId)).rejects.toMatchObject({
      code: "functions/not-found",
    });
  });

  it("rejects a blank title and unknown items", async () => {
    await expect(add(owner, " ")).rejects.toMatchObject({
      code: "functions/invalid-argument",
    });
    await expect(complete(owner, "missing")).rejects.toMatchObject({
      code: "functions/not-found",
    });
  });
});
