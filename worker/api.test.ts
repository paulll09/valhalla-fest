// Integration tests: the real API handler against a local D1 (SQLite via wrangler's miniflare).
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { handleApi, type Env } from "./index";

const SECRET = "integration-secret-with-32-plus-characters";
const PASSWORD = "clave-de-prueba";
const BASE = "https://valhalla.test";

let proxy: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;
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
  for (const table of ["tickets", "orders", "login_failures", "fiesta_counts"]) {
    await db.prepare(`DROP TABLE IF EXISTS ${table}`).run();
  }
  for (const file of MIGRATIONS) {
    const sql = readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8");
    for (const statement of statements(sql)) await db.prepare(statement).run();
  }
}

function call(path: string, init: { method?: string; body?: unknown; cookie?: string; ip?: string } = {}) {
  const headers: Record<string, string> = {};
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
  proxy = await getPlatformProxy<{ DB: D1Database }>({ configPath: "wrangler.jsonc", persist: false });
  env = {
    DB: proxy.env.DB,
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
    for (const path of ["/api/login", "/api/logout", `/api/admin/tickets/${id}/void`, `/api/admin/tickets/${id}/checkin`]) {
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
  it("creates one signed ticket per person with the issuer, 4x3 and stage price", async () => {
    const cookie = await login("Ana");
    const { res, data } = await issue(cookie, "reyes-2027", "Juan Pérez", 4);
    expect(res.status).toBe(201);
    expect(data.order).toMatchObject({ buyer: "Juan Pérez", quantity: 4, stage: "Preventa 1", unitPrice: 7000, total: 21000 });
    expect(data.tickets).toHaveLength(4);
    expect(data.tickets.map((t: any) => [t.seq, t.of, t.price])).toEqual([
      [1, 4, 7000],
      [2, 4, 7000],
      [3, 4, 7000],
      [4, 4, 0],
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
    const a = await issue(cookie, "reyes-2027", "Juan Pérez", 4); // 3 paid
    const b = await issue(cookie, "reyes-2027", "María López", 1);
    await call("/api/scan", { cookie, body: { fiesta: "reyes-2027", token: a.data.tickets[0].token } });
    await call(`/api/admin/tickets/${b.data.tickets[0].id}/void`, { cookie, body: {} });

    const used = await call(`/api/admin/tickets/${a.data.tickets[0].id}/void`, { cookie, body: {} });
    expect(used.status).toBe(409);

    const stats = (await (await call("/api/admin/fiestas", { cookie })).json()) as any;
    const reyes = stats.fiestas.find((f: any) => f.slug === "reyes-2027");
    expect(reyes).toMatchObject({ capacity: 400, issued: 4, used: 1, voided: 1, revenue: 21000, available: 396 });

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
  it("returns the live stage without exposing sales", async () => {
    const res = await call("/api/precio/reyes-2027");
    expect(await res.json()).toEqual({
      stage: "Preventa 1",
      price: 7000,
      nextStage: { label: "Puerta", price: 10000 },
      remainingInStage: 150,
      lowStock: false,
    });
    expect((await call("/api/precio/nada")).status).toBe(404);
  });
});
