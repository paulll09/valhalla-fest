import { describe, expect, it } from "vitest";
import { randomId } from "./crypto";
import { looksLikeTicket, readTicketToken, ticketToken } from "./token";
import { cleanStaffName, createSession, readCookie, readSession, SESSION_TTL_MS } from "./session";
import { cleanBuyerName, isValidQuantity, orderMessage, whatsappUrl } from "./order";

const SECRET = "test-secret-with-at-least-32-characters!!";
const OTHER = "another-secret-with-at-least-32-characters";

describe("ticket token", () => {
  it("round-trips a ticket id", async () => {
    const id = randomId();
    const token = await ticketToken(id, SECRET);
    expect(token.startsWith("VH1.")).toBe(true);
    expect(await readTicketToken(token, SECRET)).toBe(id);
  });

  it("rejects a token signed with another secret", async () => {
    const token = await ticketToken(randomId(), OTHER);
    expect(await readTicketToken(token, SECRET)).toBeNull();
  });

  it("rejects a forged id with a copied signature", async () => {
    const [prefix, , sig] = (await ticketToken(randomId(), SECRET)).split(".");
    expect(await readTicketToken(`${prefix}.${randomId()}.${sig}`, SECRET)).toBeNull();
  });

  it.each(["", "hola", "VH1.abc", "VH1..x", "VH2.aaaaaaaaaaaaaaaaaaaaaa.bbbb", "https://example.com"])(
    "rejects malformed input %j",
    async (input) => {
      expect(await readTicketToken(input, SECRET)).toBeNull();
    },
  );

  it("tells ticket QRs apart from other QRs", () => {
    expect(looksLikeTicket("VH1.x.y")).toBe(true);
    expect(looksLikeTicket("WIFI:S:bar;;")).toBe(false);
  });

  it("refuses short secrets", async () => {
    await expect(ticketToken(randomId(), "short")).rejects.toThrow();
  });
});

describe("staff session", () => {
  const now = 1_700_000_000_000;

  it("round-trips the staff name", async () => {
    const value = await createSession("Ana", SECRET, now);
    expect(await readSession(value, SECRET, now + 1000)).toEqual({
      name: "Ana",
      expiresAt: now + SESSION_TTL_MS,
    });
  });

  it("expires", async () => {
    const value = await createSession("Ana", SECRET, now);
    expect(await readSession(value, SECRET, now + SESSION_TTL_MS)).toBeNull();
  });

  it("rejects tampered or foreign cookies", async () => {
    const value = await createSession("Ana", SECRET, now);
    const forged = (await createSession("Hacker", OTHER, now)).split(".")[0] + "." + value.split(".")[1];
    expect(await readSession(forged, SECRET, now)).toBeNull();
    expect(await readSession(await createSession("Ana", OTHER, now), SECRET, now)).toBeNull();
    expect(await readSession(undefined, SECRET, now)).toBeNull();
    expect(await readSession("garbage", SECRET, now)).toBeNull();
  });

  it("cleans staff names", () => {
    expect(cleanStaffName("  Ana   María ")).toBe("Ana María");
    expect(cleanStaffName("A")).toBeNull();
    expect(cleanStaffName("x".repeat(41))).toBeNull();
    expect(cleanStaffName(42)).toBeNull();
  });

  it("reads a cookie from the header", () => {
    expect(readCookie("a=1; vh_session=abc.def; b=2", "vh_session")).toBe("abc.def");
    expect(readCookie(null, "vh_session")).toBeUndefined();
  });
});

describe("purchase order", () => {
  it("requires name and surname", () => {
    expect(cleanBuyerName("  juan   pérez ")).toBe("Juan Pérez");
    expect(cleanBuyerName("MARÍA JOSÉ o'neil-díaz")).toBe("María José O'Neil-Díaz");
    expect(cleanBuyerName("Juan")).toBeNull();
    expect(cleanBuyerName("Juan <script>")).toBeNull();
    expect(cleanBuyerName("")).toBeNull();
  });

  it("limits quantity to 1-20 whole tickets", () => {
    expect(isValidQuantity(1)).toBe(true);
    expect(isValidQuantity(20)).toBe(true);
    expect(isValidQuantity(0)).toBe(false);
    expect(isValidQuantity(21)).toBe(false);
    expect(isValidQuantity(2.5)).toBe(false);
    expect(isValidQuantity("3")).toBe(false);
  });

  it("builds the WhatsApp message with name, quantity, price and total (no promo)", () => {
    const text = orderMessage({
      fiestaName: "Navidad",
      dateLabel: "25 de diciembre",
      buyer: "Juan Pérez",
      quantity: 4,
      stageLabel: "Preventa 2",
      unitPrice: 10000,
    });
    expect(text).toContain("Valhalla Navidad (25 de diciembre)");
    expect(text).toContain("Nombre: Juan Pérez");
    expect(text).toContain("Cantidad: 4\n");
    expect(text).not.toContain("4x3");
    expect(text).toMatch(/Preventa 2 · \$\s?10\.000 c\/u/);
    expect(text).toMatch(/Total: \$\s?40\.000/);
  });

  it("keeps the message for small orders", () => {
    const text = orderMessage({
      fiestaName: "Reyes",
      dateLabel: "6 de enero",
      buyer: "Ana Gómez",
      quantity: 2,
      stageLabel: "Preventa 1",
      unitPrice: 7000,
    });
    expect(text).toContain("Cantidad: 2\n");
    expect(text).toMatch(/Total: \$\s?14\.000/);
  });

  it("encodes the WhatsApp link", () => {
    expect(whatsappUrl("+54 9 370 000-0000", "Hola & chau")).toBe(
      "https://wa.me/5493700000000?text=Hola%20%26%20chau",
    );
  });
});
