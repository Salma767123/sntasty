import { NextResponse } from "next/server";
import crypto from "crypto";
import connectDB from "@/lib/mongodb";
import Order from "@/models/Order";
import Settings from "@/models/Settings";
import { decryptPassword } from "@/lib/encryption";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { invalidateCache, CACHE_KEYS } from "@/lib/cache";
import User from "@/models/User";
import {
  decrementOrderStock,
  applyCouponUsage,
  claimInvoiceEmail,
  sendOrderEmails,
  releaseInvoiceEmailClaim,
} from "@/lib/payment-finalize";
import { getRequestTracking } from "@/lib/meta-capi";

// Helper: get decrypted payment config from DB (exact ref repo pattern)
async function getDecryptedPaymentConfig() {
  const config = await Settings.findOne();
  if (!config?.payment?.razorpayKeyId) return null;

  return {
    keyId: config.payment.razorpayKeyId,
    keySecret: config.payment.razorpayKeySecret
      ? decryptPassword(config.payment.razorpayKeySecret)
      : null,
    webhookSecret: config.payment.razorpayWebhookSecret
      ? decryptPassword(config.payment.razorpayWebhookSecret)
      : null,
  };
}

export async function POST(req: Request) {
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      orderData,
    } = await req.json();

    if (
      !razorpay_order_id ||
      !razorpay_payment_id ||
      !razorpay_signature ||
      !orderData
    ) {
      return NextResponse.json(
        { error: "Missing payment verification or order details" },
        { status: 400 },
      );
    }

    const session = await auth.api.getSession({
      headers: await headers(),
    });

    await connectDB();

    // Get decrypted config (exact ref repo pattern)
    const paymentConfig = await getDecryptedPaymentConfig();
    const key_secret =
      paymentConfig?.keySecret || process.env.RAZORPAY_KEY_SECRET;

    if (!key_secret) {
      console.error("RAZORPAY_KEY_SECRET is missing");
      return NextResponse.json(
        { error: "Payment config missing" },
        { status: 500 },
      );
    }

    // Verify payment signature
    const generated_signature = crypto
      .createHmac("sha256", key_secret)
      .update(razorpay_order_id + "|" + razorpay_payment_id)
      .digest("hex");

    if (generated_signature !== razorpay_signature) {
      return NextResponse.json(
        { success: false, error: "Invalid payment signature" },
        { status: 400 },
      );
    }

    // Idempotency guard: the Razorpay checkout handler callback can fire more than once
    // for the same payment (double-click, browser back/forward replay, SDK retry). If an
    // order for this payment already exists, return it instead of creating a duplicate
    // (which would otherwise double-fire stock decrement, emails, and Meta Purchase events).
    const existingOrder = await Order.findOne({
      "paymentResult.id": razorpay_payment_id,
    });
    if (existingOrder) {
      return NextResponse.json({
        success: true,
        message: "Payment already verified and order created",
        orderId: existingOrder._id,
      });
    }

    // Signature valid — now create the order in the database
    const {
      orderItems,
      shippingAddress,
      paymentMethod,
      itemsPrice,
      taxPrice,
      shippingPrice,
      discountPrice,
      totalPrice,
      couponCode,
      discount,
      customerId,
      totalWeight,
      metaEventId,
      whatsappOptIn,
    } = orderData;

    if (!orderItems || orderItems.length === 0) {
      return NextResponse.json({ error: "No order items" }, { status: 400 });
    }

    let userId = session?.user?.id || null;

    // Allow admins to create orders for other customers
    if (customerId && session && (session.user as any).role === "admin") {
      userId = customerId;
    }

    if (userId === "admin-fallback" && session && (session.user as any).role === "admin") {
      const adminUser = await User.findOne({ role: "admin" });
      if (adminUser) userId = adminUser._id.toString();
      else
        return NextResponse.json(
          { error: "No valid admin user found" },
          { status: 400 },
        );
    }

    const order = new Order({
      orderItems: orderItems.map((x: any) => ({
        ...x,
        product: x.productId,
        _id: undefined,
      })),
      user: userId,
      shippingAddress,
      paymentMethod,
      itemsPrice,
      taxPrice,
      shippingPrice,
      discountPrice,
      couponCode: couponCode || null,
      discount: discount || 0,
      totalPrice,
      totalWeight: totalWeight || 0,
      metaEventId: typeof metaEventId === "string" ? metaEventId.slice(0, 100) : undefined,
      metaTracking: getRequestTracking(req),
      whatsappOptIn: whatsappOptIn === true,
      status: "Pending",
      isPaid: true,
      paidAt: new Date(),
      paymentResult: {
        id: razorpay_payment_id,
        status: "completed",
        email_address: "",
      },
    });

    const createdOrder = await order.save();
    console.log(`✅ Payment verified & order created: ${createdOrder._id}`);

    // Decrement stock + apply coupon usage (atomic, idempotent)
    await Promise.allSettled([
      decrementOrderStock(String(createdOrder._id)),
      applyCouponUsage(String(createdOrder._id)),
    ]);

    // Check if webhook is configured (ref repo pattern)
    const hasWebhook =
      paymentConfig?.webhookSecret &&
      paymentConfig.webhookSecret.trim() !== "";

    if (hasWebhook) {
      console.log(
        `✅ Order ${createdOrder._id} created. Webhook will handle invoice email.`,
      );
    } else {
      // No webhook — send email asynchronously (fire and forget)
      console.log(
        `⚠️ No webhook configured. Sending invoice email for order ${createdOrder._id}...`,
      );

      (async () => {
        const claimed = await claimInvoiceEmail(String(createdOrder._id));
        if (!claimed) return;
        try {
          await sendOrderEmails(String(createdOrder._id));
          console.log(`✅ Invoice & email sent for order ${createdOrder._id}`);
        } catch (emailError) {
          console.error("❌ Failed to send order confirmation email:", emailError);
          await releaseInvoiceEmailClaim(String(createdOrder._id));
        }
      })();
    }

    invalidateCache(CACHE_KEYS.PRODUCTS, CACHE_KEYS.FEATURED, CACHE_KEYS.PRODUCT_SLUG);
    revalidatePath("/orders");

    return NextResponse.json({
      success: true,
      message: "Payment verified and order created",
      orderId: createdOrder._id,
    });
  } catch (error: any) {
    // Duplicate key on paymentResult.id means another concurrent call already created
    // the order for this payment (the findOne check above isn't itself atomic) — treat
    // as success rather than a failure, and avoid double-running side effects.
    if (error?.code === 11000) {
      const existing = await Order.findOne({
        "paymentResult.id": error?.keyValue?.["paymentResult.id"],
      }).catch(() => null);
      if (existing) {
        return NextResponse.json({
          success: true,
          message: "Payment already verified and order created",
          orderId: existing._id,
        });
      }
    }
    console.error("Payment Verification Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
