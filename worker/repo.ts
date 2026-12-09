// D1 adapter: every SQL statement of the ticket system lives here.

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
      const row = await db
        .prepare("SELECT COUNT(*) AS n FROM tickets WHERE fiesta = ?1 AND voided_at IS NULL")
        .bind(fiesta)
        .first<{ n: number }>();
      return row?.n ?? 0;
    },

    async counts(fiesta: string): Promise<FiestaCounts> {
      const row = await db
        .prepare(
          `SELECT
             COALESCE(SUM(voided_at IS NULL), 0) AS issued,
             COALESCE(SUM(used_at IS NOT NULL AND voided_at IS NULL), 0) AS used,
             COALESCE(SUM(voided_at IS NOT NULL), 0) AS voided,
             COALESCE(SUM(CASE WHEN voided_at IS NULL THEN price ELSE 0 END), 0) AS revenue
           FROM tickets WHERE fiesta = ?1`,
        )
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
          // 4x3: every fourth ticket of the order is free.
          const price = seq % 4 === 0 ? 0 : order.unitPrice;
          return insertTicket.bind(
            id,
            order.id,
            order.fiesta,
            order.buyer,
            seq,
            order.quantity,
            price,
            order.issuedBy,
            order.createdAt,
          );
        }),
      ]);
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

    async recentFailures(ip: string, since: number): Promise<number> {
      const row = await db
        .prepare("SELECT COUNT(*) AS n FROM login_failures WHERE ip = ?1 AND at > ?2")
        .bind(ip, since)
        .first<{ n: number }>();
      return row?.n ?? 0;
    },

    async recordFailure(ip: string, now: number): Promise<void> {
      await db.batch([
        db.prepare("INSERT INTO login_failures (ip, at) VALUES (?1, ?2)").bind(ip, now),
        db.prepare("DELETE FROM login_failures WHERE at < ?1").bind(now - 24 * 60 * 60 * 1000),
      ]);
    },

    async clearFailures(ip: string): Promise<void> {
      await db.prepare("DELETE FROM login_failures WHERE ip = ?1").bind(ip).run();
    },
  };
}

export type Repo = ReturnType<typeof createRepo>;
