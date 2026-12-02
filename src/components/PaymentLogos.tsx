import { ShieldCheck } from "lucide-react";

const METHODS = ["UPI", "GPay", "PhonePe", "Paytm", "Cards", "Net Banking"];

// Accepted online payment methods (online payment only — no Cash on Delivery)
export default function PaymentLogos({ className = "" }: { className?: string }) {
  return (
    <div className={`space-y-2 ${className}`}>
      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500">
        <ShieldCheck size={13} className="text-green-600" />
        Secure online payment
      </p>
      <div className="flex flex-wrap gap-1.5">
        {METHODS.map((m) => (
          <span
            key={m}
            className="text-[10px] font-bold text-gray-600 bg-white border border-gray-200 rounded-md px-2 py-1"
          >
            {m}
          </span>
        ))}
      </div>
    </div>
  );
}
