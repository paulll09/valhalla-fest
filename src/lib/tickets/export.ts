// Buyer list as CSV for Excel / Google Sheets (door list, marketing).

export interface ExportTicket {
  buyer: string;
  seq: number;
  of: number;
  price: number;
  issuedBy: string;
  issuedAt: number;
  usedAt: number | null;
  voidedAt: number | null;
}

const dateTime = new Intl.DateTimeFormat("es-AR", {
  timeZone: "America/Argentina/Buenos_Aires",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** ";" separates cells: Excel in Spanish locales expects it, Sheets detects it. */
const SEPARATOR = ";";

/** Quotes when needed and neutralises formulas (a name like "=HYPERLINK(...)" must stay text). */
export function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function status(ticket: ExportTicket): string {
  if (ticket.voidedAt !== null) return "Anulada";
  return ticket.usedAt !== null ? "Ingresó" : "Pendiente";
}

export function ticketsCsv(tickets: ExportTicket[]): string {
  const rows = [
    ["Comprador", "Entrada", "Precio", "Vendió", "Fecha de venta", "Estado", "Hora de ingreso"],
    ...tickets.map((t) => [
      t.buyer,
      `${t.seq}/${t.of}`,
      t.price,
      t.issuedBy,
      dateTime.format(new Date(t.issuedAt)),
      status(t),
      t.usedAt !== null && t.voidedAt === null ? dateTime.format(new Date(t.usedAt)) : "",
    ]),
  ];
  // BOM so Excel reads the accents as UTF-8.
  return "﻿" + rows.map((row) => row.map(csvCell).join(SEPARATOR)).join("\r\n") + "\r\n";
}
