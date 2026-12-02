/**
 * WhatsApp Cloud API (Meta Business) — credentials are entered by the admin in
 * Settings → Meta Business. Used for order confirmations and abandoned-checkout reminders.
 */
import connectDB from "@/lib/mongodb";
import Settings from "@/models/Settings";
import { decryptPassword } from "@/lib/encryption";
import { toInternationalPhone } from "@/lib/order-contact";
import { META_GRAPH_BASE } from "@/lib/meta-graph";

export interface WhatsAppConfig {
  businessAccountId: string;
  phoneNumberId: string;
  accessToken: string;
  graphVersion: string;
  orderConfirmation: { enabled: boolean; templateName: string; language: string };
  abandonedCheckout: {
    enabled: boolean;
    templateName: string;
    language: string;
    delayMinutes: number;
  };
}

// Returns the config only when WhatsApp is switched on and fully configured
export async function getWhatsAppConfig(
  { requireEnabled = true } = {},
): Promise<WhatsAppConfig | null> {
  await connectDB();
  const settings: any = await Settings.findOne().select("whatsapp").lean();
  const w = settings?.whatsapp;
  if (!w) return null;
  if (requireEnabled && !w.enabled) return null;
  const accessToken = w.accessToken ? decryptPassword(w.accessToken) : "";
  if (!w.phoneNumberId || !accessToken) return null;
  return {
    businessAccountId: w.businessAccountId || "",
    phoneNumberId: w.phoneNumberId,
    accessToken,
    graphVersion: w.graphVersion || "v23.0",
    orderConfirmation: {
      enabled: w.orderConfirmation?.enabled !== false,
      templateName: w.orderConfirmation?.templateName || "sn_order_confirmation",
      language: w.orderConfirmation?.language || "en",
    },
    abandonedCheckout: {
      enabled: w.abandonedCheckout?.enabled !== false,
      templateName: w.abandonedCheckout?.templateName || "sn_checkout_reminder",
      language: w.abandonedCheckout?.language || "en",
      delayMinutes: Number(w.abandonedCheckout?.delayMinutes) || 60,
    },
  };
}

async function graph(
  config: Pick<WhatsAppConfig, "accessToken" | "graphVersion">,
  path: string,
  init: { method?: string; body?: any } = {},
) {
  const res = await fetch(
    `${META_GRAPH_BASE}/${config.graphVersion}/${path}`,
    {
      method: init.method || "GET",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json",
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(15000),
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Meta API error (${res.status})`);
  }
  return data;
}

export async function testWhatsAppConnection(config: WhatsAppConfig) {
  const phone = await graph(
    config,
    `${config.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`,
  );
  return {
    displayPhoneNumber: phone.display_phone_number,
    verifiedName: phone.verified_name,
    qualityRating: phone.quality_rating,
  };
}

export async function sendWhatsAppTemplate(
  config: WhatsAppConfig,
  {
    to,
    templateName,
    language,
    bodyParams,
    buttonUrlParam,
  }: {
    to: string;
    templateName: string;
    language: string;
    bodyParams: string[];
    buttonUrlParam?: string;
  },
) {
  const phone = toInternationalPhone(to);
  if (!phone) throw new Error("Invalid phone number");

  const components: any[] = [
    {
      type: "body",
      parameters: bodyParams.map((text) => ({ type: "text", text })),
    },
  ];
  if (buttonUrlParam) {
    components.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [{ type: "text", text: buttonUrlParam }],
    });
  }

  const data = await graph(config, `${config.phoneNumberId}/messages`, {
    method: "POST",
    body: {
      messaging_product: "whatsapp",
      to: phone,
      type: "template",
      template: { name: templateName, language: { code: language }, components },
    },
  });
  return data?.messages?.[0]?.id as string | undefined;
}

/**
 * Message templates this site sends. They are submitted to Meta from the admin panel
 * ("Create templates") and must be approved by Meta before messages can go out.
 * Body variables, in order:
 *  - Order confirmation: {{1}} name, {{2}} order no., {{3}} shop name, {{4}} total
 *  - Checkout reminder:  {{1}} name, {{2}} cart total, {{3}} shop name
 */
export function buildTemplateDefinitions(
  config: WhatsAppConfig,
  siteUrl: string,
  shopName: string,
) {
  const base = siteUrl.replace(/\/$/, "");
  return [
    {
      key: "orderConfirmation",
      name: config.orderConfirmation.templateName,
      language: config.orderConfirmation.language,
      category: "UTILITY",
      components: [
        {
          type: "BODY",
          text: "Hi {{1}}, thank you for your order {{2}} at {{3}}! We have received your payment of ₹{{4}}. We will message you when your order ships.",
          example: { body_text: [["Priya", "#A1B2C3", shopName, "598"]] },
        },
        {
          type: "BUTTONS",
          buttons: [
            {
              type: "URL",
              text: "Track order",
              url: `${base}/track/{{1}}`,
              example: [`${base}/track/6650f1a2b3c4d5e6f7a8b9c0`],
            },
          ],
        },
      ],
    },
    {
      key: "abandonedCheckout",
      name: config.abandonedCheckout.templateName,
      language: config.abandonedCheckout.language,
      category: "MARKETING",
      components: [
        {
          type: "BODY",
          text: "Hi {{1}}, you left items worth ₹{{2}} in your cart at {{3}}. Tap below to complete your order — your cart is saved.",
          example: { body_text: [["Priya", "598", shopName]] },
        },
        {
          type: "BUTTONS",
          buttons: [
            {
              type: "URL",
              text: "Complete order",
              url: `${base}/checkout/resume/{{1}}`,
              example: [`${base}/checkout/resume/6650f1a2b3c4d5e6f7a8b9c0`],
            },
          ],
        },
      ],
    },
  ];
}

export async function createWhatsAppTemplates(
  config: WhatsAppConfig,
  siteUrl: string,
  shopName: string,
) {
  if (!config.businessAccountId) {
    throw new Error("WhatsApp Business Account ID is required to create templates");
  }
  const results: { name: string; ok: boolean; status?: string; error?: string }[] = [];
  for (const t of buildTemplateDefinitions(config, siteUrl, shopName)) {
    try {
      const data = await graph(config, `${config.businessAccountId}/message_templates`, {
        method: "POST",
        body: {
          name: t.name,
          language: t.language,
          category: t.category,
          components: t.components,
        },
      });
      results.push({ name: t.name, ok: true, status: data?.status });
    } catch (e: any) {
      results.push({ name: t.name, ok: false, error: e.message });
    }
  }
  return results;
}

export async function getWhatsAppTemplateStatus(config: WhatsAppConfig) {
  if (!config.businessAccountId) {
    throw new Error("WhatsApp Business Account ID is required");
  }
  const names = [
    config.orderConfirmation.templateName,
    config.abandonedCheckout.templateName,
  ];
  const statuses: { name: string; status: string; language?: string }[] = [];
  for (const name of names) {
    const data = await graph(
      config,
      `${config.businessAccountId}/message_templates?name=${encodeURIComponent(name)}&fields=name,status,language`,
    );
    const match = (data?.data || []).find((t: any) => t.name === name);
    statuses.push({
      name,
      status: match?.status || "NOT_CREATED",
      language: match?.language,
    });
  }
  return statuses;
}
