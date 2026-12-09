// Draws the virtual ticket (PNG) shared with the buyer over WhatsApp.
import QRCode from "qrcode";

export interface TicketImageData {
  token: string;
  buyer: string;
  seq: number;
  of: number;
  fiestaName: string;
  dateLabel: string;
  venue: string;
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

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

export async function drawTicket(data: TicketImageData): Promise<HTMLCanvasElement> {
  const family = fontFamily();
  const display = (size: number) => `italic 900 ${size}px ${family}`;
  const body = (size: number) => `500 ${size}px ${family}`;
  await Promise.all([document.fonts.load(display(40)), document.fonts.load(body(40))]).catch(() => {});

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#0a0a0a";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const logo = await loadLogo().catch(() => null);
  if (logo) {
    const w = 560;
    ctx.drawImage(logo, (WIDTH - w) / 2, 90, w, (w * 151) / 620);
  }

  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  fitText(ctx, data.fiestaName.toUpperCase(), display, 96, WIDTH - 140);
  ctx.fillText(data.fiestaName.toUpperCase(), WIDTH / 2, 330);
  ctx.fillStyle = "#a3a3a3";
  fitText(ctx, `${data.dateLabel} · ${data.venue}`, body, 40, WIDTH - 140);
  ctx.fillText(`${data.dateLabel} · ${data.venue}`, WIDTH / 2, 395);

  // White card with the QR: black on white with a quiet zone scans best in dim light.
  const card = 760;
  const cardX = (WIDTH - card) / 2;
  const cardY = 450;
  ctx.fillStyle = "#ffffff";
  roundRect(ctx, cardX, cardY, card, card, 44);
  const qr = document.createElement("canvas");
  await QRCode.toCanvas(qr, data.token, {
    errorCorrectionLevel: "M",
    margin: 2,
    width: card - 80,
    color: { dark: "#000000ff", light: "#ffffffff" },
  });
  ctx.drawImage(qr, cardX + 40, cardY + 40, card - 80, card - 80);

  ctx.fillStyle = "#ffffff";
  fitText(ctx, data.buyer.toUpperCase(), display, 80, WIDTH - 140);
  ctx.fillText(data.buyer.toUpperCase(), WIDTH / 2, 1335);
  ctx.font = body(44);
  ctx.fillText(data.of > 1 ? `Entrada ${data.seq} de ${data.of}` : "Entrada general", WIDTH / 2, 1410);
  ctx.fillStyle = "#a3a3a3";
  ctx.font = body(32);
  ctx.fillText("Válida para un solo ingreso · Mostrala en la puerta", WIDTH / 2, 1500);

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
