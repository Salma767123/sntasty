import { NextResponse } from "next/server";
import { getShippingRatesData, getUomWeightsData } from "@/lib/admin-data";

// Public: shipping slabs + UOM weights, so product page and cart can show shipping before checkout
export async function GET() {
  try {
    const [rates, uomWeights] = await Promise.all([
      getShippingRatesData(),
      getUomWeightsData(),
    ]);
    const publicRates = (rates || []).map((r: any) => ({
      location: r.location,
      rate: r.rate,
      weightSlabs: r.weightSlabs,
      extraPerHalfKgRate: r.extraPerHalfKgRate,
      estimatedDelivery: r.estimatedDelivery,
    }));
    return NextResponse.json(
      { rates: publicRates, uomWeights },
      {
        headers: {
          "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
        },
      },
    );
  } catch (error: any) {
    return NextResponse.json(
      { error: "Failed to fetch shipping rates" },
      { status: 500 },
    );
  }
}
