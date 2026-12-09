import { formatPrice, orderTotal, ticketsToPay } from "../pricing";

export const MAX_TICKETS_PER_ORDER = 20;

/**
 * Buyer "nombre y apellido": at least two words, 3-60 characters, spaces collapsed and
 * each word capitalized ("maría lópez" -> "María López") so lists and tickets look alike.
 */
export function cleanBuyerName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim();
  if (name.length < 3 || name.length > 60) return null;
  if (name.split(" ").length < 2) return null;
  if (!/^[\p{L}\p{M}' .-]+$/u.test(name)) return null;
  return name
    .toLocaleLowerCase("es-AR")
    .replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, letter: string) => sep + letter.toLocaleUpperCase("es-AR"));
}

export function isValidQuantity(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_TICKETS_PER_ORDER;
}

export interface OrderRequest {
  fiestaName: string;
  dateLabel: string;
  buyer: string;
  quantity: number;
  stageLabel: string;
  unitPrice: number;
}

export function orderMessage(order: OrderRequest): string {
  const paid = ticketsToPay(order.quantity);
  const free = order.quantity - paid;
  const lines = [
    `¡Hola! Quiero entradas para Valhalla ${order.fiestaName} (${order.dateLabel}).`,
    `Nombre: ${order.buyer}`,
    `Cantidad: ${order.quantity}${free > 0 ? ` (promo 4x3: pago ${paid})` : ""}`,
    `Precio: ${order.stageLabel} · ${formatPrice(order.unitPrice)} c/u`,
    `Total: ${formatPrice(orderTotal(order.quantity, order.unitPrice))}`,
    "¿Me pasás el alias para transferir?",
  ];
  return lines.join("\n");
}

export function whatsappUrl(phone: string, text: string): string {
  return `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
}
