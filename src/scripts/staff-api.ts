// Browser client for the staff API (/admin and /puerta).
import type { FiestaSettings } from "../lib/settings";

export interface Ticket {
  id: string;
  orderId: string;
  fiesta: string;
  buyer: string;
  seq: number;
  of: number;
  price: number;
  issuedBy: string;
  issuedAt: number;
  usedAt: number | null;
  usedBy: string | null;
  voidedAt: number | null;
  voidedBy: string | null;
  token?: string;
}

export interface FiestaStats {
  slug: string;
  name: string;
  startsAt: string;
  capacity: number;
  issued: number;
  used: number;
  voided: number;
  revenue: number;
  available: number;
  overCapacity: boolean;
  stage: string;
  price: number;
  nextStage: { label: string; price: number } | null;
  remainingInStage: number | null;
  settings: FiestaSettings;
  /** null while the fiesta uses the defaults in src/data/fiestas.ts. */
  settingsVersion: number | null;
  settingsUpdatedBy: string | null;
  /** Count shown on the purchase page, null when hidden. */
  publicSold: number | null;
  /** Flyer uploaded from the panel (false = the one in the site files). */
  flyer: { uploaded: boolean; updatedAt: number | null; updatedBy: string | null };
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Bad signal at the door: give up instead of leaving the scanner or the button stuck. */
const TIMEOUT_MS = 10_000;

export async function api<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    res = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      signal: controller.signal,
    });
  } catch {
    throw new ApiError(
      0,
      controller.signal.aborted
        ? "La conexión tardó demasiado. Probá de nuevo."
        : "Sin conexión. Revisá la señal e intentá de nuevo.",
    );
  } finally {
    clearTimeout(timer);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Error ${res.status}`);
  return data as T;
}

export async function currentStaff(): Promise<string | null> {
  try {
    return (await api<{ name: string }>("/api/me")).name;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

/**
 * Wires the shared login form (<form data-login> with name/password fields).
 * Resolves with the staff name once logged in.
 */
export function loginFlow(form: HTMLFormElement, onLogin: (name: string) => void): void {
  const error = form.querySelector<HTMLElement>("[data-error]")!;
  const nameInput = form.elements.namedItem("name") as HTMLInputElement;
  nameInput.value = localStorage.getItem("vh-staff-name") ?? "";
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    const data = new FormData(form);
    submit.disabled = true;
    error.hidden = true;
    try {
      const { name } = await api<{ name: string }>("/api/login", {
        name: data.get("name"),
        password: data.get("password"),
      });
      localStorage.setItem("vh-staff-name", name);
      (form.elements.namedItem("password") as HTMLInputElement).value = "";
      onLogin(name);
    } catch (e) {
      error.textContent = e instanceof Error ? e.message : "Error";
      error.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });
}

export async function logout(): Promise<void> {
  await api("/api/logout", {}).catch(() => {});
  location.reload();
}

const timeFormat = new Intl.DateTimeFormat("es-AR", {
  timeZone: "America/Argentina/Buenos_Aires",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const dateTimeFormat = new Intl.DateTimeFormat("es-AR", {
  timeZone: "America/Argentina/Buenos_Aires",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export const formatTime = (ms: number) => timeFormat.format(new Date(ms));
export const formatDateTime = (ms: number) => dateTimeFormat.format(new Date(ms));
