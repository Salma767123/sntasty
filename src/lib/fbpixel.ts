/**
 * Meta Pixel helpers. The base pixel code (fbq init + first PageView) is pasted by the
 * admin into Settings → tracking codes; these helpers only fire events when fbq exists.
 * Every event carries an eventID so a future Conversions API (server) event with the
 * same ID is deduplicated by Meta instead of being counted twice.
 */

import { normalizeMatch, type MatchInput } from "@/lib/meta-match";

const PENDING_PURCHASE_KEY = "sn_pending_purchase";
const MATCH_USER_KEY = "sn_meta_user";

export function newEventId(prefix = "ev"): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

// `user` (checkout details) is forwarded to the server copy only, where it is hashed
export function trackPixel(
  event: string,
  params: Record<string, any> = {},
  eventID: string = newEventId(),
  user?: MatchInput,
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
          user,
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

// The base pixel code is pasted by the admin, so read the pixel ID(s) from fbq itself:
// from the loaded library, or from the queued init call if it hasn't loaded yet.
function pixelIds(fbq: any): string[] {
  const ids = new Set<string>();
  try {
    for (const p of fbq.getState?.().pixels || []) if (p?.id) ids.add(String(p.id));
  } catch {}
  for (const call of fbq.queue || []) {
    if (call?.[0] === "init" && call[1]) ids.add(String(call[1]));
  }
  return Array.from(ids);
}

async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

let appliedPixelUser = "";

// Advanced Matching: give the pixel the customer's details (it hashes them itself) so
// browser events match as well as the server ones. external_id is hashed here because
// the server sends the same SHA-256 value.
export async function setPixelUser(user: MatchInput): Promise<void> {
  if (typeof window === "undefined") return;
  const fbq = (window as any).fbq;
  if (typeof fbq !== "function") return;
  try {
    const data = normalizeMatch(user);
    if (!data.ph && !data.em) return;
    if (data.ph) data.external_id = await sha256Hex(data.ph);
    const key = JSON.stringify(data);
    if (key === appliedPixelUser) return;
    appliedPixelUser = key;
    for (const id of pixelIds(fbq)) fbq("init", id, data);
  } catch {
    // tracking must never break the page
  }
}

// Kept only for the trip to the payment gateway and back (this tab), so the Purchase
// on /orders/success can use Advanced Matching too; removed as soon as it is read.
export function saveMatchUser(user: MatchInput) {
  try {
    sessionStorage.setItem(MATCH_USER_KEY, JSON.stringify(user));
  } catch {}
}

export function takeMatchUser(): MatchInput | null {
  try {
    const raw = sessionStorage.getItem(MATCH_USER_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(MATCH_USER_KEY);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// If the visitor arrived from an ad (?fbclid=...) but the pixel hasn't set its _fbc
// cookie (blocked or slow), keep our own copy for the server events.
export function captureFbclid() {
  try {
    const fbclid = new URLSearchParams(window.location.search).get("fbclid");
    if (!fbclid || fbclid.length > 500) return;
    if (/(?:^|;\s*)_fbc=/.test(document.cookie)) return;
    if (document.cookie.includes(encodeURIComponent(fbclid))) return;
    const value = encodeURIComponent(`fb.1.${Date.now()}.${fbclid}`);
    document.cookie = `sn_fbc=${value}; path=/; max-age=${90 * 24 * 60 * 60}; SameSite=Lax`;
  } catch {}
}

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

// The gateway said the payment failed: drop what was saved for the success page so an
// unpaid order can never be reported as a browser Purchase later.
export function clearPendingPurchase() {
  try {
    localStorage.removeItem(PENDING_PURCHASE_KEY);
  } catch {}
  try {
    sessionStorage.removeItem(MATCH_USER_KEY);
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
