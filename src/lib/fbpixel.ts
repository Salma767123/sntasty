/**
 * Meta Pixel helpers. The base pixel code (fbq init + first PageView) is pasted by the
 * admin into Settings → tracking codes; these helpers only fire events when fbq exists.
 * Every event carries an eventID so a future Conversions API (server) event with the
 * same ID is deduplicated by Meta instead of being counted twice.
 */

const PENDING_PURCHASE_KEY = "sn_pending_purchase";

export function newEventId(prefix = "ev"): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function trackPixel(
  event: string,
  params: Record<string, any> = {},
  eventID: string = newEventId(),
): string | undefined {
  if (typeof window === "undefined") return;
  const fbq = (window as any).fbq;
  if (typeof fbq === "function") {
    try {
      fbq("track", event, params, { eventID });
    } catch {
      // tracking must never break the page
    }
  }
  // Server copy (Conversions API) — same eventID; works even when the pixel is blocked.
  // Purchase is sent by the server itself once payment is confirmed.
  if (SERVER_EVENTS.has(event)) {
    try {
      fetch("/api/meta/event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventName: event,
          eventId: eventID,
          customData: params,
          url: window.location.href,
        }),
        keepalive: true,
      }).catch(() => {});
    } catch {}
  }
  return eventID;
}

const SERVER_EVENTS = new Set([
  "ViewContent",
  "AddToCart",
  "InitiateCheckout",
  "AddPaymentInfo",
]);

export interface PendingPurchase {
  eventID: string;
  value: number;
  contentIds: string[];
  numItems: number;
}

// Stored before handing off to the payment gateway; read on /orders/success.
export function savePendingPurchase(p: PendingPurchase) {
  try {
    localStorage.setItem(PENDING_PURCHASE_KEY, JSON.stringify(p));
  } catch {}
}

export function takePendingPurchase(): PendingPurchase | null {
  try {
    const raw = localStorage.getItem(PENDING_PURCHASE_KEY);
    if (!raw) return null;
    localStorage.removeItem(PENDING_PURCHASE_KEY);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
