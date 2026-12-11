/** How close the server's entry time must be to the failed request to count as that request. */
export const LOST_ANSWER_WINDOW_MS = 15_000;

/**
 * After a scan failed on the network, the retry may find the ticket already used. It is this
 * device's own lost entry only if it was used by this staff member around the time the request
 * failed. Any other "used" (a later rescan, another door) is a real "Ya ingresó".
 */
export function isOwnLostEntry(
  failedAt: number | undefined,
  ticket: { usedAt: number | null; usedBy: string | null } | null | undefined,
  staff: string | null,
): boolean {
  if (failedAt === undefined || !ticket?.usedAt || !staff) return false;
  return ticket.usedBy === staff && Math.abs(ticket.usedAt - failedAt) < LOST_ANSWER_WINDOW_MS;
}
