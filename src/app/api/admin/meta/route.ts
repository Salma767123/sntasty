import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import connectDB from "@/lib/mongodb";
import Settings from "@/models/Settings";
import {
  createWhatsAppTemplates,
  getWhatsAppConfig,
  getWhatsAppTemplateStatus,
  sendWhatsAppTemplate,
  testWhatsAppConnection,
} from "@/lib/whatsapp";
import { decryptPassword } from "@/lib/encryption";
import { META_GRAPH_BASE } from "@/lib/meta-graph";

// Admin actions for Settings → Meta Business. Uses the SAVED settings (save first).
export async function POST(req: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || (session.user as any).role !== "admin") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { action, to } = await req.json();

    if (action === "test-capi") {
      await connectDB();
      const s: any = await Settings.findOne().select("metaCapi").lean();
      const c = s?.metaCapi;
      const token = c?.accessToken ? decryptPassword(c.accessToken) : "";
      if (!c?.pixelId || !token) {
        return NextResponse.json(
          { error: "Save the Pixel ID and Conversions API access token first" },
          { status: 400 },
        );
      }
      const res = await fetch(
        `${META_GRAPH_BASE}/v23.0/${encodeURIComponent(c.pixelId)}?fields=id,name&access_token=${encodeURIComponent(token)}`,
        { signal: AbortSignal.timeout(10000) },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return NextResponse.json(
          { error: data?.error?.message || "Could not reach Meta" },
          { status: 400 },
        );
      }
      return NextResponse.json({ ok: true, pixel: { id: data.id, name: data.name } });
    }

    const config = await getWhatsAppConfig({ requireEnabled: false });
    if (!config) {
      return NextResponse.json(
        { error: "Save the Phone Number ID and access token first" },
        { status: 400 },
      );
    }

    if (action === "test-whatsapp") {
      return NextResponse.json({ ok: true, phone: await testWhatsAppConnection(config) });
    }

    if (action === "create-templates" || action === "template-status") {
      if (action === "template-status") {
        return NextResponse.json({ ok: true, templates: await getWhatsAppTemplateStatus(config) });
      }
      await connectDB();
      const s: any = await Settings.findOne().select("shopName").lean();
      const siteUrl =
        process.env.NEXT_PUBLIC_APP_URL || req.headers.get("origin") || "https://sntasty.com";
      const results = await createWhatsAppTemplates(
        config,
        siteUrl,
        s?.shopName || "Sai Nandhini Tasty World",
      );
      return NextResponse.json({ ok: results.every((r) => r.ok), results });
    }

    if (action === "send-test") {
      await connectDB();
      const s: any = await Settings.findOne().select("shopName").lean();
      const messageId = await sendWhatsAppTemplate(config, {
        to,
        templateName: config.abandonedCheckout.templateName,
        language: config.abandonedCheckout.language,
        bodyParams: ["Test", "299", s?.shopName || "Sai Nandhini Tasty World"],
        buttonUrlParam: "test",
      });
      return NextResponse.json({ ok: true, messageId });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}
