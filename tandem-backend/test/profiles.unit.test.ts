import {describe, expect, it} from "vitest";
import {parseProfileInput} from "../src/profiles";

// Pure validation tests: no emulator, no network, run in milliseconds.
describe("parseProfileInput", () => {
  it("trims the first name and defaults the handle to null", () => {
    expect(parseProfileInput({firstName: "  Alex "})).toEqual({
      firstName: "Alex",
      instagramHandle: null,
    });
  });

  it("normalizes an Instagram handle", () => {
    const input = parseProfileInput({
      firstName: "Alex",
      instagramHandle: " @Alex.Smith_ ",
    });
    expect(input.instagramHandle).toBe("alex.smith_");
  });

  it("treats a blank handle as no handle", () => {
    const input = parseProfileInput({firstName: "Alex", instagramHandle: " "});
    expect(input.instagramHandle).toBeNull();
  });

  it.each([
    ["missing body", undefined],
    ["array body", ["Alex"]],
    ["missing firstName", {}],
    ["non-string firstName", {firstName: 42}],
    ["blank firstName", {firstName: "   "}],
    ["too-long firstName", {firstName: "a".repeat(51)}],
    ["handle with spaces", {firstName: "A", instagramHandle: "al ex"}],
    ["handle with symbols", {firstName: "A", instagramHandle: "alex!"}],
    ["too-long handle", {firstName: "A", instagramHandle: "a".repeat(31)}],
    ["non-string handle", {firstName: "A", instagramHandle: 7}],
  ])("rejects %s", (_label, body) => {
    expect(() => parseProfileInput(body)).toThrowError(
      expect.objectContaining({code: "invalid-argument"})
    );
  });
});
