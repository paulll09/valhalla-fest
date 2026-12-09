// Draws the virtual ticket (PNG) shared with the buyer over WhatsApp.
import QRCode from "qrcode";

export interface TicketImageData {
  token: string;
  buyer: string;
  seq: number;
  of: number;
  fiestaName: string;
  /** "25 DIC" */
  dateShort: string;
  /** "01:00" */
  time: string;
  venue: string;
  town: string;
}

const WIDTH = 1080;
const HEIGHT = 1600;

let logoPromise: Promise<HTMLImageElement> | undefined;
function loadLogo(): Promise<HTMLImageElement> {
  logoPromise ??= new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = "/brand/logo-white.svg";
  });
  return logoPromise;
}

function fontFamily(): string {
  return getComputedStyle(document.documentElement).getPropertyValue("--font-kanit").trim() || "sans-serif";
}

/** Shrinks the font until the text fits the width. */
function fitText(ctx: CanvasRenderingContext2D, text: string, font: (size: number) => string, size: number, max: number) {
  let current = size;
  ctx.font = font(current);
  while (ctx.measureText(text).width > max && current > 24) {
    current -= 2;
    ctx.font = font(current);
  }
}

const INK = "#0a0a0a";

/** Letter-spaced small caps label (canvas letterSpacing is not supported everywhere). */
function spacedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number) {
  const chars = [...text];
  const width = chars.reduce((sum, c) => sum + ctx.measureText(c).width, 0) + spacing * (chars.length - 1);
  let cursor = x - width / 2;
  ctx.textAlign = "left";
  for (const c of chars) {
    ctx.fillText(c, cursor, y);
    cursor += ctx.measureText(c).width + spacing;
  }
  ctx.textAlign = "center";
}

/**
 * "Ticket blanco" design: white ticket on black, black band with the logo, date/time/access
 * boxes, a perforated tear line with notches, and the QR below it (black on white scans best).
 */
export async function drawTicket(data: TicketImageData): Promise<HTMLCanvasElement> {
  const family = fontFamily();
  const display = (size: number) => `italic 900 ${size}px ${family}`;
  const body = (size: number) => `500 ${size}px ${family}`;
  await Promise.all([document.fonts.load(display(40)), document.fonts.load(body(40))]).catch(() => {});

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d")!;
  const center = WIDTH / 2;

  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Ticket body, clipped so the black band follows its rounded corners.
  const tx = 52;
  const ty = 52;
  const tw = WIDTH - tx * 2;
  const th = HEIGHT - ty * 2;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(tx, ty, tw, th, 56);
  ctx.clip();
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(tx, ty, tw, th);
  ctx.fillStyle = INK;
  ctx.fillRect(tx, ty, tw, 232);
  ctx.restore();

  const logo = await loadLogo().catch(() => null);
  if (logo) {
    const w = 560;
    ctx.drawImage(logo, center - w / 2, ty + 48, w, (w * 151) / 620);
  }

  ctx.textAlign = "center";
  ctx.fillStyle = INK;
  fitText(ctx, data.fiestaName.toUpperCase(), display, 116, tw - 120);
  ctx.fillText(data.fiestaName.toUpperCase(), center, 432);
  ctx.fillStyle = "#404040";
  const place = `${data.venue} · ${data.town}`;
  fitText(ctx, place, body, 36, tw - 120);
  ctx.fillText(place, center, 492);

  // Date / time / access boxes.
  const gx = tx + 60;
  const gy = 530;
  const gw = tw - 120;
  const gh = 132;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(gx, gy, gw, gh, 28);
  ctx.stroke();
  const cells: Array<[string, string]> = [
    ["FECHA", data.dateShort],
    ["HORA", data.time],
    ["ACCESO", "GENERAL"],
  ];
  const cw = gw / cells.length;
  cells.forEach(([label, value], i) => {
    const cx = gx + cw * i + cw / 2;
    if (i > 0) {
      ctx.beginPath();
      ctx.moveTo(gx + cw * i, gy);
      ctx.lineTo(gx + cw * i, gy + gh);
      ctx.stroke();
    }
    ctx.fillStyle = "#525252";
    ctx.font = body(24);
    spacedText(ctx, label, cx, gy + 48, 3);
    ctx.fillStyle = INK;
    fitText(ctx, value, display, 40, cw - 24);
    ctx.fillText(value, cx, gy + 102);
  });

  // Tear line with side notches.
  const tearY = 714;
  ctx.setLineDash([16, 12]);
  ctx.strokeStyle = "rgb(10 10 10 / 0.33)";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(tx + 50, tearY);
  ctx.lineTo(tx + tw - 50, tearY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = INK;
  for (const x of [tx, tx + tw]) {
    ctx.beginPath();
    ctx.arc(x, tearY, 40, 0, Math.PI * 2);
    ctx.fill();
  }

  const qrSize = 500;
  const qr = document.createElement("canvas");
  await QRCode.toCanvas(qr, data.token, {
    errorCorrectionLevel: "M",
    margin: 0,
    width: qrSize,
    color: { dark: "#000000ff", light: "#ffffffff" },
  });
  ctx.drawImage(qr, center - qrSize / 2, 762, qrSize, qrSize);

  ctx.fillStyle = INK;
  fitText(ctx, data.buyer.toUpperCase(), display, 64, tw - 120);
  ctx.fillText(data.buyer.toUpperCase(), center, 1354);
  ctx.fillStyle = "#404040";
  ctx.font = body(34);
  ctx.fillText(`${data.of > 1 ? `Entrada ${data.seq} de ${data.of}` : "Entrada general"} · Un solo ingreso`, center, 1414);
  ctx.fillStyle = "#737373";
  ctx.font = body(28);
  ctx.fillText("Mostrala en la puerta", center, 1480);

  return canvas;
}

export function canvasToFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(new File([blob], name, { type: "image/png" })) : reject(new Error("PNG"))), "image/png"),
  );
}

export function ticketFileName(fiestaSlug: string, buyer: string, seq: number, of: number): string {
  const slug = buyer
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `valhalla-${fiestaSlug}-${slug}${of > 1 ? `-${seq}de${of}` : ""}.png`;
}

/** Opens the phone share sheet (WhatsApp) with the PNGs; falls back to downloads. */
export async function shareOrDownload(files: File[], text: string): Promise<"shared" | "downloaded" | "cancelled"> {
  if (navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files, text });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    }
  }
  for (const file of files) {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  return "downloaded";
}
