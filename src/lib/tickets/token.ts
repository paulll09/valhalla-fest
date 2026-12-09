import { sign, verify } from "./crypto";

// QR payload: "VH1.<ticketId>.<signature>". The prefix versions the format and lets the
// scanner reject unrelated QR codes (menus, Wi-Fi) without calling the server.
const PREFIX = "VH1";
const ID_PATTERN = /^[A-Za-z0-9_-]{16,32}$/;

export async function ticketToken(ticketId: string, secret: string): Promise<string> {
  if (!ID_PATTERN.test(ticketId)) throw new Error(`Invalid ticket id: ${ticketId}`);
  return `${PREFIX}.${ticketId}.${await sign(`${PREFIX}.${ticketId}`, secret)}`;
}

export function looksLikeTicket(text: string): boolean {
  return text.trim().startsWith(`${PREFIX}.`);
}

/** Returns the ticket id when the token is authentic, otherwise null. */
export async function readTicketToken(token: string, secret: string): Promise<string | null> {
  const parts = token.trim().split(".");
  if (parts.length !== 3 || parts[0] !== PREFIX || !ID_PATTERN.test(parts[1])) return null;
  const ok = await verify(`${PREFIX}.${parts[1]}`, parts[2], secret);
  return ok ? parts[1] : null;
}
