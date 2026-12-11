import { describe, expect, it } from "vitest";
import {
  currentStage,
  isLowStock,
  nextStage,
  remainingInStage,
  orderTotal,
} from "./pricing";
import type { PriceStage } from "./types";

const stages: PriceStage[] = [
  { label: "Preventa 1", price: 8000, maxSold: 100 },
  { label: "Preventa 2", price: 10000, maxSold: 200 },
  { label: "Puerta", price: 12000 },
];

describe("orderTotal (no promo: every ticket is paid)", () => {
  it.each([
    [1, 8000],
    [4, 32000],
    [8, 64000],
  ])("%i tickets -> %i", (qty, total) => {
    expect(orderTotal(qty, 8000)).toBe(total);
  });

  it("rejects non-positive or fractional quantities", () => {
    expect(() => orderTotal(0, 8000)).toThrow();
    expect(() => orderTotal(-1, 8000)).toThrow();
    expect(() => orderTotal(1.5, 8000)).toThrow();
  });
});

describe("currentStage (by quantity sold)", () => {
  const now = new Date("2026-12-10T00:00:00Z");
  it("returns first stage while sold is below its limit", () => {
    expect(currentStage(stages, 0, now).label).toBe("Preventa 1");
    expect(currentStage(stages, 99, now).label).toBe("Preventa 1");
  });
  it("moves to next stage once the limit is reached", () => {
    expect(currentStage(stages, 100, now).label).toBe("Preventa 2");
  });
  it("falls back to the last stage", () => {
    expect(currentStage(stages, 500, now).label).toBe("Puerta");
  });
  it("also supports date-based stages", () => {
    const dated: PriceStage[] = [
      { label: "Early", price: 5000, endsAt: "2026-12-05T00:00:00Z" },
      { label: "Normal", price: 7000 },
    ];
    expect(currentStage(dated, 0, now).label).toBe("Normal");
    expect(currentStage(dated, 0, new Date("2026-12-01T00:00:00Z")).label).toBe("Early");
  });
});

describe("nextStage and remainingInStage", () => {
  const now = new Date("2026-12-10T00:00:00Z");
  it("returns the following stage", () => {
    expect(nextStage(stages, 40, now)?.label).toBe("Preventa 2");
    expect(nextStage(stages, 300, now)).toBeUndefined();
  });
  it("counts tickets left before the price goes up", () => {
    expect(remainingInStage(stages, 63, now)).toBe(37);
    expect(remainingInStage(stages, 300, now)).toBeUndefined();
  });
});

describe("isLowStock", () => {
  it("is true when remaining capacity is at or below the threshold", () => {
    expect(isLowStock(500, 450, 50)).toBe(true);
    expect(isLowStock(500, 449, 50)).toBe(false);
  });
});
