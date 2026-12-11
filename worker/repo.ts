// D1 adapter: every SQL statement of the ticket system lives here.
import type { FiestaSettings } from "../src/lib/settings";

export interface TicketRow {
  id: string;
  order_id: string;
  fiesta: string;
  buyer: string;
  seq: number;
  of: number;
  price: number;
  issued_by: string;
  issued_at: number;
  used_at: number | null;
  used_by: string | null;
  voided_at: number | null;
  voided_by: string | null;
}

export interface NewOrder {
  id: string;
  fiesta: string;
  buyer: string;
  quantity: number;
  stage: string;
  unitPrice: number;
  total: number;
  issuedBy: string;
  createdAt: number;
  ticketIds: string[];
}

export interface FiestaCounts {
  issued: number;
  used: number;
  voided: number;
  revenue: number;
}

export interface StoredSettings {
  settings: FiestaSettings;
  /** Version for optimistic concurrency. */
  updatedAt: number;
  updatedBy: string;
}

export interface HistoryEntry {
  by: string;
  at: number;
  changes: string[];
}

export interface DaySales {
  /** YYYY-MM-DD in Argentina time. */
  day: string;
  tickets: number;
  revenue: number;
}

interface SettingsRow {
  stages: string;
  sales_paused: number;
  counter_visible: number;
  counter_min: number;
  remaining_visible: number;
  next_price_visible: number;
  updated_at: number;
  updated_by: string;
}

/** Argentina is UTC-3 all year (no DST): shift before taking the calendar day. */
const AR_OFFSET_SECONDS = 3 * 60 * 60;

export type ScanResult =
  | { status: "ok"; ticket: TicketRow }
  | { status: "used"; ticket: TicketRow }
  | { status: "void"; ticket: TicketRow }
  | { status: "wrong_fiesta"; ticket: TicketRow }
  | { status: "unknown" };

export function createRepo(db: D1Database) {
  return {
    /** Valid (not voided) tickets: they count as sold for stage pricing and capacity. */
    async soldCount(fiesta: string): Promise<number> {
      return (await this.counts(fiesta)).issued;
    },

    /** One-row read: counters are maintained by triggers (migrations/0002). */
    async counts(fiesta: string): Promise<FiestaCounts> {
      const row = await db
        .prepare("SELECT issued, used, voided, revenue FROM fiesta_counts WHERE fiesta = ?1")
        .bind(fiesta)
        .first<FiestaCounts>();
      return row ?? { issued: 0, used: 0, voided: 0, revenue: 0 };
    },

    /** Order and its tickets in one transaction (D1 batches are atomic). */
    async createOrder(order: NewOrder): Promise<void> {
      const insertTicket = db.prepare(
        `INSERT INTO tickets (id, order_id, fiesta, buyer, seq, of, price, issued_by, issued_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
      );
      await db.batch([
        db
          .prepare(
            `INSERT INTO orders (id, fiesta, buyer, quantity, stage, unit_price, total, issued_by, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
          )
          .bind(
            order.id,
            order.fiesta,
            order.buyer,
            order.quantity,
            order.stage,
            order.unitPrice,
            order.total,
            order.issuedBy,
            order.createdAt,
          ),
        ...order.ticketIds.map((id, index) => {
          const seq = index + 1;
          return insertTicket.bind(
            id,
            order.id,
            order.fiesta,
            order.buyer,
            seq,
            order.quantity,
            order.unitPrice,
            order.issuedBy,
            order.createdAt,
          );
        }),
      ]);
    },

    /** An order already issued, to answer a retried sale with the same tickets. */
    async findOrder(id: string): Promise<OrderRow | null> {
      return db
        .prepare("SELECT id, fiesta, buyer, quantity, stage, unit_price, total FROM orders WHERE id = ?1")
        .bind(id)
        .first<OrderRow>();
    },

    async orderTickets(orderId: string): Promise<TicketRow[]> {
      const { results } = await db
        .prepare("SELECT * FROM tickets WHERE order_id = ?1 ORDER BY seq")
        .bind(orderId)
        .all<TicketRow>();
      return results;
    },

    async list(fiesta: string, search: string, status: string, limit: number): Promise<TicketRow[]> {
      const where = ["fiesta = ?1"];
      if (status === "used") where.push("used_at IS NOT NULL AND voided_at IS NULL");
      if (status === "pending") where.push("used_at IS NULL AND voided_at IS NULL");
      if (status === "void") where.push("voided_at IS NOT NULL");
      if (search) where.push("(buyer LIKE ?2 ESCAPE '\\' OR issued_by LIKE ?2 ESCAPE '\\')");
      const pattern = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const order = status === "used" ? "used_at DESC" : "issued_at DESC, seq";
      const { results } = await db
        .prepare(`SELECT * FROM tickets WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ?3`)
        .bind(fiesta, pattern, limit)
        .all<TicketRow>();
      return results;
    },

    async voidTicket(id: string, by: string, now: number): Promise<TicketRow | null> {
      return db
        .prepare(
          `UPDATE tickets SET voided_at = ?2, voided_by = ?3
           WHERE id = ?1 AND voided_at IS NULL AND used_at IS NULL RETURNING *`,
        )
        .bind(id, now, by)
        .first<TicketRow>();
    },

    async getTicket(id: string): Promise<TicketRow | null> {
      return db.prepare("SELECT * FROM tickets WHERE id = ?1").bind(id).first<TicketRow>();
    },

    /**
     * Marks the ticket as used in a single conditional UPDATE, so two phones scanning
     * the same QR at the same moment cannot both let it in.
     */
    async scan(id: string, fiesta: string, by: string, now: number): Promise<ScanResult> {
      const updated = await db
        .prepare(
          `UPDATE tickets SET used_at = ?3, used_by = ?4
           WHERE id = ?1 AND fiesta = ?2 AND used_at IS NULL AND voided_at IS NULL RETURNING *`,
        )
        .bind(id, fiesta, now, by)
        .first<TicketRow>();
      if (updated) return { status: "ok", ticket: updated };
      const ticket = await this.getTicket(id);
      if (!ticket) return { status: "unknown" };
      if (ticket.voided_at !== null) return { status: "void", ticket };
      if (ticket.fiesta !== fiesta) return { status: "wrong_fiesta", ticket };
      return { status: "used", ticket };
    },

    /**
     * Records the attempt BEFORE checking the password and returns how many attempts this IP
     * made in the window, this one included. Insert and count run in one transaction, so a
     * burst of parallel requests cannot all see a count under the limit.
     */
    async registerAttempt(ip: string, now: number, since: number): Promise<number> {
      const [, , counted] = await db.batch<{ n: number }>([
        db.prepare("DELETE FROM login_failures WHERE at < ?1").bind(now - 24 * 60 * 60 * 1000),
        db.prepare("INSERT INTO login_failures (ip, at) VALUES (?1, ?2)").bind(ip, now),
        db.prepare("SELECT COUNT(*) AS n FROM login_failures WHERE ip = ?1 AND at > ?2").bind(ip, since),
      ]);
      return counted.results[0]?.n ?? 0;
    },

    /** A successful login forgives the IP's earlier attempts. */
    async clearFailures(ip: string): Promise<void> {
      await db.prepare("DELETE FROM login_failures WHERE ip = ?1").bind(ip).run();
    },

    /** Saved settings, or null when the fiesta still uses src/data/fiestas.ts. */
    async settings(fiesta: string): Promise<StoredSettings | null> {
      const row = await db.prepare("SELECT * FROM fiesta_settings WHERE fiesta = ?1").bind(fiesta).first<SettingsRow>();
      if (!row) return null;
      return {
        settings: {
          stages: JSON.parse(row.stages),
          salesPaused: row.sales_paused === 1,
          counterVisible: row.counter_visible === 1,
          counterMin: row.counter_min,
          remainingVisible: row.remaining_visible === 1,
          nextPriceVisible: row.next_price_visible === 1,
        },
        updatedAt: row.updated_at,
        updatedBy: row.updated_by,
      };
    },

    /**
     * Saves only if nobody saved since `baseVersion` (null = never saved), and logs the
     * change in the same transaction. Returns false when someone else saved first.
     */
    async saveSettings(
      fiesta: string,
      settings: FiestaSettings,
      by: string,
      version: number,
      baseVersion: number | null,
      changes: string[],
    ): Promise<boolean> {
      const values = [
        JSON.stringify(settings.stages),
        settings.salesPaused ? 1 : 0,
        settings.counterVisible ? 1 : 0,
        settings.counterMin,
        settings.remainingVisible ? 1 : 0,
        settings.nextPriceVisible ? 1 : 0,
        version,
        by,
      ];
      const write =
        baseVersion === null
          ? db
              .prepare(
                `INSERT INTO fiesta_settings
                   (fiesta, stages, sales_paused, counter_visible, counter_min, remaining_visible, next_price_visible, updated_at, updated_by)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) ON CONFLICT (fiesta) DO NOTHING`,
              )
              .bind(fiesta, ...values)
          : db
              .prepare(
                `UPDATE fiesta_settings
                 SET stages = ?2, sales_paused = ?3, counter_visible = ?4, counter_min = ?5,
                     remaining_visible = ?6, next_price_visible = ?7, updated_at = ?8, updated_by = ?9
                 WHERE fiesta = ?1 AND updated_at = ?10`,
              )
              .bind(fiesta, ...values, baseVersion);
      const [result] = await db.batch([
        write,
        // changes() = rows touched by the previous statement: no log line for a lost race.
        db
          .prepare("INSERT INTO settings_log (fiesta, changed_by, changed_at, changes) SELECT ?1, ?2, ?3, ?4 WHERE changes() = 1")
          .bind(fiesta, by, version, JSON.stringify(changes)),
      ]);
      return result.meta.changes === 1;
    },

    async history(fiesta: string, limit: number): Promise<HistoryEntry[]> {
      const { results } = await db
        .prepare("SELECT changed_by, changed_at, changes FROM settings_log WHERE fiesta = ?1 ORDER BY id DESC LIMIT ?2")
        .bind(fiesta, limit)
        .all<{ changed_by: string; changed_at: number; changes: string }>();
      return results.map((r) => ({ by: r.changed_by, at: r.changed_at, changes: JSON.parse(r.changes) }));
    },

    /** Flyer uploaded from the panel, if any. */
    async flyer(fiesta: string): Promise<StoredFlyer | null> {
      const row = await db
        .prepare("SELECT object_key, content_type, updated_at, updated_by FROM fiesta_flyers WHERE fiesta = ?1")
        .bind(fiesta)
        .first<{ object_key: string; content_type: string; updated_at: number; updated_by: string }>();
      return row
        ? { key: row.object_key, contentType: row.content_type, updatedAt: row.updated_at, updatedBy: row.updated_by }
        : null;
    },

    /** Points the fiesta at a new uploaded flyer and logs it, in one transaction. */
    async setFlyer(fiesta: string, flyer: StoredFlyer): Promise<void> {
      await db.batch([
        db
          .prepare(
            `INSERT INTO fiesta_flyers (fiesta, object_key, content_type, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (fiesta) DO UPDATE SET object_key = ?2, content_type = ?3, updated_at = ?4, updated_by = ?5`,
          )
          .bind(fiesta, flyer.key, flyer.contentType, flyer.updatedAt, flyer.updatedBy),
        db
          .prepare("INSERT INTO settings_log (fiesta, changed_by, changed_at, changes) VALUES (?1, ?2, ?3, ?4)")
          .bind(fiesta, flyer.updatedBy, flyer.updatedAt, JSON.stringify(["Flyer: nuevo"])),
      ]);
    },

    /** Back to the flyer from the site files; logged only if there was an uploaded one. */
    async clearFlyer(fiesta: string, by: string, at: number): Promise<void> {
      await db.batch([
        db.prepare("DELETE FROM fiesta_flyers WHERE fiesta = ?1").bind(fiesta),
        db
          .prepare("INSERT INTO settings_log (fiesta, changed_by, changed_at, changes) SELECT ?1, ?2, ?3, ?4 WHERE changes() = 1")
          .bind(fiesta, by, at, JSON.stringify(["Flyer: original"])),
      ]);
    },

    /** Valid tickets and revenue per day of sale. Reads every ticket of the fiesta: load on demand only. */
    async salesByDay(fiesta: string): Promise<DaySales[]> {
      const { results } = await db
        .prepare(
          `SELECT date(issued_at / 1000 - ?2, 'unixepoch') AS day, COUNT(*) AS tickets, SUM(price) AS revenue
           FROM tickets WHERE fiesta = ?1 AND voided_at IS NULL GROUP BY day ORDER BY day`,
        )
        .bind(fiesta, AR_OFFSET_SECONDS)
        .all<DaySales>();
      return results;
    },

    /** Every ticket of the fiesta, oldest first, for the CSV export. */
    async allTickets(fiesta: string): Promise<TicketRow[]> {
      const { results } = await db
        .prepare("SELECT * FROM tickets WHERE fiesta = ?1 ORDER BY issued_at, seq")
        .bind(fiesta)
        .all<TicketRow>();
      return results;
    },
  };
}

export type Repo = ReturnType<typeof createRepo>;

export interface OrderRow {
  id: string;
  fiesta: string;
  buyer: string;
  quantity: number;
  stage: string;
  unit_price: number;
  total: number;
}

export interface StoredFlyer {
  key: string;
  contentType: string;
  updatedAt: number;
  updatedBy: string;
}
