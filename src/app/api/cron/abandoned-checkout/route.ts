import { NextResponse } from "next/server";
import connectDB from "@/lib/mongodb";
import Order from "@/models/Order";
import Settings from "@/models/Settings";
import AbandonedCheckout from "@/models/AbandonedCheckout";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { getWhatsAppConfig, sendWhatsAppTemplate } from "@/lib/whatsapp";
import { phoneRegex } from "@/lib/order-contact";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Sends one WhatsApp reminder to customers who opted in at checkout but did not pay.
 * Trigger: Vercel Cron (Authorization: Bearer $CRON_SECRET) or a logged-in admin.
 */
async function isAuthorized(req: Request): Promise<boolean> {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.get("authorization") || "";
  if (cronSecret && authHeader === `Bearer ${cronSecret}`) return true;

  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (session && (session.user as any).role === "admin") return true;
  } catch {
    // ignore — fall through to unauthorized
  }
  return false;
}

async function handle(req: Request) {
  if (!(await isAuthorized(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const config = await getWhatsAppConfig();
    if (!config || !config.abandonedCheckout.enabled) {
      return NextResponse.json({ skipped: "WhatsApp reminders are not enabled" });
    }

    await connectDB();
    const now = Date.now();
    const delayMs = config.abandonedCheckout.delayMinutes * 60 * 1000;
    // Only remind recent carts — an old cart reminder is unwanted
    const maxAgeMs = 24 * 60 * 60 * 1000;

    const due = await AbandonedCheckout.find({
      status: "open",
      consent: true,
      lastSeenAt: { $lte: new Date(now - delayMs), $gte: new Date(now - maxAgeMs) },
    })
      .sort({ lastSeenAt: 1 })
      .limit(50);

    const settings: any = await Settings.findOne().select("shopName").lean();
    const shopName = settings?.shopName || "Sai Nandhini Tasty World";

    let sent = 0;
    let converted = 0;
    let failed = 0;

    for (const rec of due) {
      // Paid since? (matches any paid order for this phone after the checkout started)
      const paid = await Order.exists({
        isPaid: true,
        "shippingAddress.phone": { $regex: phoneRegex(rec.phone) },
        createdAt: { $gte: rec.createdAt },
      });
      if (paid) {
        rec.status = "converted";
        rec.convertedAt = new Date();
        await rec.save();
        converted += 1;
        continue;
      }

      // Claim before sending so overlapping cron runs never send twice
      const claimed = await AbandonedCheckout.findOneAndUpdate(
        { _id: rec._id, status: "open" },
        { $set: { status: "reminded", remindedAt: new Date() } },
      );
      if (!claimed) continue;

      try {
        await sendWhatsAppTemplate(config, {
          to: rec.phone,
          templateName: config.abandonedCheckout.templateName,
          language: config.abandonedCheckout.language,
          bodyParams: [
            (rec.name || "there").split(" ")[0],
            String(Math.round(rec.total || 0)),
            shopName,
          ],
          buttonUrlParam: String(rec._id),
        });
        sent += 1;
      } catch (err: any) {
        failed += 1;
        await AbandonedCheckout.findByIdAndUpdate(rec._id, {
          $set: { status: "failed", lastError: String(err.message).slice(0, 300) },
        });
      }
    }

    return NextResponse.json({ checked: due.length, sent, converted, failed });
  } catch (error: any) {
    console.error("[abandoned-checkout] sweep error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return handle(req);
}

export async function POST(req: Request) {
  return handle(req);
}
