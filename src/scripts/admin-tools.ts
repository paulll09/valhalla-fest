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

function numberInput(value: number | undefined, className: string, placeholder = "") {
  const input = el("input", className);
  input.type = "number";
  input.inputMode = "numeric";
  input.min = "0";
  input.step = "1";
  input.placeholder = placeholder;
  if (value !== undefined) input.value = String(value);
  return input;
}

/** Label + input with a text before or after it ("$ 8000", "200 vendidas"). */
function field(label: string, input: HTMLInputElement, prefix?: string, suffix?: string) {
  const wrap = el("label", "field");
  wrap.append(el("span", "field-label", label));
  const box = el("span", "affix");
  if (prefix) box.append(el("i", undefined, prefix));
  box.append(input);
  if (suffix) box.append(el("i", undefined, suffix));
  wrap.append(box);
  return wrap;
}

/** Checkbox styled as a switch (see .switch in admin.astro). */
function switchControl(text: string, checked: boolean, className: string) {
  const wrap = el("label", `switch ${className}-wrap`);
  const input = el("input", className);
  input.type = "checkbox";
  input.role = "switch";
  input.checked = checked;
  wrap.append(input, el("span", undefined, text));
  return wrap;
}

const TRASH_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';

// ---------- Toast ----------

let toastTimer: number | undefined;

export function toast(text: string, kind: "ok" | "error" = "ok") {
  const box = $("toast");
  box.textContent = text;
  box.className = `toast is-${kind}`;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (box.hidden = true), 3500);
}

// ---------- Settings editor ----------

interface Options {
  selected: () => FiestaStats | undefined;
  /** Called with the fresh summary after a save. */
  onSaved: (fiesta: FiestaStats) => void;
}

export function setupSettings({ selected, onSaved }: Options) {
  const rows = $("stage-rows");
  const paused = $<HTMLInputElement>("set-paused");
  const counter = $<HTMLInputElement>("set-counter");
  const counterMin = $<HTMLInputElement>("set-counter-min");
  const remaining = $<HTMLInputElement>("set-remaining");
  const nextPrice = $<HTMLInputElement>("set-next-price");
  const message = $("settings-msg");
  const savebar = $("savebar");
  const save = $<HTMLButtonElement>("settings-save");
  /** Version the form was loaded from: the server refuses saves over a newer one. */
  let baseVersion: number | null = null;
  let loadedFor = "";
  let dirty = false;
  let active = false;

  function stageCard(stage: PriceStage) {
    const card = el("div", "stage-card");
    if (stage.endsAt) card.dataset.endsAt = stage.endsAt;

    const top = el("div", "stage-top");
    const name = el("input", "stage-name");
    name.value = stage.label;
    name.maxLength = 30;
    name.placeholder = "Nombre de la tanda";
    name.ariaLabel = "Nombre de la tanda";
    const remove = el("button", "icon-btn");
    remove.type = "button";
    remove.ariaLabel = "Quitar tanda";
    remove.innerHTML = TRASH_ICON;
    remove.addEventListener("click", () => {
      if (rows.children.length > 1) {
        card.remove();
        changed();
      }
    });
    top.append(name, remove);

    const fields = el("div", "stage-fields");
    fields.append(
      field("Precio", numberInput(stage.price, "stage-price"), "$"),
      field("Termina al vender", numberInput(stage.maxSold, "stage-limit", "Sin límite")),
    );

    const foot = el("div", "stage-foot");
    foot.append(switchControl("Agotada", Boolean(stage.closed), "stage-closed"), el("span", "final-note", "Precio final"));
    card.append(top, fields, foot);
    return card;
  }

  /** The last stage is the final price: it cannot be closed or removed below one stage. */
  function markLast() {
    [...rows.children].forEach((card, index) => {
      card.classList.toggle("is-last", index === rows.children.length - 1);
      card.classList.toggle("is-only", rows.children.length === 1);
    });
    $<HTMLButtonElement>("stage-add").disabled = rows.children.length >= MAX_STAGES;
  }

  function showMessage(text: string, kind: "error" | "warn" | "" = "") {
    message.textContent = text;
    message.className = kind;
    message.hidden = !text;
    renderBar();
  }

  function renderBar() {
    savebar.hidden = !active || (!dirty && message.hidden);
    savebar.classList.toggle("is-dirty", dirty);
  }

  function fill(settings: FiestaSettings) {
    rows.replaceChildren(...settings.stages.map(stageCard));
    paused.checked = settings.salesPaused;
    counter.checked = settings.counterVisible;
    counterMin.value = String(settings.counterMin);
    remaining.checked = settings.remainingVisible;
    nextPrice.checked = settings.nextPriceVisible;
    syncCounter();
    markLast();
    dirty = false;
  }

  function syncCounter() {
    $("counter-min-row").classList.toggle("is-off", !counter.checked);
  }

  function read(): Record<string, unknown> {
    const intOrNull = (input: HTMLInputElement) => (input.value.trim() === "" ? null : Number(input.value));
    const isLast = (index: number) => index === rows.children.length - 1;
    const stages = [...rows.children].map((node, index) => {
      const card = node as HTMLElement;
      return {
        label: card.querySelector<HTMLInputElement>(".stage-name")!.value,
        price: intOrNull(card.querySelector<HTMLInputElement>(".stage-price")!),
        maxSold: intOrNull(card.querySelector<HTMLInputElement>(".stage-limit")!),
        // The switch is hidden on the final stage: never send a closed final price.
        closed: !isLast(index) && card.querySelector<HTMLInputElement>(".stage-closed")!.checked,
        endsAt: card.dataset.endsAt ?? null,
      };
    });
    return {
      stages,
      salesPaused: paused.checked,
      counterVisible: counter.checked,
      counterMin: counterMin.value.trim() === "" ? 0 : Number(counterMin.value),
      remainingVisible: remaining.checked,
      nextPriceVisible: nextPrice.checked,
    };
  }

  function changed() {
    dirty = true;
    syncCounter();
    markLast();
    showMessage("");
  }

  // The flyer card saves on its own: picking a photo is not an unsaved setting.
  $("settings-view").addEventListener("input", (event) => {
    if ((event.target as HTMLElement).id !== "flyer-file") changed();
  });

  $("stage-add").addEventListener("click", () => {
    if (rows.children.length >= MAX_STAGES) return;
    // New stages go before the final price.
    const last = rows.lastElementChild;
    const card = stageCard({ label: "", price: 0 });
    rows.insertBefore(card, last);
    changed();
    card.querySelector<HTMLInputElement>(".stage-name")!.focus();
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
        showMessage(`${f.settingsUpdatedBy ?? "Alguien"} cambió la configuración. Tocá "Descartar" para ver lo nuevo.`, "warn");
      }
      return;
    }
    loadedFor = f.slug;
    baseVersion = f.settingsVersion;
    fill(f.settings);
    showMessage("");
    if (active) void loadHistory(f.slug);
  }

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
      toast(changes.length ? `Guardado ✓ ${changes.join(" · ")}` : "No había cambios.");
      onSaved(fiesta);
    } catch (e) {
      showMessage(e instanceof Error ? e.message : "Error", "error");
    } finally {
      save.disabled = false;
    }
  });

  return {
    /** Ajustes tab shown or hidden. */
    setActive(on: boolean) {
      active = on;
      const f = selected();
      if (on && f) {
        load(f);
        void loadHistory(f.slug);
      }
      renderBar();
    },
    /** Called after every stats refresh and fiesta change. */
    update() {
      const f = selected();
      if (!f) return;
      load(f);
      const pill = $("status-pill");
      pill.textContent = f.settings.salesPaused ? "Venta pausada" : "Venta abierta";
      pill.classList.toggle("is-paused", f.settings.salesPaused);
      const web = [
        f.publicSold !== null
          ? `"${f.publicSold} vendidas"`
          : f.settings.counterVisible
            ? `vendidas desde ${f.settings.counterMin}`
            : null,
        f.settings.remainingVisible && f.remainingInStage !== null ? `"Quedan ${f.remainingInStage}"` : null,
        f.settings.nextPriceVisible && f.nextStage ? "próximo precio" : null,
      ].filter(Boolean);
      $("s-public").textContent = web.length ? `La web muestra: ${web.join(" · ")}` : "La web muestra solo el precio";
    },
  };
}

// ---------- Sales per day + CSV ----------

const dayLabel = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit" });

export function setupSales(selected: () => FiestaStats | undefined) {
  const list = $("sales-days");
  let active = false;

  async function load() {
    const f = selected();
    if (!f || !active) return;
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

  $("sales-reload").addEventListener("click", () => void load());
  return {
    /** Números tab shown or hidden. The query reads every ticket of the fiesta: load on demand only. */
    setActive(on: boolean) {
      active = on;
      void load();
    },
    fiestaChanged: () => void load(),
  };
}

// ---------- Flyer ----------

const STORY_RATIO = 9 / 16;
const MAX_WIDTH = 1080;
const MAX_HEIGHT = 1920;
const MAX_BYTES = 2 * 1024 * 1024;

/** Phone photos can be 5+ MB: shrink to story size as JPEG before sending. */
async function shrink(file: File): Promise<{ blob: Blob; ratio: number }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_WIDTH / bitmap.width, MAX_HEIGHT / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const ratio = bitmap.width / bitmap.height;
  bitmap.close();
  for (const quality of [0.88, 0.75, 0.6]) {
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
    if (blob && blob.size <= MAX_BYTES) return { blob, ratio };
  }
  throw new Error("La imagen es demasiado grande. Probá con otra.");
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => fail(new Error("No se pudo leer la imagen."));
    reader.readAsDataURL(blob);
  });
}

export function setupFlyer(selected: () => FiestaStats | undefined) {
  const img = $<HTMLImageElement>("flyer-img");
  const state = $("flyer-state");
  const warn = $("flyer-warn");
  const file = $<HTMLInputElement>("flyer-file");
  const pick = $("flyer-pick");
  const save = $<HTMLButtonElement>("flyer-save");
  const cancel = $<HTMLButtonElement>("flyer-cancel");
  const reset = $<HTMLButtonElement>("flyer-reset");
  /** Picked and shrunk, not saved yet. */
  let pending: { blob: Blob; url: string } | null = null;
  let shown = "";

  function render(force = false) {
    const f = selected();
    if (!f || pending) return;
    const version = `${f.slug}:${f.flyer.updatedAt ?? "original"}`;
    if (version === shown && !force) return;
    shown = version;
    img.src = `/api/flyer/${f.slug}?v=${f.flyer.updatedAt ?? 0}`;
    state.textContent = f.flyer.uploaded
      ? `Subido por ${f.flyer.updatedBy} · ${formatDateTime(f.flyer.updatedAt!)}`
      : "Flyer original de la web";
    warn.hidden = true;
    pick.hidden = false;
    save.hidden = cancel.hidden = true;
    reset.hidden = !f.flyer.uploaded;
  }

  function clearPending() {
    if (pending) URL.revokeObjectURL(pending.url);
    pending = null;
    file.value = "";
  }

  file.addEventListener("change", async () => {
    const picked = file.files?.[0];
    if (!picked) return;
    try {
      const { blob, ratio } = await shrink(picked);
      clearPending();
      pending = { blob, url: URL.createObjectURL(blob) };
      img.src = pending.url;
      state.textContent = "Así se va a ver. ¿Lo guardás?";
      // Story flyers are 9:16; anything else gets its edges cropped on the home section.
      warn.textContent = "No es formato historia (9:16): en la web se recortan los bordes.";
      warn.hidden = Math.abs(ratio - STORY_RATIO) < 0.03;
      pick.hidden = reset.hidden = true;
      save.hidden = cancel.hidden = false;
    } catch (e) {
      clearPending();
      toast(e instanceof Error && e.message.startsWith("La imagen") ? e.message : "No se pudo abrir esa imagen.", "error");
    }
  });

  cancel.addEventListener("click", () => {
    clearPending();
    render(true);
  });

  save.addEventListener("click", async () => {
    const f = selected();
    if (!f || !pending) return;
    save.disabled = cancel.disabled = true;
    save.textContent = "Subiendo…";
    try {
      const { flyer } = await api<{ flyer: FiestaStats["flyer"] }>(`/api/admin/fiestas/${f.slug}/flyer`, {
        image: await toBase64(pending.blob),
      });
      f.flyer = flyer;
      clearPending();
      render(true);
      toast("Flyer guardado ✓ La web lo muestra en un minuto.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Error", "error");
    } finally {
      save.disabled = cancel.disabled = false;
      save.textContent = "Guardar flyer";
    }
  });

  reset.addEventListener("click", async () => {
    const f = selected();
    if (!f) return;
    reset.disabled = true;
    try {
      const { flyer } = await api<{ flyer: FiestaStats["flyer"] }>(`/api/admin/fiestas/${f.slug}/flyer/reset`, {});
      f.flyer = flyer;
      render(true);
      toast("Volvió el flyer original ✓");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Error", "error");
    } finally {
      reset.disabled = false;
    }
  });

  return {
    /** Called after every stats refresh and fiesta change. */
    update() {
      render();
    },
  };
}
