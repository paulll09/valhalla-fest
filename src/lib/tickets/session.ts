import { fromBase64Url, sign, toBase64Url, verify } from "./crypto";

export const SESSION_COOKIE = "vh_session";
/** A door shift or a sales day fits; staff log in again after that. */
export const SESSION_TTL_MS = 16 * 60 * 60 * 1000;

export interface Session {
  name: string;
  expiresAt: number;
}

/** Staff name typed at login: trimmed, collapsed spaces, 2-40 characters. */
export function cleanStaffName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim();
  return name.length >= 2 && name.length <= 40 ? name : null;
}

const decoder = new TextDecoder();

export async function createSession(name: string, secret: string, now = Date.now()): Promise<string> {
  const payload = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ n: name, e: now + SESSION_TTL_MS })),
  );
  return `${payload}.${await sign(`session.${payload}`, secret)}`;
}

export async function readSession(
  value: string | undefined,
  secret: string,
  now = Date.now(),
): Promise<Session | null> {
  if (!value) return null;
  const [payload, signature, extra] = value.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  if (!(await verify(`session.${payload}`, signature, secret))) return null;
  const bytes = fromBase64Url(payload);
  if (!bytes) return null;
  try {
    const data = JSON.parse(decoder.decode(bytes)) as { n?: unknown; e?: unknown };
    const name = cleanStaffName(data.n);
    if (!name || typeof data.e !== "number" || data.e <= now) return null;
    return { name, expiresAt: data.e };
  } catch {
    return null;
  }
}

export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}
