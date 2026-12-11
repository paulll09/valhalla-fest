// /admin owner tools: stage prices and limits, pause, public counter, history,
// sales per day and CSV export.
import { formatPrice } from "../lib/pricing";
import { MAX_STAGES, type FiestaSettings } from "../lib/settings";
import type { PriceStage } from "../lib/types";
import { api, formatDateTime, type FiestaStats } from "./staff-api";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function numberInput(value: number | undefined, placeholder: string, label: string) {
  const input = el("input", "num");
  input.type = "number";
  input.inputMode = "numeric";
  input.min = "0";
  input.step = "1";
  input.placeholder = placeholder;
  input.ariaLabel = label;
  if (value !== undefined) input.value = String(value);
  return input;
}

// ---------- Settings editor ----------

interface Options {
  selected: () => FiestaStats | undefined;
  /** Called with the fresh summary after a save. */
  onSaved: (fiesta: FiestaStats) => void;
}

export function setupSettings({ selected, onSaved }: Options) {
  const box = $<HTMLDetailsElement>("settings");
  const rows = $("stage-rows");
  const paused = $<HTMLInputElement>("set-paused");
  const counter = $<HTMLInputElement>("set-counter");
  const counterMin = $<HTMLInputElement>("set-counter-min");
  const message = $("settings-msg");
  const save = $<HTMLButtonElement>("settings-save");
  /** Version the form was loaded from: the server refuses saves over a newer one. */
  let baseVersion: number | null = null;
  let loadedFor = "";
  let dirty = false;

  function stageRow(stage: PriceStage) {
    const row = el("div", "stage-row");
    if (stage.endsAt) row.dataset.endsAt = stage.endsAt;
    const name = el("input", "stage-name");
    name.value = stage.label;
    name.maxLength = 30;
    name.ariaLabel = "Nombre de la tanda";
    const priceInput = numberInput(stage.price, "Precio", "Precio");
    priceInput.classList.add("stage-price");
    const limitInput = numberInput(stage.maxSold, "∞", "Hasta cuántas vendidas en total");
    limitInput.classList.add("stage-limit");
    const closed = el("label", "stage-closed");
    const check = el("input");
    check.type = "checkbox";
    check.checked = Boolean(stage.closed);
    closed.append(check, " Agotada");
    const remove = el("button", "chip", "Quitar");
    remove.type = "button";
    remove.addEventListener("click", () => {
      if (rows.children.length > 1) {
        row.remove();
        changed();
      }
    });
    row.append(name, priceInput, limitInput, closed, remove);
    return row;
  }

  function fill(settings: FiestaSettings) {
    rows.replaceChildren(...settings.stages.map(stageRow));
    paused.checked = settings.salesPaused;
    counter.checked = settings.counterVisible;
    counterMin.value = String(settings.counterMin);
    counterMin.disabled = !settings.counterVisible;
    dirty = false;
  }

  function read(): Record<string, unknown> {
    const intOrNull = (input: HTMLInputElement) => (input.value.trim() === "" ? null : Number(input.value));
    const stages = [...rows.children].map((row) => {
      const r = row as HTMLElement;
      return {
        label: r.querySelector<HTMLInputElement>(".stage-name")!.value,
        price: intOrNull(r.querySelector<HTMLInputElement>(".stage-price")!),
        maxSold: intOrNull(r.querySelector<HTMLInputElement>(".stage-limit")!),
        closed: r.querySelector<HTMLInputElement>("input[type=checkbox]")!.checked,
        endsAt: r.dataset.endsAt ?? null,
      };
    });
    return {
      stages,
      salesPaused: paused.checked,
      counterVisible: counter.checked,
      counterMin: counterMin.value.trim() === "" ? 0 : Number(counterMin.value),
    };
  }

  function show(text: string, kind: "ok" | "error" | "warn" | "muted") {
    message.textContent = text;
    message.className = kind;
    message.hidden = !text;
  }

  function changed() {
    dirty = true;
    counterMin.disabled = !counter.checked;
    show("Cambios sin guardar", "muted");
  }

  rows.addEventListener("input", changed);
  box.addEventListener("input", (event) => {
    if (!rows.contains(event.target as Node)) changed();
  });

  $("stage-add").addEventListener("click", () => {
    if (rows.children.length >= MAX_STAGES) return show(`Máximo ${MAX_STAGES} tandas`, "error");
    rows.append(stageRow({ label: "", price: 0 }));
    changed();
    rows.querySelector<HTMLInputElement>(".stage-row:last-child .stage-name")!.focus();
  });

  $("settings-reset").addEventListener("click", () => {
    const f = selected();
    if (f) load(f, true);
  });

  async function loadHistory(slug: string) {
    const list = $("history");
    try {
      const { entries } = await api<{ entries: { by: string; at: number; changes: string[] }[] }>(
        `/api/admin/fiestas/${slug}/history`,
      );
      list.replaceChildren(
        ...entries.map((entry) => {
          const li = el("li");
          li.append(el("small", "muted", `${formatDateTime(entry.at)} · ${entry.by}`));
          for (const line of entry.changes) li.append(el("span", undefined, line));
          return li;
        }),
      );
      if (entries.length === 0) list.replaceChildren(el("li", "muted", "Todavía no hubo cambios."));
    } catch {
      list.replaceChildren(el("li", "muted", "No se pudo cargar el historial."));
    }
  }

  /** Fills the form from the server unless the owner is editing it. */
  function load(f: FiestaStats, force = false) {
    const otherFiesta = f.slug !== loadedFor;
    if (!force && !otherFiesta && (dirty || f.settingsVersion === baseVersion)) {
      if (dirty && f.settingsVersion !== baseVersion) {
        show(`${f.settingsUpdatedBy ?? "Alguien"} cambió la configuración. Tocá "Descartar" para ver lo nuevo.`, "warn");
      }
      return;
    }
    loadedFor = f.slug;
    baseVersion = f.settingsVersion;
    fill(f.settings);
    show("", "muted");
    if (box.open) void loadHistory(f.slug);
  }

  box.addEventListener("toggle", () => {
    const f = selected();
    if (box.open && f) {
      load(f);
      void loadHistory(f.slug);
    }
  });

  save.addEventListener("click", async () => {
    const f = selected();
    if (!f) return;
    save.disabled = true;
    try {
      const { fiesta, changes } = await api<{ fiesta: FiestaStats; changes: string[] }>(
        `/api/admin/fiestas/${f.slug}/settings`,
        { settings: read(), baseVersion },
      );
      dirty = false;
      load(fiesta, true);
      show(changes.length ? `Guardado: ${changes.join(" · ")}` : "No había cambios.", "ok");
      onSaved(fiesta);
    } catch (e) {
      show(e instanceof Error ? e.message : "Error", "error");
    } finally {
      save.disabled = false;
    }
  });

  return {
    /** Called after every stats refresh and fiesta change. */
    update() {
      const f = selected();
      if (!f) return;
      load(f);
      const parts = [f.settings.salesPaused ? "⏸ Venta online pausada" : "Venta online abierta"];
      parts.push(
        f.publicSold !== null
          ? `El público ve "${f.publicSold} vendidas"`
          : f.settings.counterVisible
            ? `Contador visible desde ${f.settings.counterMin}`
            : "Contador oculto",
      );
      $("s-public").textContent = parts.join(" · ");
      $("s-public").classList.toggle("warn", f.settings.salesPaused);
    },
  };
}

// ---------- Sales per day + CSV ----------

const dayLabel = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit" });

export function setupSales(selected: () => FiestaStats | undefined) {
  const box = $<HTMLDetailsElement>("sales");
  const list = $("sales-days");

  async function load() {
    const f = selected();
    if (!f || !box.open) return;
    $<HTMLAnchorElement>("csv").href = `/api/admin/fiestas/${f.slug}/export`;
    list.replaceChildren(el("li", "muted", "Cargando…"));
    try {
      const { days } = await api<{ days: { day: string; tickets: number; revenue: number }[] }>(
        `/api/admin/fiestas/${f.slug}/sales`,
      );
      if (days.length === 0) {
        list.replaceChildren(el("li", "muted", "Todavía no hay ventas."));
        return;
      }
      const max = Math.max(...days.map((d) => d.tickets));
      list.replaceChildren(
        ...days.map((d) => {
          const li = el("li", "day");
          li.title = `${d.tickets} entradas · ${formatPrice(d.revenue)}`;
          li.append(el("span", "day-label", dayLabel.format(new Date(`${d.day}T12:00:00Z`))));
          const track = el("span", "day-track");
          const fill = el("i");
          fill.style.width = `${(d.tickets / max) * 100}%`;
          track.append(fill);
          li.append(track, el("strong", "day-value", String(d.tickets)));
          return li;
        }),
      );
    } catch (e) {
      list.replaceChildren(el("li", "error", e instanceof Error ? e.message : "Error"));
    }
  }

  box.addEventListener("toggle", () => void load());
  $("sales-reload").addEventListener("click", () => void load());
  return {
    /** Fiesta changed: reload only if open (this query reads every ticket of the fiesta). */
    fiestaChanged: () => void load(),
  };
}
