/**
 * Runs once per paid order (each step claims its own flag atomically, so retries
 * from the webhook / callback / reconcile cron never send twice).
 *  - Meta Conversions API Purchase (same event_id as the browser pixel Purchase)
 *  - WhatsApp order confirmation
 *  - Marks this customer's abandoned checkout as converted (no reminder after paying)
 */
import Order from "@/models/Order";
import Settings from "@/models/Settings";
import AbandonedCheckout from "@/models/AbandonedCheckout";
import { getCapiConfig, sendCapiEvent } from "@/lib/meta-capi";
import { getWhatsAppConfig, sendWhatsAppTemplate } from "@/lib/whatsapp";
import { normalizePhone } from "@/lib/order-contact";

async function claimFlag(orderId: string, flag: "metaPurchaseSent" | "whatsappConfirmationSent") {
  const prev = await Order.findOneAndUpdate(
    { _id: orderId, isPaid: true, [flag]: { $ne: true } },
    { $set: { [flag]: true } },
    { new: false },
  );
  return !!prev;
}

async function releaseFlag(orderId: string, flag: "metaPurchaseSent" | "whatsappConfirmationSent") {
  await Order.findByIdAndUpdate(orderId, { $set: { [flag]: false } });
}

async function sendMetaPurchase(orderId: string) {
  const config = await getCapiConfig();
  if (!config) return;
  if (!(await claimFlag(orderId, "metaPurchaseSent"))) return;
  try {
    const order: any = await Order.findById(orderId).lean();
    const addr = order.shippingAddress || {};
    const t = order.metaTracking || {};
    await sendCapiEvent(config, {
      eventName: "Purchase",
      eventId: order.metaEventId || `purchase_${order._id}`,
      eventSourceUrl: t.sourceUrl,
      eventTime: Math.floor(new Date(order.paidAt || Date.now()).getTime() / 1000),
      userData: {
        email: addr.email,
        phone: addr.phone,
        name: addr.fullName,
        city: addr.city,
        state: addr.state,
        pincode: addr.pincode,
        ip: t.ip,
        userAgent: t.userAgent,
        fbp: t.fbp,
        fbc: t.fbc,
      },
      customData: {
        value: order.totalPrice,
        currency: "INR",
        content_type: "product",
        content_ids: (order.orderItems || []).map((i: any) => String(i.product)),
        num_items: (order.orderItems || []).reduce((n: number, i: any) => n + (i.qty || 0), 0),
        order_id: String(order._id),
      },
    });
  } catch (err: any) {
    console.error(`[order-notifications] CAPI Purchase failed for ${orderId}:`, err.message);
    await releaseFlag(orderId, "metaPurchaseSent");
  }
}

async function sendWhatsAppOrderConfirmation(orderId: string) {
  const config = await getWhatsAppConfig();
  if (!config || !config.orderConfirmation.enabled) return;
  const optedIn = await Order.exists({ _id: orderId, whatsappOptIn: true });
  if (!optedIn) return;
  if (!(await claimFlag(orderId, "whatsappConfirmationSent"))) return;
  try {
    const [order, settings]: any[] = await Promise.all([
      Order.findById(orderId).lean(),
      Settings.findOne().select("shopName").lean(),
    ]);
    const addr = order.shippingAddress || {};
    await sendWhatsAppTemplate(config, {
      to: addr.phone,
      templateName: config.orderConfirmation.templateName,
      language: config.orderConfirmation.language,
      bodyParams: [
        (addr.fullName || "there").split(" ")[0],
        `#${String(order._id).slice(-6).toUpperCase()}`,
        settings?.shopName || "Sai Nandhini Tasty World",
        String(Math.round(order.totalPrice)),
      ],
      buttonUrlParam: String(order._id),
    });
  } catch (err: any) {
    console.error(`[order-notifications] WhatsApp confirmation failed for ${orderId}:`, err.message);
    await releaseFlag(orderId, "whatsappConfirmationSent");
  }
}

async function markAbandonedConverted(orderId: string) {
  const order: any = await Order.findById(orderId).select("shippingAddress.phone").lean();
  const phone = normalizePhone(order?.shippingAddress?.phone);
  if (phone.length !== 10) return;
  await AbandonedCheckout.updateMany(
    { phone, status: { $in: ["open", "reminded", "failed"] } },
    { $set: { status: "converted", convertedAt: new Date() } },
  );
}

export async function sendPostPaymentNotifications(orderId: string): Promise<void> {
  await Promise.allSettled([
    sendMetaPurchase(orderId),
    sendWhatsAppOrderConfirmation(orderId),
    markAbandonedConverted(orderId),
  ]);
}
