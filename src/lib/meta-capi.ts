/**
 * Meta Conversions API — server-side copy of pixel events. Every event uses the same
 * event_id as the browser pixel event, so Meta counts it once ("Deduplicated").
 * Credentials are entered by the admin in Settings → Meta Business.
 */
import crypto from "crypto";
import connectDB from "@/lib/mongodb";
import Settings from "@/models/Settings";
import { decryptPassword } from "@/lib/encryption";
import { cached } from "@/lib/cache";
import { toInternationalPhone } from "@/lib/order-contact";
import { META_GRAPH_BASE } from "@/lib/meta-graph";

const GRAPH_VERSION = "v23.0";

export interface CapiConfig {
  pixelId: string;
  accessToken: string;
  testEventCode: string;
}

export async function getCapiConfig(): Promise<CapiConfig | null> {
  return cached("meta-capi-config", 60_000, async () => {
    await connectDB();
    const s: any = await Settings.findOne().select("metaCapi").lean();
    const c = s?.metaCapi;
    if (!c?.enabled || !c.pixelId || !c.accessToken) return null;
    const accessToken = decryptPassword(c.accessToken);
    if (!accessToken) return null;
    return {
      pixelId: c.pixelId,
      accessToken,
      testEventCode: c.testEventCode || "",
    };
  });
}

const sha256 = (v: string) =>
  crypto.createHash("sha256").update(v.trim().toLowerCase()).digest("hex");

export interface CapiUserData {
  email?: string;
  phone?: string;
  name?: string;
  city?: string;
  state?: string;
  pincode?: string;
  ip?: string;
  userAgent?: string;
  fbp?: string;
  fbc?: string;
}

function buildUserData(u: CapiUserData) {
  const data: Record<string, any> = { country: [sha256("in")] };
  if (u.email) data.em = [sha256(u.email)];
  const phone = toInternationalPhone(u.phone);
  if (phone) data.ph = [sha256(phone)];
  if (u.name) {
    const [first, ...rest] = u.name.trim().split(/\s+/);
    if (first) data.fn = [sha256(first)];
    if (rest.length) data.ln = [sha256(rest.join(" "))];
  }
  if (u.city) data.ct = [sha256(u.city.replace(/\s+/g, ""))];
  if (u.state) data.st = [sha256(u.state.replace(/\s+/g, ""))];
  if (u.pincode) data.zp = [sha256(u.pincode)];
  if (u.ip) data.client_ip_address = u.ip;
  if (u.userAgent) data.client_user_agent = u.userAgent;
  if (u.fbp) data.fbp = u.fbp;
  if (u.fbc) data.fbc = u.fbc;
  return data;
}

export async function sendCapiEvent(
  config: CapiConfig,
  event: {
    eventName: string;
    eventId: string;
    eventSourceUrl?: string;
    eventTime?: number;
    userData: CapiUserData;
    customData?: Record<string, any>;
  },
) {
  const body: Record<string, any> = {
    data: [
      {
        event_name: event.eventName,
        event_time: event.eventTime || Math.floor(Date.now() / 1000),
        event_id: event.eventId,
        action_source: "website",
        event_source_url: event.eventSourceUrl,
        user_data: buildUserData(event.userData),
        custom_data: event.customData || {},
      },
    ],
  };
  if (config.testEventCode) body.test_event_code = config.testEventCode;

  const res = await fetch(
    `${META_GRAPH_BASE}/${GRAPH_VERSION}/${config.pixelId}/events?access_token=${encodeURIComponent(config.accessToken)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Conversions API error (${res.status})`);
  }
  return data;
}

function readCookie(header: string | null, name: string) {
  const m = (header || "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : undefined;
}

// Browser identifiers Meta uses to match a server event to the pixel visitor
export function getRequestTracking(req: Request) {
  const cookie = req.headers.get("cookie");
  return {
    fbp: readCookie(cookie, "_fbp"),
    fbc: readCookie(cookie, "_fbc"),
    ip:
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      undefined,
    userAgent: req.headers.get("user-agent") || undefined,
    sourceUrl: req.headers.get("referer") || undefined,
  };
}
