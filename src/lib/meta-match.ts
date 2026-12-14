/**
 * Customer details for Meta matching, normalised once so the browser pixel (Advanced
 * Matching) and the Conversions API hash exactly the same values.
 */
import { toInternationalPhone } from "@/lib/order-contact";

export interface MatchInput {
  email?: string;
  phone?: string;
  name?: string;
  city?: string;
  state?: string;
  pincode?: string;
}

const STATE_CODES: Record<string, string> = {
  "andhra pradesh": "ap",
  "arunachal pradesh": "ar",
  assam: "as",
  bihar: "br",
  chhattisgarh: "cg",
  goa: "ga",
  gujarat: "gj",
  haryana: "hr",
  "himachal pradesh": "hp",
  jharkhand: "jh",
  karnataka: "ka",
  kerala: "kl",
  "madhya pradesh": "mp",
  maharashtra: "mh",
  manipur: "mn",
  meghalaya: "ml",
  mizoram: "mz",
  nagaland: "nl",
  odisha: "od",
  punjab: "pb",
  rajasthan: "rj",
  sikkim: "sk",
  "tamil nadu": "tn",
  telangana: "ts",
  tripura: "tr",
  "uttar pradesh": "up",
  uttarakhand: "uk",
  "west bengal": "wb",
  "andaman and nicobar islands": "an",
  chandigarh: "ch",
  "dadra and nagar haveli and daman and diu": "dh",
  delhi: "dl",
  "jammu and kashmir": "jk",
  ladakh: "la",
  lakshadweep: "ld",
  puducherry: "py",
};

const clean = (v: unknown) => String(v || "").trim().toLowerCase();

// Meta's parameter names (em, ph, fn, ...) with normalised, unhashed values
export function normalizeMatch(u: MatchInput): Record<string, string> {
  const out: Record<string, string> = { country: "in" };

  const email = clean(u.email);
  if (email) out.em = email;

  const phone = toInternationalPhone(u.phone);
  if (phone) out.ph = phone;

  const [first, ...rest] = clean(u.name).split(/\s+/);
  if (first) out.fn = first;
  if (rest.length) out.ln = rest.join(" ");

  const city = clean(u.city).replace(/[\s\d().,-]/g, "");
  if (city) out.ct = city;

  const state = clean(u.state);
  if (state) out.st = STATE_CODES[state] || state.replace(/[\s\d().,-]/g, "");

  const pincode = clean(u.pincode).replace(/\s/g, "");
  if (pincode) out.zp = pincode;

  return out;
}
