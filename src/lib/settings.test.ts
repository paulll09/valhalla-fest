import { describe, expect, it } from "vitest";
import { currentStage, nextStage } from "./pricing";
import { defaultSettings, describeChanges, parseSettings, publicSold, stageBoard, type FiestaSettings } from "./settings";
import type { PriceStage } from "./types";

const stages: PriceStage[] = [
  { label: "Preventa 1", price: 8000, maxSold: 100 },
  { label: "Preventa 2", price: 10000, maxSold: 200 },
  { label: "Puerta", price: 12000 },
];

const base: FiestaSettings = defaultSettings(stages);

function input(overrides: Partial<Record<string, unknown>> = {}) {
  return { stages, salesPaused: false, counterVisible: false, counterMin: 0, ...overrides };
}

function errorOf(value: unknown): string {
  const result = parseSettings(value);
  if (result.ok) throw new Error("expected an error");
  return result.error;
}

describe("closed stages (S2)", () => {
  it("skips a closed stage even with room left", () => {
    const closed = [{ ...stages[0], closed: true }, stages[1], stages[2]];
    expect(currentStage(closed, 10).label).toBe("Preventa 2");
  });

  it("never announces a closed stage as the next price", () => {
    const closedNext = [stages[0], { ...stages[1], closed: true }, stages[2]];
    expect(nextStage(closedNext, 0)?.label).toBe("Puerta");
    expect(nextStage(stages, 0)?.label).toBe("Preventa 2");
  });
});

describe("defaultSettings", () => {
  it("starts with sales open and the counter hidden", () => {
    expect(base).toEqual({ stages, salesPaused: false, counterVisible: false, counterMin: 0 });
  });
});

describe("parseSettings (S1)", () => {
  it("accepts valid settings and trims labels", () => {
    const result = parseSettings(input({ stages: [{ label: "  Preventa 1 ", price: 9000, maxSold: 50 }, { label: "Puerta", price: 12000 }] }));
    expect(result).toEqual({
      ok: true,
      settings: {
        stages: [{ label: "Preventa 1", price: 9000, maxSold: 50 }, { label: "Puerta", price: 12000 }],
        salesPaused: false,
        counterVisible: false,
        counterMin: 0,
      },
    });
  });

  it("keeps closed and endsAt, drops null limits", () => {
    const result = parseSettings(
      input({
        stages: [
          { label: "Preventa 1", price: 8000, maxSold: 100, closed: true, endsAt: "2026-12-20T00:00:00-03:00" },
          { label: "Puerta", price: 12000, maxSold: null },
        ],
      }),
    );
    expect(result.ok && result.settings.stages).toEqual([
      { label: "Preventa 1", price: 8000, maxSold: 100, closed: true, endsAt: "2026-12-20T00:00:00-03:00" },
      { label: "Puerta", price: 12000 },
    ]);
  });

  it.each([
    [null, "Configuración inválida"],
    [input({ stages: [] }), "Tiene que haber entre 1 y 6 tandas"],
    [input({ stages: Array(7).fill(stages[2]) }), "Tiene que haber entre 1 y 6 tandas"],
    [input({ stages: [{ label: " ", price: 1 }] }), "Cada tanda necesita un nombre (hasta 30 letras)"],
    [input({ stages: [{ label: "x".repeat(31), price: 1 }] }), "Cada tanda necesita un nombre (hasta 30 letras)"],
    [input({ stages: [{ label: "Puerta", price: 10.5 }] }), "El precio de Puerta tiene que ser un número entero entre 0 y 10.000.000"],
    [input({ stages: [{ label: "Puerta", price: -1 }] }), "El precio de Puerta tiene que ser un número entero entre 0 y 10.000.000"],
    [input({ stages: [{ label: "Puerta", price: "8000" }] }), "El precio de Puerta tiene que ser un número entero entre 0 y 10.000.000"],
    [input({ stages: [{ label: "P1", price: 1, maxSold: 0 }, stages[2]] }), "El cupo de P1 tiene que ser un número entero entre 1 y 100.000"],
    [input({ stages: [{ label: "P1", price: 1, endsAt: "mañana" }, stages[2]] }), "La fecha de fin de P1 no es válida"],
    [input({ stages: [stages[2], { ...stages[2], label: "puerta" }] }), "Hay dos tandas con el nombre puerta"],
    [input({ stages: [stages[1], stages[0], stages[2]] }), "El cupo de Preventa 1 tiene que ser mayor que el de la tanda anterior"],
    [input({ stages: [stages[0], { ...stages[2], closed: true }] }), "La última tanda no se puede cerrar: pausá la venta"],
    [input({ salesPaused: "si" }), "Configuración inválida"],
    [input({ counterVisible: 1 }), "Configuración inválida"],
    [input({ counterMin: -5 }), "El mínimo del contador tiene que ser un número entero entre 0 y 100.000"],
  ])("rejects %j", (value, message) => {
    expect(errorOf(value)).toBe(message);
  });
});

/** formatPrice separates "$" with a no-break space. */
const changes = (a: FiestaSettings, b: FiestaSettings) => describeChanges(a, b).map((s) => s.replace(/ /g, " "));

describe("describeChanges (history)", () => {
  it("reports nothing when nothing changed", () => {
    expect(changes(base, base)).toEqual([]);
  });

  it("describes price, limit, close, rename, add and remove", () => {
    const after: FiestaSettings = {
      ...base,
      stages: [
        { label: "Preventa 1", price: 9000, maxSold: 50, closed: true },
        { label: "Preventa VIP", price: 10000 },
      ],
    };
    expect(changes(base, after)).toEqual([
      "Preventa 1: precio $ 8.000 → $ 9.000",
      "Preventa 1: cupo 100 → 50",
      "Preventa 1: cerrada",
      "Preventa 2 ahora se llama Preventa VIP",
      "Preventa VIP: cupo 200 → sin cupo",
      "Se quitó la tanda Puerta",
    ]);
    expect(changes(after, base)).toContain("Nueva tanda Puerta: $ 12.000");
    expect(changes(after, base)).toContain("Preventa 1: reabierta");
  });

  it("describes pause and counter changes", () => {
    expect(changes(base, { ...base, salesPaused: true, counterVisible: true, counterMin: 150 })).toEqual([
      "Venta pausada",
      "Contador visible desde 150 vendidas",
    ]);
    const visible = { ...base, counterVisible: true, counterMin: 150 };
    expect(changes(visible, { ...visible, counterMin: 100 })).toEqual(["Contador: mínimo 150 → 100"]);
    expect(changes({ ...visible, salesPaused: true }, base)).toEqual([
      "Venta reanudada",
      "Contador oculto",
      "Contador: mínimo 150 → 0",
    ]);
  });

  it("records a new counter minimum while the counter is hidden (it must be saved)", () => {
    expect(changes(base, { ...base, counterMin: 150 })).toEqual(["Contador: mínimo 0 → 150"]);
  });
});

describe("publicSold (S3: real count, only above the threshold)", () => {
  const visible = { ...base, counterVisible: true, counterMin: 150 };

  it("hides the count while the counter is off", () => {
    expect(publicSold(base, 500)).toBeNull();
  });

  it("hides the count below the threshold and shows the real one from it", () => {
    expect(publicSold(visible, 149)).toBeNull();
    expect(publicSold(visible, 150)).toBe(150);
    expect(publicSold(visible, 377)).toBe(377);
  });
});

describe("stageBoard (public stage list)", () => {
  it("marks sold-out, current and upcoming stages with what is left", () => {
    expect(stageBoard(stages, 120)).toEqual([
      { label: "Preventa 1", price: 8000, status: "sold_out", remaining: null },
      { label: "Preventa 2", price: 10000, status: "current", remaining: 80 },
      { label: "Puerta", price: 12000, status: "upcoming", remaining: null },
    ]);
  });

  it("shows a stage closed by the owner as sold out", () => {
    const closed = [{ ...stages[0], closed: true }, stages[1], stages[2]];
    expect(stageBoard(closed, 10).map((s) => s.status)).toEqual(["sold_out", "current", "upcoming"]);
  });

  it("marks a stage that ended by date as ended, not sold out", () => {
    const dated = [{ label: "Early", price: 5000, endsAt: "2026-01-01T00:00:00Z" }, stages[2]];
    expect(stageBoard(dated, 0, new Date("2026-02-01T00:00:00Z")).map((s) => s.status)).toEqual(["ended", "current"]);
  });
});
