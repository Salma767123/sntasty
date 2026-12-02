import { NextResponse } from "next/server";

// Looks up city (district) and state for an Indian 6-digit pincode (checkout auto-fill)
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ pin: string }> },
) {
  const { pin } = await params;
  if (!/^[1-9]\d{5}$/.test(pin)) {
    return NextResponse.json({ error: "Invalid pincode" }, { status: 400 });
  }

  try {
    const res = await fetch(`https://api.postalpincode.in/pincode/${pin}`, {
      next: { revalidate: 60 * 60 * 24 * 7 },
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json();
    const office = data?.[0]?.Status === "Success" ? data[0].PostOffice?.[0] : null;
    if (!office) {
      return NextResponse.json({ error: "Pincode not found" }, { status: 404 });
    }
    return NextResponse.json(
      { city: office.District || "", state: office.State || "" },
      { headers: { "Cache-Control": "public, s-maxage=604800" } },
    );
  } catch {
    return NextResponse.json({ error: "Lookup failed" }, { status: 502 });
  }
}
