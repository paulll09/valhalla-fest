import { site } from "../data/site";

const opts = { timeZone: site.timeZone } as const;

export function shortDate(iso: string): { day: string; month: string } {
  const date = new Date(iso);
  return {
    day: new Intl.DateTimeFormat("es-AR", { ...opts, day: "2-digit" }).format(date),
    month: new Intl.DateTimeFormat("es-AR", { ...opts, month: "short" })
      .format(date)
      .replace(".", ""),
  };
}

export function longDate(iso: string): string {
  return new Intl.DateTimeFormat("es-AR", {
    ...opts,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** "25 de diciembre" */
export function dayMonth(iso: string): string {
  return new Intl.DateTimeFormat("es-AR", { ...opts, day: "numeric", month: "long" }).format(
    new Date(iso),
  );
}

/** "01:00" (24 h, venue time zone) */
export function timeOfDay(iso: string): string {
  return new Intl.DateTimeFormat("es-AR", { ...opts, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
    new Date(iso),
  );
}
