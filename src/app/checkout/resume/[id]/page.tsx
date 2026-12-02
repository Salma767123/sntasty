"use client";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { useCart } from "@/context/CartContext";

// Opened from the WhatsApp reminder: restores the saved cart, then goes to checkout
export default function ResumeCheckoutPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const { replaceCart } = useCart();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/checkout/abandoned/${id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active) return;
        if (!d?.items?.length) {
          setFailed(true);
          return;
        }
        replaceCart(
          d.items.map((i: any) => ({
            _id: i.productId,
            name: i.name,
            price: i.price,
            qty: i.qty,
            uom: i.uom,
            image: i.image || "",
          })),
        );
        try {
          sessionStorage.setItem("sn_abandoned_id", id);
        } catch {}
        router.replace("/checkout");
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [id, replaceCart, router]);

  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 text-center">
      {failed ? (
        <>
          <p className="text-lg font-bold text-primary-dark">
            This cart link has expired.
          </p>
          <Link
            href="/shop"
            className="bg-primary text-white px-6 py-3 rounded-xl font-bold text-sm"
          >
            Continue Shopping
          </Link>
        </>
      ) : (
        <>
          <Loader2 className="animate-spin text-primary" size={32} />
          <p className="text-sm text-gray-500">Restoring your cart…</p>
        </>
      )}
    </main>
  );
}
