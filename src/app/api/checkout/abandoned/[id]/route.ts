import { NextResponse } from "next/server";
import mongoose from "mongoose";
import connectDB from "@/lib/mongodb";
import AbandonedCheckout from "@/models/AbandonedCheckout";

// Items of a saved checkout — used by the WhatsApp reminder's "Complete order" link
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  await connectDB();
  const rec: any = await AbandonedCheckout.findById(id).select("items").lean();
  if (!rec) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ items: rec.items || [] });
}
