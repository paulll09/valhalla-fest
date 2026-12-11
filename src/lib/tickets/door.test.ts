import { describe, expect, it } from "vitest";
import { isOwnLostEntry } from "./door";

const failedAt = 1_000_000;

describe("isOwnLostEntry (door retry after a lost answer)", () => {
  it("accepts the entry this staff member made when the request failed", () => {
    expect(isOwnLostEntry(failedAt, { usedAt: failedAt - 300, usedBy: "Puerta 1" }, "Puerta 1")).toBe(true);
  });

  it("rejects when there was no failed request (a normal rescan)", () => {
    expect(isOwnLostEntry(undefined, { usedAt: failedAt, usedBy: "Puerta 1" }, "Puerta 1")).toBe(false);
  });

  it("rejects an entry made long after the failure (the ticket shown again later)", () => {
    expect(isOwnLostEntry(failedAt, { usedAt: failedAt + 60_000, usedBy: "Puerta 1" }, "Puerta 1")).toBe(false);
  });

  it("rejects an entry made at another door", () => {
    expect(isOwnLostEntry(failedAt, { usedAt: failedAt, usedBy: "Puerta 2" }, "Puerta 1")).toBe(false);
  });

  it("rejects a ticket without entry data", () => {
    expect(isOwnLostEntry(failedAt, { usedAt: null, usedBy: null }, "Puerta 1")).toBe(false);
    expect(isOwnLostEntry(failedAt, null, "Puerta 1")).toBe(false);
  });
});
