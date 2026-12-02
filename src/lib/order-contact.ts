/**
 * Email is optional at checkout, so guests prove an order is theirs with either
 * the email or the phone number they ordered with.
 */

// Last 10 digits of an Indian mobile ("+91 98765-43210" -> "9876543210")
export function normalizePhone(phone: unknown): string {
  return String(phone || "").replace(/\D/g, "").slice(-10);
}

// MongoDB regex matching a stored phone however it was typed
// ("98765 43210", "+91-9876543210", ...) by its last 10 digits
export function phoneRegex(phone: unknown): string {
  return normalizePhone(phone).split("").join("\\D*") + "\\D*$";
}

// WhatsApp / Meta format: country code + number, digits only
export function toInternationalPhone(phone: unknown): string {
  const p = normalizePhone(phone);
  return p.length === 10 ? `91${p}` : "";
}

export function contactMatchesOrder(
  shippingAddress: { email?: string; phone?: string } | null | undefined,
  contact: string | null | undefined,
): boolean {
  const c = String(contact || "").trim().toLowerCase();
  if (!c || !shippingAddress) return false;
  if (c.includes("@")) {
    const email = String(shippingAddress.email || "").trim().toLowerCase();
    return !!email && email === c;
  }
  const phone = normalizePhone(c);
  return phone.length === 10 && normalizePhone(shippingAddress.phone) === phone;
}
