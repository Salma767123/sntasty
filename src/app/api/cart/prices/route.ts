import { NextResponse } from "next/server";
import mongoose from "mongoose";
import connectDB from "@/lib/mongodb";
import Product from "@/models/Product";

// Current price for each cart line (productId + uom). price is null when the product
// or that pack size is no longer sold. Used by checkout to refresh saved/old carts.
export async function POST(req: Request) {
  try {
    const { items } = await req.json();
    if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
      return NextResponse.json({ error: "Invalid items" }, { status: 400 });
    }

    const ids = [
      ...new Set(
        items
          .map((i: any) => String(i?.productId || ""))
          .filter((id: string) => mongoose.isValidObjectId(id)),
      ),
    ];

    await connectDB();
    const products: any[] = await Product.find({ _id: { $in: ids }, isActive: true })
      .select("_id price variants")
      .lean();
    const byId = new Map(products.map((p) => [String(p._id), p]));

    const prices = items.map((i: any) => {
      const p = byId.get(String(i?.productId || ""));
      let price: number | null = null;
      if (p) {
        if (p.variants?.length) {
          const v = p.variants.find((v: any) => v.uom === i.uom);
          price = v ? Number(v.price) : null;
        } else {
          price = Number(p.price);
        }
      }
      return { productId: i?.productId, uom: i?.uom, price };
    });

    return NextResponse.json({ prices });
  } catch (error: any) {
    return NextResponse.json({ error: "Failed to load prices" }, { status: 500 });
  }
}
