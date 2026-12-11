import type { PriceStage } from "./types";

/** 4x3 promo applied per group of 4: 8 tickets pay 6. */
export function ticketsToPay(quantity: number): number {
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new RangeError(`Invalid ticket quantity: ${quantity}`);
  }
  return quantity - Math.floor(quantity / 4);
}

export function orderTotal(quantity: number, unitPrice: number): number {
  return ticketsToPay(quantity) * unitPrice;
}

function isActive(stage: PriceStage, sold: number, now: Date): boolean {
  const underLimit = stage.maxSold === undefined || sold < stage.maxSold;
  const beforeEnd = stage.endsAt === undefined || now < new Date(stage.endsAt);
  return !stage.closed && underLimit && beforeEnd;
}

function currentIndex(stages: PriceStage[], sold: number, now: Date): number {
  if (stages.length === 0) throw new Error("A fiesta needs at least one price stage");
  const index = stages.findIndex((stage) => isActive(stage, sold, now));
  return index === -1 ? stages.length - 1 : index;
}

export function currentStage(stages: PriceStage[], sold: number, now = new Date()): PriceStage {
  return stages[currentIndex(stages, sold, now)];
}

export function nextStage(
  stages: PriceStage[],
  sold: number,
  now = new Date(),
): PriceStage | undefined {
  // A stage the owner closed will never apply: announce the next open one.
  return stages.slice(currentIndex(stages, sold, now) + 1).find((stage) => !stage.closed);
}

/** Tickets left before the price goes up, when the current stage is quantity-limited. */
export function remainingInStage(
  stages: PriceStage[],
  sold: number,
  now = new Date(),
): number | undefined {
  const stage = currentStage(stages, sold, now);
  if (stage.maxSold === undefined) return undefined;
  return Math.max(stage.maxSold - sold, 0);
}

export function isLowStock(capacity: number, sold: number, threshold: number): boolean {
  return capacity - sold <= threshold;
}

const ars = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0,
});

export function formatPrice(value: number): string {
  return ars.format(value);
}
