// Integration tests: the real API handler against a local D1 (SQLite via wrangler's miniflare).
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { handleApi, type Env } from "./index";

// Fixed fiestas: tests must not change when the real event data in src/data/fiestas.ts does.
vi.mock("../src/data/fiestas", () => {
  const base = { venue: "Salón", town: "Pueblo", djs: [], faq: [] };
  return {
    fiestas: [
      {
        ...base,
        slug: "ano-nuevo-2027",
        name: "Año Nuevo",
        startsAt: "2027-01-01T01:30:00-03:00",
        capacity: 800,
        lowStockThreshold: 80,
        stages: [
          { label: "Preventa 1", price: 9000, maxSold: 250 },
          { label: "Puerta", price: 14000 },
        ],
      },
      {
        ...base,
        slug: "reyes-2027",
        name: "Reyes",
        flyer: "/media/flyers/reyes.webp",
        startsAt: "2027-01-06T00:30:00-03:00",
        capacity: 400,
        lowStockThreshold: 40,
        stages: [
          { label: "Preventa 1", price: 7000, maxSold: 150 },
          { label: "Puerta", price: 10000 },
        ],
      },
    ],
  };
});

const SECRET = "integration-secret-with-32-plus-characters";
const PASSWORD = "clave-de-prueba";
const BASE = "https://valhalla.test";

let proxy: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database; FLYERS: R2Bucket }>>>;
let env: Env;

const MIGRATIONS = readdirSync(new URL("../migrations/", import.meta.url))
  .filter((f) => f.endsWith(".sql"))
  .sort();

/** Splits a migration into statements; trigger bodies (BEGIN ... END;) stay whole. */
function statements(sql: string): string[] {
  const out: string[] = [];
  let current = "";
  let inTrigger = false;
  for (const line of sql.replace(/--.*$/gm, "").split("\n")) {
    current += line + "\n";
    if (/^\s*BEGIN\s*$/i.test(line)) inTrigger = true;
    if (inTrigger ? /^\s*END;\s*$/i.test(line) : /;\s*$/.test(line)) {
      out.push(current.trim().replace(/;$/, ""));
      current = "";
      inTrigger = false;
    }
  }
  return out.filter(Boolean);
}

async function resetDb(db: D1Database) {
  for (const table of ["tickets", "orders", "login_failures", "fiesta_counts", "fiesta_settings", "settings_log", "fiesta_flyers"]) {
    await db.prepare(`DROP TABLE IF EXISTS ${table}`).run();
  }
  for (const file of MIGRATIONS) {
    const sql = readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8");
    for (const statement of statements(sql)) await db.prepare(statement).run();
  }
}

function call(path: string, init: { method?: string; body?: unknown; cookie?: string; ip?: string; origin?: string } = {}) {
  const headers: Record<string, string> = {};
  if (init.origin) headers.origin = init.origin;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (init.cookie) headers.cookie = init.cookie;
  if (init.ip) headers["cf-connecting-ip"] = init.ip;
  return handleApi(
    new Request(BASE + path, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    }),
    env,
  );
}

async function login(name = "Ana"): Promise<string> {
  const res = await call("/api/login", { body: { name, password: PASSWORD } });
  expect(res.status).toBe(200);
  const setCookie = res.headers.get("set-cookie")!;
  expect(setCookie).toMatch(/HttpOnly; Secure; SameSite=Strict/);
  return setCookie.split(";")[0];
}

async function issue(cookie: string, fiesta: string, buyer: string, quantity: number) {
  const res = await call("/api/admin/orders", { cookie, body: { fiesta, buyer, quantity } });
  return { res, data: (await res.json()) as any };
}

beforeAll(async () => {
  proxy = await getPlatformProxy<{ DB: D1Database; FLYERS: R2Bucket }>({ configPath: "wrangler.jsonc", persist: false });
  env = {
    DB: proxy.env.DB,
    FLYERS: proxy.env.FLYERS,
    ASSETS: { fetch: async () => new Response("asset") } as unknown as Fetcher,
    ADMIN_PASSWORD: PASSWORD,
    TOKEN_SECRET: SECRET,
  };
}, 60_000);

afterAll(async () => {
  await proxy?.dispose();
});

beforeEach(async () => {
  await resetDb(env.DB);
  const stored = await env.FLYERS.list();
  if (stored.objects.length) await env.FLYERS.delete(stored.objects.map((o) => o.key));
});

describe("staff login (S3)", () => {
  it("rejects a wrong password and protects admin routes", async () => {
    const bad = await call("/api/login", { body: { name: "Ana", password: "nope" } });
    expect(bad.status).toBe(401);
    expect((await call("/api/admin/fiestas")).status).toBe(401);
    expect((await call("/api/me", { cookie: "vh_session=forged.value" })).status).toBe(401);
  });

  it("requires a staff name", async () => {
    const res = await call("/api/login", { body: { name: " ", password: PASSWORD } });
    expect(res.status).toBe(400);
  });

  it("logs in and remembers who is using the panel", async () => {
    const cookie = await login("Ana María");
    const me = await call("/api/me", { cookie });
    expect(await me.json()).toEqual({ name: "Ana María" });
  });

  it("blocks an IP after 10 failed attempts, even with the right password", async () => {
    for (let i = 0; i < 10; i++) {
      await call("/api/login", { ip: "1.2.3.4", body: { name: "X Y", password: "bad" } });
    }
    const blocked = await call("/api/login", { ip: "1.2.3.4", body: { name: "Ana", password: PASSWORD } });
    expect(blocked.status).toBe(429);
    const otherIp = await call("/api/login", { ip: "5.6.7.8", body: { name: "Ana", password: PASSWORD } });
    expect(otherIp.status).toBe(200);
  });

  it("evaluates at most 10 passwords from a parallel burst", async () => {
    const statuses = await Promise.all(
      Array.from({ length: 40 }, () =>
        call("/api/login", { ip: "9.9.9.9", body: { name: "X Y", password: "bad" } }).then((r) => r.status),
      ),
    );
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(10);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(30);
  });

  it("logs everyone out when the password changes, tickets stay valid", async () => {
    const cookie = await login();
    const { data } = await issue(cookie, "reyes-2027", "Juan Pérez", 1);
    const before = env.ADMIN_PASSWORD;
    env.ADMIN_PASSWORD = "otra-clave-nueva";
    try {
      expect((await call("/api/me", { cookie })).status).toBe(401);
      const fresh = (await call("/api/login", { body: { name: "Ana", password: "otra-clave-nueva" } }))
        .headers.get("set-cookie")!
        .split(";")[0];
      const scan = (await (await call("/api/scan", { cookie: fresh, body: { fiesta: "reyes-2027", token: data.tickets[0].token } })).json()) as any;
      expect(scan.status).toBe("ok");
    } finally {
      env.ADMIN_PASSWORD = before;
    }
  });

  it("refuses to run with a short staff password", async () => {
    const before = env.ADMIN_PASSWORD;
    env.ADMIN_PASSWORD = "corta";
    try {
      expect((await call("/api/precio/reyes-2027")).status).toBe(500);
    } finally {
      env.ADMIN_PASSWORD = before;
    }
  });

  it("rejects non-JSON posts on every write route (CSRF guard)", async () => {
    const cookie = await login();
    const { data } = await issue(cookie, "reyes-2027", "Juan Pérez", 1);
    const id = data.tickets[0].id;
    for (const path of [
      "/api/login",
      "/api/logout",
      `/api/admin/tickets/${id}/void`,
      `/api/admin/tickets/${id}/checkin`,
      "/api/admin/fiestas/reyes-2027/settings",
    ]) {
      const res = await handleApi(
        new Request(BASE + path, { method: "POST", headers: { cookie, "content-type": "text/plain" }, body: "x" }),
        env,
      );
      expect(res.status, path).toBe(415);
    }
    const list = (await (await call("/api/admin/tickets?fiesta=reyes-2027", { cookie })).json()) as any;
    expect(list.tickets[0]).toMatchObject({ usedAt: null, voidedAt: null });
  });
});

describe("issuing tickets (S2, S5)", () => {
  it("creates one signed ticket per person with the issuer and stage price, all paid", async () => {
    const cookie = await login("Ana");
    const { res, data } = await issue(cookie, "reyes-2027", "Juan Pérez", 4);
    expect(res.status).toBe(201);
    expect(data.order).toMatchObject({ buyer: "Juan Pérez", quantity: 4, stage: "Preventa 1", unitPrice: 7000, total: 28000 });
    expect(data.tickets).toHaveLength(4);
    expect(data.tickets.map((t: any) => [t.seq, t.of, t.price])).toEqual([
      [1, 4, 7000],
      [2, 4, 7000],
      [3, 4, 7000],
      [4, 4, 7000],
    ]);
    expect(data.tickets.every((t: any) => t.issuedBy === "Ana" && t.token.startsWith("VH1."))).toBe(true);
    expect(new Set(data.tickets.map((t: any) => t.token)).size).toBe(4);
  });

  it("validates buyer name, quantity and fiesta", async () => {
    const cookie = await login();
    expect((await issue(cookie, "reyes-2027", "Juan", 1)).res.status).toBe(400);
    expect((await issue(cookie, "reyes-2027", "Juan Pérez", 0)).res.status).toBe(400);
    expect((await issue(cookie, "reyes-2027", "Juan Pérez", 21)).res.status).toBe(400);
    expect((await issue(cookie, "no-existe", "Juan Pérez", 1)).res.status).toBe(404);
  });

  it("moves to the next price stage from tickets sold in D1", async () => {
    const cookie = await login();
    // Reyes: Preventa 1 until 150 sold.
    for (let i = 0; i < 7; i++) await issue(cookie, "reyes-2027", "Grupo Grande", 20);
    const { data } = await issue(cookie, "reyes-2027", "Ultimo Preventa", 10);
    expect(data.order.stage).toBe("Preventa 1");
    const after = await issue(cookie, "reyes-2027", "Primero Puerta", 1);
    expect(after.data.order).toMatchObject({ stage: "Puerta", unitPrice: 10000 });
  });

  it("informs but never blocks when capacity is exceeded", async () => {
    const cookie = await login();
    for (let i = 0; i < 20; i++) await issue(cookie, "reyes-2027", "Grupo Grande", 20);
    const { res, data } = await issue(cookie, "reyes-2027", "Uno Mas", 1);
    expect(res.status).toBe(201);
    expect(data.capacity).toEqual({ capacity: 400, issued: 401, overCapacity: true });
    const stats = (await (await call("/api/admin/fiestas", { cookie })).json()) as any;
    const reyes = stats.fiestas.find((f: any) => f.slug === "reyes-2027");
    expect(reyes).toMatchObject({ issued: 401, available: -1, overCapacity: true });
  });

  it("re-downloads the tickets of an order with the same QR", async () => {
    const cookie = await login();
    const { data } = await issue(cookie, "reyes-2027", "Juan Pérez", 2);
    const again = (await (await call(`/api/admin/orders/${data.order.id}`, { cookie })).json()) as any;
    expect(again.tickets.map((t: any) => t.token)).toEqual(data.tickets.map((t: any) => t.token));
  });
});

describe("door scan (S4)", () => {
  it("lets a ticket in once and then reports it as used with time and scanner", async () => {
    const seller = await login("Ana");
    const door = await login("Puerta 1");
    const { data } = await issue(seller, "reyes-2027", "Juan Pérez", 1);
    const token = data.tickets[0].token;

    const first = (await (await call("/api/scan", { cookie: door, body: { fiesta: "reyes-2027", token } })).json()) as any;
    expect(first.status).toBe("ok");
    expect(first.ticket).toMatchObject({ buyer: "Juan Pérez", usedBy: "Puerta 1" });
    expect(first.counts).toEqual({ used: 1, issued: 1 });

    const second = (await (await call("/api/scan", { cookie: door, body: { fiesta: "reyes-2027", token } })).json()) as any;
    expect(second.status).toBe("used");
    expect(second.ticket.usedAt).toBe(first.ticket.usedAt);
  });

  it("lets only one of two simultaneous scans of the same QR in", async () => {
    const cookie = await login();
    const { data } = await issue(cookie, "reyes-2027", "Juan Pérez", 1);
    const body = { fiesta: "reyes-2027", token: data.tickets[0].token };
    const results = await Promise.all([1, 2, 3].map(async () => ((await (await call("/api/scan", { cookie, body })).json()) as any).status));
    expect(results.filter((s) => s === "ok")).toHaveLength(1);
    expect(results.filter((s) => s === "used")).toHaveLength(2);
  });

  it("rejects fake, foreign-fiesta and voided tickets", async () => {
    const cookie = await login();
    const scan = async (fiesta: string, token: string) =>
      ((await (await call("/api/scan", { cookie, body: { fiesta, token } })).json()) as any).status;

    expect(await scan("reyes-2027", "VH1.aaaaaaaaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbbbb")).toBe("invalid");
    expect(await scan("reyes-2027", "https://instagram.com")).toBe("invalid");

    const other = await issue(cookie, "ano-nuevo-2027", "Ana Gómez", 1);
    expect(await scan("reyes-2027", other.data.tickets[0].token)).toBe("wrong_fiesta");

    const voided = await issue(cookie, "reyes-2027", "Pedro Díaz", 1);
    const voidRes = await call(`/api/admin/tickets/${voided.data.tickets[0].id}/void`, { cookie, body: {} });
    expect(voidRes.status).toBe(200);
    expect(await scan("reyes-2027", voided.data.tickets[0].token)).toBe("void");
  });

  it("checks a ticket in manually from the list, only once", async () => {
    const cookie = await login("Puerta 2");
    const { data } = await issue(cookie, "reyes-2027", "Juan Pérez", 1);
    const id = data.tickets[0].id;
    const first = (await (await call(`/api/admin/tickets/${id}/checkin`, { cookie, body: {} })).json()) as any;
    expect(first).toMatchObject({ status: "ok", ticket: { usedBy: "Puerta 2" } });
    const second = (await (await call(`/api/admin/tickets/${id}/checkin`, { cookie, body: {} })).json()) as any;
    expect(second.status).toBe("used");
    const scan = (await (await call("/api/scan", { cookie, body: { fiesta: "reyes-2027", token: data.tickets[0].token } })).json()) as any;
    expect(scan.status).toBe("used");
    expect((await call("/api/admin/tickets/aaaaaaaaaaaaaaaaaaaaaa/checkin", { cookie, body: {} })).status).toBe(404);
  });

  it("requires a staff session to scan", async () => {
    const res = await call("/api/scan", { body: { fiesta: "reyes-2027", token: "VH1.x.y" } });
    expect(res.status).toBe(401);
  });
});

describe("dashboard (S5)", () => {
  it("counts issued, entered, voided and revenue, and lists with search and filters", async () => {
    const cookie = await login("Ana");
    const a = await issue(cookie, "reyes-2027", "Juan Pérez", 4);
    const b = await issue(cookie, "reyes-2027", "María López", 1);
    await call("/api/scan", { cookie, body: { fiesta: "reyes-2027", token: a.data.tickets[0].token } });
    await call(`/api/admin/tickets/${b.data.tickets[0].id}/void`, { cookie, body: {} });

    const used = await call(`/api/admin/tickets/${a.data.tickets[0].id}/void`, { cookie, body: {} });
    expect(used.status).toBe(409);

    const stats = (await (await call("/api/admin/fiestas", { cookie })).json()) as any;
    const reyes = stats.fiestas.find((f: any) => f.slug === "reyes-2027");
    expect(reyes).toMatchObject({ capacity: 400, issued: 4, used: 1, voided: 1, revenue: 28000, available: 396 });

    const list = async (query: string) =>
      ((await (await call(`/api/admin/tickets?fiesta=reyes-2027${query}`, { cookie })).json()) as any).tickets;
    expect(await list("")).toHaveLength(5);
    expect(await list("&q=mar")).toHaveLength(1);
    expect(await list("&q=%25")).toHaveLength(0);
    expect(await list("&status=used")).toMatchObject([{ buyer: "Juan Pérez", usedBy: "Ana" }]);
    expect(await list("&status=pending")).toHaveLength(3);
    expect(await list("&status=void")).toHaveLength(1);
  });
});

describe("D1 free-plan budget (S4, S6)", () => {
  it("keeps counters equal to the tickets table and reads one row per stats query", async () => {
    const cookie = await login();
    const orders = [];
    for (let i = 0; i < 15; i++) orders.push((await issue(cookie, "reyes-2027", "Grupo Grande", 20)).data);
    for (const t of orders[0].tickets.slice(0, 5)) {
      await call("/api/scan", { cookie, body: { fiesta: "reyes-2027", token: t.token } });
    }
    await call("/api/scan", { cookie, body: { fiesta: "reyes-2027", token: orders[0].tickets[0].token } }); // repeat
    for (const t of orders[1].tickets.slice(0, 3)) await call(`/api/admin/tickets/${t.id}/void`, { cookie, body: {} });

    const truth = await env.DB.prepare(
      `SELECT SUM(voided_at IS NULL) AS issued, SUM(used_at IS NOT NULL AND voided_at IS NULL) AS used,
              SUM(voided_at IS NOT NULL) AS voided, SUM(CASE WHEN voided_at IS NULL THEN price ELSE 0 END) AS revenue
       FROM tickets WHERE fiesta = 'reyes-2027'`,
    ).first();
    const counters = await env.DB.prepare("SELECT issued, used, voided, revenue FROM fiesta_counts WHERE fiesta = ?1")
      .bind("reyes-2027")
      .all();
    expect(counters.results[0]).toEqual(truth);
    expect(counters.results[0]).toMatchObject({ issued: 297, used: 5, voided: 3 });
    expect(counters.meta.rows_read).toBeLessThanOrEqual(1);
  });
});

describe("public price (S1)", () => {
  it("returns the live stage and next price, without exposing sales or what is left", async () => {
    const res = await call("/api/precio/reyes-2027");
    // Short cache: a pause or new price reaches open pages within seconds.
    expect(res.headers.get("cache-control")).toBe("public, max-age=10");
    expect(await res.json()).toEqual({
      stage: "Preventa 1",
      price: 7000,
      nextStage: { label: "Puerta", price: 10000 },
      remaining: null,
      lowStock: false,
      paused: false,
      soldOut: false,
      sold: null,
    });
    expect((await call("/api/precio/nada")).status).toBe(404);
  });
});

// ---- Owner settings (odd/tasks/admin-settings.md) ----

const REYES_STAGES = [
  { label: "Preventa 1", price: 7000, maxSold: 150 },
  { label: "Puerta", price: 10000 },
];

function settingsBody(overrides: Record<string, unknown> = {}) {
  return {
    stages: REYES_STAGES,
    salesPaused: false,
    counterVisible: false,
    counterMin: 0,
    remainingVisible: false,
    nextPriceVisible: true,
    ...overrides,
  };
}

async function save(cookie: string, settings: Record<string, unknown>, baseVersion: number | null) {
  const res = await call("/api/admin/fiestas/reyes-2027/settings", { cookie, body: { settings, baseVersion } });
  return { res, data: (await res.json()) as any };
}

async function reyesStats(cookie: string) {
  const stats = (await (await call("/api/admin/fiestas", { cookie })).json()) as any;
  return stats.fiestas.find((f: any) => f.slug === "reyes-2027");
}

const price = async () => (await (await call("/api/precio/reyes-2027")).json()) as any;

describe("editing prices and limits (S1)", () => {
  it("starts from src/data/fiestas.ts with no saved version", async () => {
    const cookie = await login();
    expect(await reyesStats(cookie)).toMatchObject({
      settings: settingsBody(),
      settingsVersion: null,
      settingsUpdatedBy: null,
      publicSold: null,
    });
  });

  it("saves a new price and limit used by the public page and by new sales, with history", async () => {
    const cookie = await login("Dueño");
    const stages = [{ label: "Preventa 1", price: 7500, maxSold: 50 }, REYES_STAGES[1]];
    const { res, data } = await save(cookie, settingsBody({ stages }), null);
    expect(res.status).toBe(200);
    expect(data.changes.map((c: string) => c.replace(/\u00a0/g, " "))).toEqual([
      "Preventa 1: precio $ 7.000 → $ 7.500",
      "Preventa 1: cupo 150 → 50",
    ]);
    expect(data.fiesta).toMatchObject({ price: 7500, remainingInStage: 50, settingsUpdatedBy: "Dueño" });
    expect(typeof data.fiesta.settingsVersion).toBe("number");
    expect(await price()).toMatchObject({ stage: "Preventa 1", price: 7500 });
    const sale = await issue(cookie, "reyes-2027", "Juan Pérez", 1);
    expect(sale.data.order).toMatchObject({ unitPrice: 7500, total: 7500 });

    const history = (await (await call("/api/admin/fiestas/reyes-2027/history", { cookie })).json()) as any;
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0]).toMatchObject({ by: "Dueño", at: data.fiesta.settingsVersion });
    expect(history.entries[0].changes).toEqual(data.changes);
  });

  it("keeps tickets already sold at their price", async () => {
    const cookie = await login();
    await issue(cookie, "reyes-2027", "Juan Pérez", 1);
    await save(cookie, settingsBody({ stages: [{ label: "Preventa 1", price: 9000, maxSold: 150 }, REYES_STAGES[1]] }), null);
    const list = (await (await call("/api/admin/tickets?fiesta=reyes-2027", { cookie })).json()) as any;
    expect(list.tickets[0].price).toBe(7000);
    expect((await reyesStats(cookie)).revenue).toBe(7000);
  });

  it("rejects invalid settings with the reason and saves nothing", async () => {
    const cookie = await login();
    const { res, data } = await save(cookie, settingsBody({ stages: [{ label: "Puerta", price: -1 }] }), null);
    expect(res.status).toBe(400);
    expect(data.error).toBe("El precio de Puerta tiene que ser un número entero entre 0 y 10.000.000");
    const bad = await call("/api/admin/fiestas/reyes-2027/settings", { cookie, body: { settings: settingsBody(), baseVersion: "x" } });
    expect(bad.status).toBe(400);
    expect((await reyesStats(cookie)).settingsVersion).toBeNull();
    expect((await call("/api/admin/fiestas/nada/settings", { cookie, body: { settings: settingsBody(), baseVersion: null } })).status).toBe(404);
  });

  it("requires a staff session to read or change settings", async () => {
    expect((await save("", settingsBody({ salesPaused: true }), null)).res.status).toBe(401);
    for (const path of ["history", "sales", "export"]) {
      expect((await call(`/api/admin/fiestas/reyes-2027/${path}`)).status, path).toBe(401);
    }
    expect((await price()).paused).toBe(false);
  });

  it("refuses a save based on an old version, so two staff cannot overwrite each other", async () => {
    const cookie = await login();
    const first = await save(cookie, settingsBody({ salesPaused: true }), null);
    const stale = await save(cookie, settingsBody({ counterVisible: true }), null);
    expect(stale.res.status).toBe(409);
    expect(stale.data.error).toBe("Otra persona cambió la configuración. Revisá los datos nuevos y guardá de nuevo.");
    const fresh = await save(cookie, settingsBody({ salesPaused: true, counterVisible: true }), first.data.fiesta.settingsVersion);
    expect(fresh.res.status).toBe(200);
    expect(fresh.data.fiesta.settingsVersion).toBeGreaterThan(first.data.fiesta.settingsVersion);
  });

  it("lets only one of two simultaneous saves win, and logs only that one", async () => {
    const cookie = await login();
    const results = await Promise.all([
      save(cookie, settingsBody({ salesPaused: true }), null),
      save(cookie, settingsBody({ counterVisible: true }), null),
    ]);
    expect(results.map((r) => r.res.status).sort()).toEqual([200, 409]);
    const history = (await (await call("/api/admin/fiestas/reyes-2027/history", { cookie })).json()) as any;
    expect(history.entries).toHaveLength(1);
  });

  it("does not log a save that changes nothing", async () => {
    const cookie = await login();
    const { res, data } = await save(cookie, settingsBody(), null);
    expect(res.status).toBe(200);
    expect(data.changes).toEqual([]);
    expect(data.fiesta.settingsVersion).toBeNull();
  });
});

describe("closing a stage (S2)", () => {
  it("moves to the next price and shows the stage as sold out", async () => {
    const cookie = await login();
    await save(cookie, settingsBody({ stages: [{ ...REYES_STAGES[0], closed: true }, REYES_STAGES[1]] }), null);
    const live = await price();
    expect(live).toMatchObject({ stage: "Puerta", price: 10000, nextStage: null });
    expect((await issue(cookie, "reyes-2027", "Juan Pérez", 1)).data.order).toMatchObject({ stage: "Puerta", unitPrice: 10000 });
  });
});

describe("public counter (S3)", () => {
  it("shows the real count only when visible and from the owner's minimum", async () => {
    const cookie = await login();
    await issue(cookie, "reyes-2027", "Juan Pérez", 2);
    expect((await price()).sold).toBeNull();
    const { data } = await save(cookie, settingsBody({ counterVisible: true, counterMin: 3 }), null);
    expect((await price()).sold).toBeNull();
    expect(data.fiesta.publicSold).toBeNull();
    await issue(cookie, "reyes-2027", "Ana Gómez", 1);
    expect((await price()).sold).toBe(3);
    expect((await reyesStats(cookie)).publicSold).toBe(3);
  });

  it("counts voided tickets out", async () => {
    const cookie = await login();
    await save(cookie, settingsBody({ counterVisible: true, counterMin: 0 }), null);
    const { data } = await issue(cookie, "reyes-2027", "Juan Pérez", 2);
    await call(`/api/admin/tickets/${data.tickets[0].id}/void`, { cookie, body: {} });
    expect((await price()).sold).toBe(1);
  });
});

describe("pausing sales (S4)", () => {
  it("tells the public page sales are paused while staff can still issue", async () => {
    const cookie = await login();
    const paused = await save(cookie, settingsBody({ salesPaused: true }), null);
    expect((await price()).paused).toBe(true);
    expect((await issue(cookie, "reyes-2027", "Juan Pérez", 1)).res.status).toBe(201);
    await save(cookie, settingsBody({ salesPaused: false }), paused.data.fiesta.settingsVersion);
    expect((await price()).paused).toBe(false);
  });
});

/** Calendar day in Argentina, as the API reports it. */
const arDay = (ms: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(ms));

describe("sales per day (S5)", () => {
  it("groups valid tickets and revenue by Argentina day", async () => {
    const cookie = await login();
    await issue(cookie, "reyes-2027", "Juan Pérez", 4);
    const { data } = await issue(cookie, "reyes-2027", "Ana Gómez", 1);
    await call(`/api/admin/tickets/${data.tickets[0].id}/void`, { cookie, body: {} });
    // A sale at 01:30 Argentina time (04:30 UTC) belongs to that Argentina day, not the UTC one.
    const lateNight = Date.parse("2026-12-05T04:30:00Z");
    await env.DB.prepare(
      "INSERT INTO orders (id, fiesta, buyer, quantity, stage, unit_price, total, issued_by, created_at) VALUES ('o-late', 'reyes-2027', 'Noche Tarde', 1, 'Preventa 1', 7000, 7000, 'Ana', ?1)",
    )
      .bind(lateNight)
      .run();
    await env.DB.prepare(
      "INSERT INTO tickets (id, order_id, fiesta, buyer, seq, of, price, issued_by, issued_at) VALUES ('t-late', 'o-late', 'reyes-2027', 'Noche Tarde', 1, 1, 7000, 'Ana', ?1)",
    )
      .bind(lateNight)
      .run();
    const sales = (await (await call("/api/admin/fiestas/reyes-2027/sales", { cookie })).json()) as any;
    expect(sales.days).toEqual([
      { day: "2026-12-05", tickets: 1, revenue: 7000 },
      { day: arDay(Date.now()), tickets: 4, revenue: 28000 },
    ]);
  });
});

describe("CSV export (S6)", () => {
  it("downloads every ticket with its state, readable by Excel", async () => {
    const cookie = await login("Ana");
    const { data } = await issue(cookie, "reyes-2027", "Juan Pérez", 2);
    await call("/api/scan", { cookie, body: { fiesta: "reyes-2027", token: data.tickets[0].token } });
    await call(`/api/admin/tickets/${data.tickets[1].id}/void`, { cookie, body: {} });
    await issue(cookie, "ano-nuevo-2027", "Otra Fiesta", 1);
    const res = await call("/api/admin/fiestas/reyes-2027/export", { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="entradas-reyes-2027.csv"');
    // UTF-8 BOM so Excel reads the accents (Response.text() strips it).
    const bytes = new Uint8Array(await res.clone().arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = (await res.text()).trimEnd().split("\r\n");
    expect(lines[0]).toBe("Comprador;Entrada;Precio;Vendió;Fecha de venta;Estado;Hora de ingreso");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(/^Juan Pérez;1\/2;7000;Ana;\d\d\/\d\d\/\d{4}, \d\d:\d\d;Ingresó;\d\d\/\d\d\/\d{4}, \d\d:\d\d$/);
    expect(lines[2]).toMatch(/^Juan Pérez;2\/2;7000;Ana;.+;Anulada;$/);
  });
});

describe("what is left and next price on the home section (S11, S12)", () => {
  it("sends what is left in the stage only when the owner shows it", async () => {
    const cookie = await login();
    await issue(cookie, "reyes-2027", "Juan Pérez", 3);
    expect((await price()).remaining).toBeNull();
    const { data } = await save(cookie, settingsBody({ remainingVisible: true }), null);
    expect((await price()).remaining).toBe(147);
    expect(data.fiesta).toMatchObject({ remainingInStage: 147, settings: { remainingVisible: true } });
  });

  it("does not send the next price when the owner hides it, while staff still see it", async () => {
    const cookie = await login();
    await save(cookie, settingsBody({ nextPriceVisible: false }), null);
    expect((await price()).nextStage).toBeNull();
    expect((await reyesStats(cookie)).nextStage).toEqual({ label: "Puerta", price: 10000 });
  });

  it("keeps both switches after saving other settings", async () => {
    const cookie = await login();
    const first = await save(cookie, settingsBody({ remainingVisible: true, nextPriceVisible: false }), null);
    const second = await save(
      cookie,
      settingsBody({ remainingVisible: true, nextPriceVisible: false, salesPaused: true }),
      first.data.fiesta.settingsVersion,
    );
    expect(second.data.fiesta.settings).toMatchObject({ remainingVisible: true, nextPriceVisible: false, salesPaused: true });
  });
});

// ---- Flyer from the panel (S13) ----

/** Smallest byte strings the server recognizes, padded like a real file. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(200).fill(7)]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(200).fill(9)]);
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const uploadFlyer = (cookie: string, bytes: Uint8Array, slug = "reyes-2027") =>
  call(`/api/admin/fiestas/${slug}/flyer`, { cookie, body: { image: b64(bytes) } });

describe("flyer from the panel (S13)", () => {
  it("serves the flyer from the site files until one is uploaded", async () => {
    const res = await call("/api/flyer/reyes-2027");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(BASE + "/media/flyers/reyes.webp");
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect((await call("/api/flyer/ano-nuevo-2027")).status).toBe(404);
    expect((await call("/api/flyer/nada")).status).toBe(404);
  });

  it("requires a staff session to change it", async () => {
    expect((await uploadFlyer("", JPEG)).status).toBe(401);
    expect((await call("/api/admin/fiestas/reyes-2027/flyer/reset", { body: {} })).status).toBe(401);
  });

  it("stores an uploaded image, serves it, and logs who changed it", async () => {
    const cookie = await login("Dueño");
    const res = await uploadFlyer(cookie, JPEG);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ flyer: { uploaded: true, updatedBy: "Dueño" } });

    const served = await call("/api/flyer/reyes-2027");
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/jpeg");
    expect(served.headers.get("cache-control")).toBe("public, max-age=60");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(JPEG);

    const history = (await (await call("/api/admin/fiestas/reyes-2027/history", { cookie })).json()) as any;
    expect(history.entries[0]).toMatchObject({ by: "Dueño", changes: ["Flyer: nuevo"] });
  });

  it("replaces the previous upload without keeping the old file", async () => {
    const cookie = await login();
    await uploadFlyer(cookie, JPEG);
    await uploadFlyer(cookie, PNG);
    const served = await call("/api/flyer/reyes-2027");
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG);
    expect((await env.FLYERS.list()).objects).toHaveLength(1);
  });

  it("keeps the new flyer when the old file cannot be deleted", async () => {
    const cookie = await login();
    await uploadFlyer(cookie, JPEG);
    const real = env.FLYERS;
    env.FLYERS = new Proxy(real, {
      get: (target, prop) =>
        prop === "delete" ? async () => { throw new Error("R2 down"); } : Reflect.get(target, prop).bind(target),
    });
    try {
      expect((await uploadFlyer(cookie, PNG)).status).toBe(200);
      expect((await call("/api/admin/fiestas/reyes-2027/flyer/reset", { cookie, body: {} })).status).toBe(200);
    } finally {
      env.FLYERS = real;
    }
  });

  it("goes back to the original flyer", async () => {
    const cookie = await login();
    await uploadFlyer(cookie, JPEG);
    const res = await call("/api/admin/fiestas/reyes-2027/flyer/reset", { cookie, body: {} });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ flyer: { uploaded: false } });
    expect((await call("/api/flyer/reyes-2027")).status).toBe(302);
    expect((await env.FLYERS.list()).objects).toHaveLength(0);
    const history = (await (await call("/api/admin/fiestas/reyes-2027/history", { cookie })).json()) as any;
    expect(history.entries[0].changes).toEqual(["Flyer: original"]);
  });

  it.each([
    ["text instead of an image", { image: b64(new TextEncoder().encode("<svg onload=alert(1)>")) }, 400, "La imagen tiene que ser JPG, PNG o WebP"],
    ["no image", {}, 400, "La imagen tiene que ser JPG, PNG o WebP"],
    ["broken base64", { image: "%%%" }, 400, "La imagen tiene que ser JPG, PNG o WebP"],
    ["more than 2 MB", { image: b64(new Uint8Array([0xff, 0xd8, 0xff, ...new Array(2 * 1024 * 1024).fill(1)])) }, 413, "La imagen pesa más de 2 MB"],
  ])("rejects %s and keeps the current flyer", async (_, payload, status, error) => {
    const cookie = await login();
    const res = await call("/api/admin/fiestas/reyes-2027/flyer", { cookie, body: payload });
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error });
    expect((await env.FLYERS.list()).objects).toHaveLength(0);
    expect((await call("/api/flyer/reyes-2027")).status).toBe(302);
  });

  it("shows the flyer state in the panel summary", async () => {
    const cookie = await login("Dueño");
    expect((await reyesStats(cookie)).flyer).toEqual({ uploaded: false, updatedAt: null, updatedBy: null });
    await uploadFlyer(cookie, JPEG);
    expect((await reyesStats(cookie)).flyer).toMatchObject({ uploaded: true, updatedBy: "Dueño" });
  });
});

describe("sold out (S14)", () => {
  it("tells the home section to close the form once capacity is reached", async () => {
    const cookie = await login();
    for (let i = 0; i < 19; i++) await issue(cookie, "reyes-2027", "Juan Pérez", 20);
    await issue(cookie, "reyes-2027", "Juan Pérez", 19);
    expect((await price()).soldOut).toBe(false);
    await issue(cookie, "reyes-2027", "Ana Gómez", 1);
    expect((await price()).soldOut).toBe(true);
  }, 30_000);
});

describe("requests from other sites (S16)", () => {
  it("refuses a write whose Origin is another site, and accepts this site", async () => {
    const cookie = await login();
    const evil = await call("/api/admin/orders", {
      cookie,
      origin: "https://evil.test",
      body: { fiesta: "reyes-2027", buyer: "Juan Pérez", quantity: 1 },
    });
    expect(evil.status).toBe(403);
    expect(await evil.json()).toEqual({ error: "Origen no permitido" });
    expect((await reyesStats(cookie)).issued).toBe(0);
    const own = await call("/api/admin/orders", {
      cookie,
      origin: BASE,
      body: { fiesta: "reyes-2027", buyer: "Juan Pérez", quantity: 1 },
    });
    expect(own.status).toBe(201);
  });
});

describe("retrying a sale on bad signal (S17)", () => {
  const sale = (cookie: string, orderId: string, buyer = "Juan Pérez", quantity = 2) =>
    call("/api/admin/orders", { cookie, body: { fiesta: "reyes-2027", buyer, quantity, orderId } });

  it("returns the same order and tickets instead of issuing them twice", async () => {
    const cookie = await login();
    const first = await sale(cookie, "retry-order-0001");
    expect(first.status).toBe(201);
    const a = (await first.json()) as any;
    expect(a.order.id).toBe("retry-order-0001");

    const again = await sale(cookie, "retry-order-0001");
    expect(again.status).toBe(200);
    const b = (await again.json()) as any;
    expect(b.order).toEqual(a.order);
    expect(b.tickets.map((t: any) => t.id)).toEqual(a.tickets.map((t: any) => t.id));
    expect((await reyesStats(cookie)).issued).toBe(2);
  });

  it("refuses to reuse an order id with other data", async () => {
    const cookie = await login();
    await sale(cookie, "retry-order-0002");
    const other = await sale(cookie, "retry-order-0002", "Ana Gómez", 2);
    expect(other.status).toBe(409);
    expect(await other.json()).toEqual({ error: "Esa venta ya se generó con otros datos. Empezá una nueva venta." });
    expect((await reyesStats(cookie)).issued).toBe(2);
  });

  it("rejects a malformed order id", async () => {
    const cookie = await login();
    const res = await sale(cookie, "x");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Venta inválida. Recargá la página." });
  });
});
