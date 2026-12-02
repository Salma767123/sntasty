import { NextResponse } from "next/server";
import { getCapiConfig, getRequestTracking, sendCapiEvent } from "@/lib/meta-capi";

// Browser → server copy of pixel events (Purchase is sent from the payment flow instead)
const ALLOWED_EVENTS = new Set([
  "ViewContent",
  "AddToCart",
  "InitiateCheckout",
  "AddPaymentInfo",
]);

export async function POST(req: Request) {
  try {
    const { eventName, eventId, customData, url } = await req.json();
    if (!ALLOWED_EVENTS.has(eventName) || typeof eventId !== "string" || eventId.length > 100) {
      return NextResponse.json({ error: "Invalid event" }, { status: 400 });
    }

    const config = await getCapiConfig();
    if (!config) return new NextResponse(null, { status: 204 });

    const tracking = getRequestTracking(req);
    const safeCustom: Record<string, any> = {};
    for (const k of ["content_ids", "content_name", "content_type", "value", "currency", "num_items"]) {
      if (customData?.[k] !== undefined) safeCustom[k] = customData[k];
    }

    await sendCapiEvent(config, {
      eventName,
      eventId,
      eventSourceUrl: typeof url === "string" ? url : tracking.sourceUrl,
      userData: tracking,
      customData: safeCustom,
    });
    return NextResponse.json({ ok: true });
  } catch (error: any) {
    console.error("[meta-capi] browser event failed:", error.message);
    return NextResponse.json({ error: "Failed to send event" }, { status: 502 });
  }
}
