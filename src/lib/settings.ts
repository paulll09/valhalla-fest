// Per-fiesta sale settings the owner edits from /admin: stages, pause and public counter.
// Defaults come from src/data/fiestas.ts; edits are stored in D1 (migrations/0003).
import { currentStage, formatPrice, nextStage, remainingInStage } from "./pricing";
import type { PriceStage } from "./types";

export interface FiestaSettings {
  stages: PriceStage[];
  /** Public purchase page stops sending new WhatsApp requests. Staff can still issue. */
  salesPaused: boolean;
  /** Show the real number of tickets sold on the purchase page... */
  counterVisible: boolean;
  /** ...only once at least this many were sold. */
  counterMin: number;
  /** Show how many tickets are left at the current price ("Quedan 37 a este precio"). */
  remainingVisible: boolean;
  /** Show the price of the next stage. */
  nextPriceVisible: boolean;
}

export const MAX_STAGES = 6;
export const MAX_LABEL_LENGTH = 30;
export const MAX_PRICE = 10_000_000;
export const MAX_LIMIT = 100_000;

const count = new Intl.NumberFormat("es-AR");

export function defaultSettings(stages: PriceStage[]): FiestaSettings {
  return { stages, salesPaused: false, counterVisible: false, counterMin: 0, remainingVisible: false, nextPriceVisible: true };
}

export type ParseResult = { ok: true; settings: FiestaSettings } | { ok: false; error: string };

const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

function parseStage(raw: unknown): PriceStage | string {
  if (!raw || typeof raw !== "object") return "Configuración inválida";
  const data = raw as Record<string, unknown>;
  const label = typeof data.label === "string" ? data.label.trim().replace(/\s+/g, " ") : "";
  if (!label || label.length > MAX_LABEL_LENGTH) return `Cada tanda necesita un nombre (hasta ${MAX_LABEL_LENGTH} letras)`;
  if (!isInt(data.price, 0, MAX_PRICE)) {
    return `El precio de ${label} tiene que ser un número entero entre 0 y ${count.format(MAX_PRICE)}`;
  }
  const stage: PriceStage = { label, price: data.price };
  if (data.maxSold !== undefined && data.maxSold !== null) {
    if (!isInt(data.maxSold, 1, MAX_LIMIT)) {
      return `El cupo de ${label} tiene que ser un número entero entre 1 y ${count.format(MAX_LIMIT)}`;
    }
    stage.maxSold = data.maxSold;
  }
  if (data.endsAt !== undefined && data.endsAt !== null) {
    if (typeof data.endsAt !== "string" || Number.isNaN(Date.parse(data.endsAt))) {
      return `La fecha de fin de ${label} no es válida`;
    }
    stage.endsAt = data.endsAt;
  }
  if (data.closed === true) stage.closed = true;
  return stage;
}

/** Validates settings sent by the panel. Error messages are shown to staff as is. */
export function parseSettings(raw: unknown): ParseResult {
  const fail = (error: string): ParseResult => ({ ok: false, error });
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail("Configuración inválida");
  const data = raw as Record<string, unknown>;
  if (!Array.isArray(data.stages) || data.stages.length < 1 || data.stages.length > MAX_STAGES) {
    return fail(`Tiene que haber entre 1 y ${MAX_STAGES} tandas`);
  }
  const stages: PriceStage[] = [];
  const labels = new Set<string>();
  let lastLimit = 0;
  for (const item of data.stages) {
    const stage = parseStage(item);
    if (typeof stage === "string") return fail(stage);
    const key = stage.label.toLocaleLowerCase("es-AR");
    if (labels.has(key)) return fail(`Hay dos tandas con el nombre ${stage.label}`);
    labels.add(key);
    // Limits count total tickets sold, so each stage must end after the previous one.
    if (stage.maxSold !== undefined) {
      if (stage.maxSold <= lastLimit) return fail(`El cupo de ${stage.label} tiene que ser mayor que el de la tanda anterior`);
      lastLimit = stage.maxSold;
    }
    stages.push(stage);
  }
  // The last stage is the fallback price: closing it would leave nothing to sell.
  if (stages[stages.length - 1].closed) return fail("La última tanda no se puede cerrar: pausá la venta");
  const switches = [data.salesPaused, data.counterVisible, data.remainingVisible, data.nextPriceVisible];
  if (switches.some((value) => typeof value !== "boolean")) return fail("Configuración inválida");
  if (!isInt(data.counterMin, 0, MAX_LIMIT)) {
    return fail(`El mínimo del contador tiene que ser un número entero entre 0 y ${count.format(MAX_LIMIT)}`);
  }
  return {
    ok: true,
    settings: {
      stages,
      salesPaused: data.salesPaused as boolean,
      counterVisible: data.counterVisible as boolean,
      counterMin: data.counterMin,
      remainingVisible: data.remainingVisible as boolean,
      nextPriceVisible: data.nextPriceVisible as boolean,
    },
  };
}

const limitText = (stage: PriceStage) => (stage.maxSold === undefined ? "sin cupo" : String(stage.maxSold));

/** Human-readable lines for the change history ("Preventa 1: precio $ 8.000 → $ 9.000"). Stages compare by position. */
export function describeChanges(before: FiestaSettings, after: FiestaSettings): string[] {
  const lines: string[] = [];
  const length = Math.max(before.stages.length, after.stages.length);
  for (let i = 0; i < length; i++) {
    const old = before.stages[i];
    const now = after.stages[i];
    if (!old) {
      lines.push(`Nueva tanda ${now.label}: ${formatPrice(now.price)}`);
      continue;
    }
    if (!now) {
      lines.push(`Se quitó la tanda ${old.label}`);
      continue;
    }
    if (old.label !== now.label) lines.push(`${old.label} ahora se llama ${now.label}`);
    if (old.price !== now.price) lines.push(`${now.label}: precio ${formatPrice(old.price)} → ${formatPrice(now.price)}`);
    if (old.maxSold !== now.maxSold) lines.push(`${now.label}: cupo ${limitText(old)} → ${limitText(now)}`);
    if (Boolean(old.closed) !== Boolean(now.closed)) lines.push(`${now.label}: ${now.closed ? "cerrada" : "reabierta"}`);
    if (old.endsAt !== now.endsAt) lines.push(`${now.label}: fin ${old.endsAt ?? "sin fecha"} → ${now.endsAt ?? "sin fecha"}`);
  }
  if (before.salesPaused !== after.salesPaused) lines.push(after.salesPaused ? "Venta pausada" : "Venta reanudada");
  // Every stored field must produce a line: a save with no lines is skipped.
  const turnedOn = !before.counterVisible && after.counterVisible;
  if (turnedOn) lines.push(`Contador visible desde ${after.counterMin} vendidas`);
  if (before.counterVisible && !after.counterVisible) lines.push("Contador oculto");
  if (!turnedOn && before.counterMin !== after.counterMin) {
    lines.push(`Contador: mínimo ${before.counterMin} → ${after.counterMin}`);
  }
  if (before.remainingVisible !== after.remainingVisible) {
    lines.push(`Cantidad que queda: ${after.remainingVisible ? "visible" : "oculta"}`);
  }
  if (before.nextPriceVisible !== after.nextPriceVisible) {
    lines.push(`Precio de la próxima tanda: ${after.nextPriceVisible ? "visible" : "oculto"}`);
  }
  return lines;
}

/** Real tickets sold, or null while the owner keeps the counter hidden or below its threshold. */
export function publicSold(settings: FiestaSettings, sold: number): number | null {
  return settings.counterVisible && sold >= settings.counterMin ? sold : null;
}

export interface PublicPrice {
  stage: string;
  price: number;
  /** Tickets left at this price; null when hidden by the owner or the stage has no limit. */
  remaining: number | null;
  /** Next stage; null when hidden by the owner or this is the final price. */
  nextStage: { label: string; price: number } | null;
}

/** Price info for the public home section: hidden values are never sent, not just not shown. */
export function publicPrice(settings: FiestaSettings, sold: number, now = new Date()): PublicPrice {
  const stage = currentStage(settings.stages, sold, now);
  const next = settings.nextPriceVisible ? nextStage(settings.stages, sold, now) : undefined;
  return {
    stage: stage.label,
    price: stage.price,
    remaining: settings.remainingVisible ? (remainingInStage(settings.stages, sold, now) ?? null) : null,
    nextStage: next ? { label: next.label, price: next.price } : null,
  };
}
