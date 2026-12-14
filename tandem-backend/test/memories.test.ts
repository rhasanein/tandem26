import {randomUUID} from "node:crypto";
import {afterAll, beforeAll, describe, expect, it} from "vitest";
import {adminDb, newUserWithProfile, TestUser} from "./helpers";

// A few bytes are enough: the emulator stores whatever we send, and the
// rules only look at size and content type.
const PHOTO = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

describe("memories", () => {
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
      name: "Trip",
    }));
    const {code} = await owner.call<{code: string}>("createInvite", {groupId});
    await friend.call("joinGroup", {code});
  });
  afterAll(() =>
    Promise.all([owner.close(), friend.close(), outsider.close()])
  );

  const pathFor = (user: TestUser) =>
    `groups/${groupId}/uploads/${user.uid}/${randomUUID()}.jpg`;

  it("uploads a photo and creates a memory linked to an item", async () => {
    const {itemId} = await owner.call<{itemId: string}>("addBucketItem", {
      groupId,
      title: "Hike the Dish",
    });
    const photoPath = pathFor(friend);
    await friend.upload(photoPath, PHOTO, "image/jpeg");

    const result = await friend.call<{memoryId: string}>("createMemory", {
      groupId,
      photoPath,
      caption: "Hiked the Dish!",
      itemId,
    });

    const memory = await adminDb
      .doc(`groups/${groupId}/memories/${result.memoryId}`)
      .get();
    expect(memory.data()).toMatchObject({
      photoPath,
      caption: "Hiked the Dish!",
      itemId,
      itemTitle: "Hike the Dish",
      createdBy: friend.uid,
      createdByName: "Farah",
    });
    const feed = await adminDb
      .collection(`groups/${groupId}/activity`)
      .where("memoryId", "==", result.memoryId)
      .get();
    expect(feed.docs.map((d) => d.get("type"))).toEqual(["memory_added"]);
  });

  it("is idempotent for the same upload", async () => {
    const photoPath = pathFor(owner);
    await owner.upload(photoPath, PHOTO, "image/jpeg");
    const first = await owner.call<{memoryId: string}>("createMemory", {
      groupId,
      photoPath,
    });
    const second = await owner.call("createMemory", {groupId, photoPath});
    expect(second).toEqual({memoryId: first.memoryId, alreadyExists: true});
  });

  it("requires the photo to be uploaded first", async () => {
    await expect(
      owner.call("createMemory", {groupId, photoPath: pathFor(owner)})
    ).rejects.toMatchObject({code: "functions/failed-precondition"});
  });

  it("won't attach someone else's upload", async () => {
    const photoPath = pathFor(owner);
    await owner.upload(photoPath, PHOTO, "image/jpeg");
    await expect(
      friend.call("createMemory", {groupId, photoPath})
    ).rejects.toMatchObject({code: "functions/invalid-argument"});
  });

  it("blocks outsiders at the storage rules and in the function", async () => {
    const photoPath = pathFor(outsider);
    await expect(
      outsider.upload(photoPath, PHOTO, "image/jpeg")
    ).rejects.toMatchObject({code: "storage/unauthorized"});
    await expect(
      outsider.call("createMemory", {groupId, photoPath})
    ).rejects.toBeTruthy();
  });

  it("rejects non-images at upload time", async () => {
    await expect(
      friend.upload(pathFor(friend), PHOTO, "application/pdf")
    ).rejects.toMatchObject({code: "storage/unauthorized"});
  });
});
