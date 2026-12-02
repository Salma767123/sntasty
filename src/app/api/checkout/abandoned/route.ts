import { NextResponse } from "next/server";
import mongoose from "mongoose";
import connectDB from "@/lib/mongodb";
import AbandonedCheckout from "@/models/AbandonedCheckout";
import { normalizePhone } from "@/lib/order-contact";

// Saves an in-progress checkout (only after the customer opts in to WhatsApp updates)
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const phone = normalizePhone(body.phone);
    if (!/^[6-9]\d{9}$/.test(phone)) {
      return NextResponse.json({ error: "Invalid phone" }, { status: 400 });
    }
    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 50) {
      return NextResponse.json({ error: "Invalid items" }, { status: 400 });
    }

    const items = body.items
      .map((i: any) => ({
        productId: String(i.productId || "").slice(0, 40),
        name: String(i.name || "").slice(0, 200),
        price: Number(i.price) || 0,
        qty: Math.max(1, Math.min(99, Number(i.qty) || 1)),
        uom: i.uom ? String(i.uom).slice(0, 40) : undefined,
        image: i.image ? String(i.image).slice(0, 500) : undefined,
      }))
      .filter((i: any) => i.productId && i.name);

    const update = {
      phone,
      name: String(body.name || "").slice(0, 100),
      email: String(body.email || "").slice(0, 200),
      items,
      total: Number(body.total) || 0,
      consent: body.consent === true,
      lastSeenAt: new Date(),
    };

    await connectDB();

    // Update this browser's open record; a paid/reminded one starts fresh
    if (body.id && mongoose.isValidObjectId(body.id)) {
      const existing = await AbandonedCheckout.findOneAndUpdate(
        { _id: body.id, status: "open" },
        { $set: update },
        { new: true },
      );
      if (existing) return NextResponse.json({ id: String(existing._id) });
    }

    if (!update.consent) return NextResponse.json({ id: null });
    const created = await AbandonedCheckout.create(update);
    return NextResponse.json({ id: String(created._id) });
  } catch (error: any) {
    console.error("[abandoned-checkout] save failed:", error.message);
    return NextResponse.json({ error: "Failed to save" }, { status: 500 });
  }
}
