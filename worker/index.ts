// Cloudflare Worker: ticket API under /api/*. Everything else is the static Astro site,
// served straight from assets (see `run_worker_first` in wrangler.jsonc).
import { fiestas } from "../src/data/fiestas";
import { currentStage, isLowStock, nextStage, orderTotal, remainingInStage } from "../src/lib/pricing";
import { randomId, safeEqual } from "../src/lib/tickets/crypto";
import { defaultSettings, describeChanges, parseSettings, publicPrice, publicSold, type FiestaSettings } from "../src/lib/settings";
import { ticketsCsv } from "../src/lib/tickets/export";
import { cleanBuyerName, isValidQuantity } from "../src/lib/tickets/order";
import {
  cleanStaffName,
  createSession,
  readCookie,
  readSession,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  type Session,
} from "../src/lib/tickets/session";
import { readTicketToken, ticketToken } from "../src/lib/tickets/token";
import type { Fiesta, PriceStage } from "../src/lib/types";
import { createRepo, type Repo, type StoredFlyer, type TicketRow } from "./repo";
import { decodeBase64, FLYER_SIZE_ERROR, FLYER_TYPE_ERROR, imageType, MAX_FLYER_BYTES } from "../src/lib/flyer";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Flyers uploaded from /admin. */
  FLYERS: R2Bucket;
  /** Shared staff password (wrangler secret). */
  ADMIN_PASSWORD: string;
  /** 32+ random characters that sign QR codes and sessions (wrangler secret). */
  TOKEN_SECRET: string;
}

const MAX_FAILURES = 10;
/** Shared by several people and guessable online: refuse short passwords. */
const MIN_PASSWORD_LENGTH = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

/** "application/json" as the media type itself, not just somewhere in the header. */
function isJson(request: Request): boolean {
  const type = request.headers.get("content-type") ?? "";
  return type.split(";")[0].trim().toLowerCase() === "application/json";
}

async function body(request: Request): Promise<Record<string, unknown>> {
  // Requiring JSON forces a CORS preflight for cross-site requests (CSRF defence,
  // on top of the SameSite=Strict cookie).
  if (!isJson(request)) throw new HttpError(415, "Se esperaba JSON");
  try {
    const data = await request.json();
    if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new HttpError(400, "JSON inválido");
}

function findFiesta(slug: unknown): Fiesta {
  const fiesta = fiestas.find((f) => f.slug === slug);
  if (!fiesta) throw new HttpError(404, "Fiesta no encontrada");
  return fiesta;
}

function sessionCookie(value: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}`;
}

/**
 * Sessions are signed with a key that includes the password: changing ADMIN_PASSWORD logs
 * everyone out, without touching TOKEN_SECRET (which would invalidate every ticket sent).
 */
function sessionKey(env: Env): string {
  return `${env.TOKEN_SECRET}|session|${env.ADMIN_PASSWORD}`;
}

async function requireSession(request: Request, env: Env): Promise<Session> {
  const session = await readSession(readCookie(request.headers.get("cookie"), SESSION_COOKIE), sessionKey(env));
  if (!session) throw new HttpError(401, "Iniciá sesión");
  return session;
}

function publicTicket(row: TicketRow) {
  return {
    id: row.id,
    orderId: row.order_id,
    fiesta: row.fiesta,
    buyer: row.buyer,
    seq: row.seq,
    of: row.of,
    price: row.price,
    issuedBy: row.issued_by,
    issuedAt: row.issued_at,
    usedAt: row.used_at,
    usedBy: row.used_by,
    voidedAt: row.voided_at,
    voidedBy: row.voided_by,
  };
}

async function withTokens(rows: TicketRow[], secret: string) {
  return Promise.all(rows.map(async (row) => ({ ...publicTicket(row), token: await ticketToken(row.id, secret) })));
}

interface CurrentSettings {
  settings: FiestaSettings;
  /** null while the fiesta still uses the defaults in src/data/fiestas.ts. */
  version: number | null;
  updatedBy: string | null;
}

/** Settings edited from the panel, or the defaults in src/data/fiestas.ts. */
async function loadSettings(fiesta: Fiesta, repo: Repo): Promise<CurrentSettings> {
  const stored = await repo.settings(fiesta.slug);
  if (!stored) return { settings: defaultSettings(fiesta.stages), version: null, updatedBy: null };
  return { settings: stored.settings, version: stored.updatedAt, updatedBy: stored.updatedBy };
}

function pricing(stages: PriceStage[], sold: number, now: Date) {
  const stage = currentStage(stages, sold, now);
  const next = nextStage(stages, sold, now);
  return {
    stage: stage.label,
    price: stage.price,
    nextStage: next ? { label: next.label, price: next.price } : null,
    remainingInStage: remainingInStage(stages, sold, now) ?? null,
  };
}

/** The change is already saved: a leftover file only costs storage, so never fail the request for it. */
async function deleteOldFlyer(env: Env, key: string): Promise<void> {
  try {
    await env.FLYERS.delete(key);
  } catch (error) {
    console.error(`Flyer: could not delete old object ${key}`, error);
  }
}

function flyerState(flyer: StoredFlyer | null) {
  return { uploaded: flyer !== null, updatedAt: flyer?.updatedAt ?? null, updatedBy: flyer?.updatedBy ?? null };
}

async function fiestaSummary(fiesta: Fiesta, repo: Repo, now: Date) {
  const [counts, current, flyer] = await Promise.all([
    repo.counts(fiesta.slug),
    loadSettings(fiesta, repo),
    repo.flyer(fiesta.slug),
  ]);
  return {
    slug: fiesta.slug,
    name: fiesta.name,
    startsAt: fiesta.startsAt,
    capacity: fiesta.capacity,
    ...counts,
    available: fiesta.capacity - counts.issued,
    overCapacity: counts.issued > fiesta.capacity,
    ...pricing(current.settings.stages, counts.issued, now),
    settings: current.settings,
    settingsVersion: current.version,
    settingsUpdatedBy: current.updatedBy,
    /** What the purchase page shows as "vendidas" (null = hidden). */
    publicSold: publicSold(current.settings, counts.issued),
    flyer: flyerState(flyer),
  };
}

/** Sale id chosen by the panel (also the format of server-made ids). */
const ORDER_ID = /^[A-Za-z0-9_-]{16,32}$/;

type Handler = (ctx: { request: Request; env: Env; repo: Repo; url: URL; params: string[] }) => Promise<Response>;

const routes: Array<[method: string, pattern: RegExp, handler: Handler]> = [
  // Public: live price for the purchase form (stage depends on tickets already sold).
  [
    "GET",
    /^\/api\/precio\/([a-z0-9-]+)$/,
    async ({ repo, params }) => {
      const fiesta = findFiesta(params[0]);
      const [sold, { settings }] = await Promise.all([repo.soldCount(fiesta.slug), loadSettings(fiesta, repo)]);
      const now = new Date();
      return json(
        {
          ...publicPrice(settings, sold, now),
          lowStock: isLowStock(fiesta.capacity, sold, fiesta.lowStockThreshold),
          paused: settings.salesPaused,
          // Capacity reached: the home section stops taking orders (staff can still issue).
          soldOut: sold >= fiesta.capacity,
          sold: publicSold(settings, sold),
        },
        200,
        // Short: a pause or a new price reaches pages already open within seconds.
        { "cache-control": "public, max-age=10" },
      );
    },
  ],

  [
    "POST",
    /^\/api\/login$/,
    async ({ request, env, repo }) => {
      const ip = request.headers.get("cf-connecting-ip") ?? "local";
      const now = Date.now();
      const data = await body(request);
      const name = cleanStaffName(data.name);
      if (!name) throw new HttpError(400, "Escribí tu nombre (2 a 40 letras)");
      // Count first, then compare: parallel bursts cannot skip the limit.
      if ((await repo.registerAttempt(ip, now, now - FAILURE_WINDOW_MS)) > MAX_FAILURES) {
        throw new HttpError(429, "Demasiados intentos. Probá de nuevo en 15 minutos.");
      }
      if (typeof data.password !== "string" || !(await safeEqual(data.password, env.ADMIN_PASSWORD))) {
        throw new HttpError(401, "Contraseña incorrecta");
      }
      await repo.clearFailures(ip);
      const value = await createSession(name, sessionKey(env), now);
      return json({ name }, 200, { "set-cookie": sessionCookie(value, SESSION_TTL_MS / 1000) });
    },
  ],

  ["POST", /^\/api\/logout$/, async () => json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) })],

  [
    "GET",
    /^\/api\/me$/,
    async ({ request, env }) => {
      const session = await requireSession(request, env);
      return json({ name: session.name });
    },
  ],

  [
    "GET",
    /^\/api\/admin\/fiestas$/,
    async ({ request, env, repo }) => {
      await requireSession(request, env);
      const now = new Date();
      const list = await Promise.all(fiestas.map((f) => fiestaSummary(f, repo, now)));
      return json({ fiestas: list.sort((a, b) => a.startsAt.localeCompare(b.startsAt)) });
    },
  ],

  [
    "POST",
    /^\/api\/admin\/fiestas\/([a-z0-9-]+)\/settings$/,
    async ({ request, env, repo, params }) => {
      const session = await requireSession(request, env);
      const fiesta = findFiesta(params[0]);
      const data = await body(request);
      const parsed = parseSettings(data.settings);
      if (!parsed.ok) throw new HttpError(400, parsed.error);
      const base = data.baseVersion;
      if (base !== null && !(typeof base === "number" && Number.isInteger(base))) {
        throw new HttpError(400, "Configuración inválida");
      }
      const conflict = new HttpError(409, "Otra persona cambió la configuración. Revisá los datos nuevos y guardá de nuevo.");
      const current = await loadSettings(fiesta, repo);
      if (current.version !== base) throw conflict;
      const changes = describeChanges(current.settings, parsed.settings);
      if (changes.length > 0) {
        // Versions must grow even when two saves land in the same millisecond.
        const version = Math.max(Date.now(), (base ?? 0) + 1);
        if (!(await repo.saveSettings(fiesta.slug, parsed.settings, session.name, version, base, changes))) throw conflict;
      }
      return json({ fiesta: await fiestaSummary(fiesta, repo, new Date()), changes });
    },
  ],

  [
    "GET",
    /^\/api\/admin\/fiestas\/([a-z0-9-]+)\/history$/,
    async ({ request, env, repo, params }) => {
      await requireSession(request, env);
      const fiesta = findFiesta(params[0]);
      return json({ entries: await repo.history(fiesta.slug, 30) });
    },
  ],

  // Public: the flyer shown on the home section (uploaded one, or the one in the site files).
  [
    "GET",
    /^\/api\/flyer\/([a-z0-9-]+)$/,
    async ({ env, repo, url, params }) => {
      const fiesta = findFiesta(params[0]);
      const cache = { "cache-control": "public, max-age=60" };
      const stored = await repo.flyer(fiesta.slug);
      const object = stored ? await env.FLYERS.get(stored.key) : null;
      if (stored && object) {
        return new Response(object.body, {
          headers: { "content-type": stored.contentType, "x-content-type-options": "nosniff", ...cache },
        });
      }
      const fallback = fiesta.flyer ?? fiesta.poster;
      if (!fallback) throw new HttpError(404, "Sin flyer");
      return new Response(null, { status: 302, headers: { location: new URL(fallback, url).toString(), ...cache } });
    },
  ],

  [
    "POST",
    /^\/api\/admin\/fiestas\/([a-z0-9-]+)\/flyer$/,
    async ({ request, env, repo, params }) => {
      const session = await requireSession(request, env);
      const fiesta = findFiesta(params[0]);
      const bytes = decodeBase64((await body(request)).image);
      if (!bytes) throw new HttpError(400, FLYER_TYPE_ERROR);
      if (bytes.length > MAX_FLYER_BYTES) throw new HttpError(413, FLYER_SIZE_ERROR);
      const contentType = imageType(bytes);
      if (!contentType) throw new HttpError(400, FLYER_TYPE_ERROR);

      const previous = await repo.flyer(fiesta.slug);
      const now = Date.now();
      const key = `flyers/${fiesta.slug}/${now}-${crypto.randomUUID()}`;
      await env.FLYERS.put(key, bytes, { httpMetadata: { contentType } });
      const flyer = { key, contentType, updatedAt: now, updatedBy: session.name };
      try {
        await repo.setFlyer(fiesta.slug, flyer);
      } catch (error) {
        await env.FLYERS.delete(key);
        throw error;
      }
      if (previous) await deleteOldFlyer(env, previous.key);
      return json({ flyer: flyerState(flyer) });
    },
  ],

  [
    "POST",
    /^\/api\/admin\/fiestas\/([a-z0-9-]+)\/flyer\/reset$/,
    async ({ request, env, repo, params }) => {
      const session = await requireSession(request, env);
      const fiesta = findFiesta(params[0]);
      const previous = await repo.flyer(fiesta.slug);
      await repo.clearFlyer(fiesta.slug, session.name, Date.now());
      if (previous) await deleteOldFlyer(env, previous.key);
      return json({ flyer: flyerState(null) });
    },
  ],

  // Reads every ticket of the fiesta: the panel loads it on demand, not on its 20 s refresh.
  [
    "GET",
    /^\/api\/admin\/fiestas\/([a-z0-9-]+)\/sales$/,
    async ({ request, env, repo, params }) => {
      await requireSession(request, env);
      const fiesta = findFiesta(params[0]);
      return json({ days: await repo.salesByDay(fiesta.slug) });
    },
  ],

  [
    "GET",
    /^\/api\/admin\/fiestas\/([a-z0-9-]+)\/export$/,
    async ({ request, env, repo, params }) => {
      await requireSession(request, env);
      const fiesta = findFiesta(params[0]);
      const rows = await repo.allTickets(fiesta.slug);
      const csv = ticketsCsv(
        rows.map((r) => ({
          buyer: r.buyer,
          seq: r.seq,
          of: r.of,
          price: r.price,
          issuedBy: r.issued_by,
          issuedAt: r.issued_at,
          usedAt: r.used_at,
          voidedAt: r.voided_at,
        })),
      );
      return new Response(csv, {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="entradas-${fiesta.slug}.csv"`,
          "cache-control": "no-store",
        },
      });
    },
  ],

  [
    "GET",
    /^\/api\/admin\/tickets$/,
    async ({ request, env, repo, url }) => {
      await requireSession(request, env);
      const fiesta = findFiesta(url.searchParams.get("fiesta"));
      const search = (url.searchParams.get("q") ?? "").trim().slice(0, 60);
      const status = url.searchParams.get("status") ?? "all";
      const rows = await repo.list(fiesta.slug, search, status, 300);
      return json({ tickets: rows.map(publicTicket) });
    },
  ],

  [
    "POST",
    /^\/api\/admin\/orders$/,
    async ({ request, env, repo }) => {
      const session = await requireSession(request, env);
      const data = await body(request);
      const fiesta = findFiesta(data.fiesta);
      const buyer = cleanBuyerName(data.buyer);
      if (!buyer) throw new HttpError(400, "Escribí nombre y apellido");
      if (!isValidQuantity(data.quantity)) throw new HttpError(400, "La cantidad tiene que ser de 1 a 20");
      // The panel sends one id per sale and reuses it when retrying after a lost response:
      // the retry gets the tickets already issued instead of a second set.
      const orderId = data.orderId === undefined ? randomId() : data.orderId;
      if (typeof orderId !== "string" || !ORDER_ID.test(orderId)) throw new HttpError(400, "Venta inválida. Recargá la página.");
      const replay = async () => {
        const existing = await repo.findOrder(orderId);
        if (!existing) return null;
        if (existing.fiesta !== fiesta.slug || existing.buyer !== buyer || existing.quantity !== data.quantity) {
          throw new HttpError(409, "Esa venta ya se generó con otros datos. Empezá una nueva venta.");
        }
        const counts = await repo.counts(fiesta.slug);
        return json({
          order: {
            id: existing.id,
            buyer: existing.buyer,
            quantity: existing.quantity,
            stage: existing.stage,
            unitPrice: existing.unit_price,
            total: existing.total,
          },
          tickets: await withTokens(await repo.orderTickets(existing.id), env.TOKEN_SECRET),
          capacity: { capacity: fiesta.capacity, issued: counts.issued, overCapacity: counts.issued > fiesta.capacity },
        });
      };
      const replayed = await replay();
      if (replayed) return replayed;
      const now = Date.now();
      // Pause only stops public requests: staff still issue transfers already confirmed.
      const [sold, { settings }] = await Promise.all([repo.soldCount(fiesta.slug), loadSettings(fiesta, repo)]);
      const stage = currentStage(settings.stages, sold, new Date(now));
      const order = {
        id: orderId,
        fiesta: fiesta.slug,
        buyer,
        quantity: data.quantity,
        stage: stage.label,
        unitPrice: stage.price,
        total: orderTotal(data.quantity, stage.price),
        issuedBy: session.name,
        createdAt: now,
        ticketIds: Array.from({ length: data.quantity }, () => randomId()),
      };
      try {
        await repo.createOrder(order);
      } catch (error) {
        // Two copies of the same retry arrived together: the other one won.
        const won = await replay();
        if (won) return won;
        throw error;
      }
      const issued = sold + order.quantity;
      return json(
        {
          order: { id: order.id, buyer, quantity: order.quantity, stage: order.stage, unitPrice: order.unitPrice, total: order.total },
          tickets: await withTokens(await repo.orderTickets(order.id), env.TOKEN_SECRET),
          // Capacity informs, never blocks.
          capacity: { capacity: fiesta.capacity, issued, overCapacity: issued > fiesta.capacity },
        },
        201,
      );
    },
  ],

  [
    "GET",
    /^\/api\/admin\/orders\/([A-Za-z0-9_-]{16,32})$/,
    async ({ request, env, repo, params }) => {
      await requireSession(request, env);
      const rows = await repo.orderTickets(params[0]);
      if (rows.length === 0) throw new HttpError(404, "Compra no encontrada");
      return json({ tickets: await withTokens(rows, env.TOKEN_SECRET) });
    },
  ],

  [
    "POST",
    /^\/api\/admin\/tickets\/([A-Za-z0-9_-]{16,32})\/void$/,
    async ({ request, env, repo, params }) => {
      const session = await requireSession(request, env);
      const row = await repo.voidTicket(params[0], session.name, Date.now());
      if (!row) {
        const existing = await repo.getTicket(params[0]);
        if (!existing) throw new HttpError(404, "Entrada no encontrada");
        throw new HttpError(409, existing.used_at ? "La entrada ya ingresó" : "La entrada ya estaba anulada");
      }
      return json({ ticket: publicTicket(row) });
    },
  ],

  // Manual check-in from the list: for a broken screen or an unreadable QR (staff checks the ID).
  [
    "POST",
    /^\/api\/admin\/tickets\/([A-Za-z0-9_-]{16,32})\/checkin$/,
    async ({ request, env, repo, params }) => {
      const session = await requireSession(request, env);
      const ticket = await repo.getTicket(params[0]);
      if (!ticket) throw new HttpError(404, "Entrada no encontrada");
      const result = await repo.scan(ticket.id, ticket.fiesta, session.name, Date.now());
      return json({ status: result.status, ticket: "ticket" in result ? publicTicket(result.ticket) : null });
    },
  ],

  [
    "POST",
    /^\/api\/scan$/,
    async ({ request, env, repo }) => {
      const session = await requireSession(request, env);
      const data = await body(request);
      const fiesta = findFiesta(data.fiesta);
      const id = typeof data.token === "string" ? await readTicketToken(data.token, env.TOKEN_SECRET) : null;
      if (!id) return json({ status: "invalid" });
      const result = await repo.scan(id, fiesta.slug, session.name, Date.now());
      const counts = await repo.counts(fiesta.slug);
      return json({
        status: result.status,
        ticket: "ticket" in result ? publicTicket(result.ticket) : null,
        fiestaName: "ticket" in result ? fiestas.find((f) => f.slug === result.ticket.fiesta)?.name ?? null : null,
        counts: { used: counts.used, issued: counts.issued },
      });
    },
  ],
];

export async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  try {
    if (!env.TOKEN_SECRET || env.TOKEN_SECRET.length < 32 || (env.ADMIN_PASSWORD ?? "").length < MIN_PASSWORD_LENGTH) {
      console.error(`Config: TOKEN_SECRET needs 32+ chars, ADMIN_PASSWORD ${MIN_PASSWORD_LENGTH}+ chars`);
      throw new HttpError(500, "El sistema no está configurado.");
    }
    if (request.method === "POST") {
      // Browsers send Origin on every cross-site POST: refuse other sites outright (CSRF defence).
      const origin = request.headers.get("origin");
      if (origin && origin !== url.origin) throw new HttpError(403, "Origen no permitido");
      // Every write must be exactly JSON: forces a CORS preflight for cross-site requests.
      if (!isJson(request)) throw new HttpError(415, "Se esperaba JSON");
    }
    const repo = createRepo(env.DB);
    let methodMismatch = false;
    for (const [method, pattern, handler] of routes) {
      const match = pattern.exec(url.pathname);
      if (!match) continue;
      if (method !== request.method) {
        methodMismatch = true;
        continue;
      }
      return await handler({ request, env, repo, url, params: match.slice(1) });
    }
    throw new HttpError(methodMismatch ? 405 : 404, methodMismatch ? "Método no permitido" : "No encontrado");
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "Error del servidor. Probá de nuevo." }, 500);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return handleApi(request, env);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
