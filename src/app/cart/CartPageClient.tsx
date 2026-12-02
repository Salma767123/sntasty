"use client";

import Image from "next/image";
import Link from "next/link";
import { Minus, Plus, Trash2, ShoppingBag, ArrowRight } from "lucide-react";
import { useCart } from "@/context/CartContext";
import ShippingEstimate from "@/components/ShippingEstimate";
import PaymentLogos from "@/components/PaymentLogos";

export default function CartPageClient() {
  const { cartItems, removeFromCart, updateQty, cartTotal } = useCart();

  if (cartItems.length === 0) {
    return (
      <div className="text-center space-y-6 py-20">
        <div className="w-20 h-20 bg-gray-50 rounded-full flex items-center justify-center text-gray-300 mx-auto">
          <ShoppingBag size={40} />
        </div>
        <h1 className="text-3xl font-serif font-bold text-primary-dark">
          Your cart is empty
        </h1>
        <Link
          href="/shop"
          className="inline-flex items-center gap-2 bg-primary text-white px-8 py-3 rounded-xl font-bold text-sm hover:bg-primary-dark transition-colors"
        >
          Shop Now <ArrowRight size={16} />
        </Link>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
      <div className="lg:col-span-2 space-y-4">
        <h1 className="text-3xl font-serif font-bold text-primary-dark mb-2">
          Your Cart
        </h1>
        {cartItems.map((item) => (
          <div
            key={`${item._id}-${item.uom}`}
            className="flex gap-4 bg-white border border-gray-200 rounded-2xl p-4"
          >
            <div className="relative w-20 h-20 rounded-xl overflow-hidden bg-gray-50 flex-shrink-0">
              {item.image && (
                <Image
                  src={item.image}
                  alt={item.name}
                  fill
                  sizes="80px"
                  className="object-cover"
                />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold text-primary-dark truncate">
                    {item.name}
                  </p>
                  {item.uom && (
                    <p className="text-xs text-gray-500">{item.uom}</p>
                  )}
                </div>
                <button
                  onClick={() => removeFromCart(item._id, item.uom)}
                  className="text-gray-400 hover:text-red-500 transition-colors"
                  aria-label="Remove item"
                >
                  <Trash2 size={16} />
                </button>
              </div>
              <div className="flex justify-between items-center mt-3">
                <div className="flex items-center gap-3 bg-gray-100 px-3 py-1.5 rounded-lg">
                  <button
                    onClick={() => updateQty(item._id, item.qty - 1, item.uom)}
                    className="text-gray-600"
                    aria-label="Decrease quantity"
                  >
                    <Minus size={14} />
                  </button>
                  <span className="font-bold text-sm w-5 text-center">
                    {item.qty}
                  </span>
                  <button
                    onClick={() => updateQty(item._id, item.qty + 1, item.uom)}
                    className="text-gray-600"
                    aria-label="Increase quantity"
                  >
                    <Plus size={14} />
                  </button>
                </div>
                <p className="font-bold text-primary-dark">
                  ₹{(item.price * item.qty).toLocaleString()}
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>

      <aside className="bg-white border border-gray-200 rounded-2xl p-6 h-fit space-y-4">
        <div className="flex justify-between text-sm">
          <span className="text-gray-600">Subtotal</span>
          <span className="font-bold text-primary-dark">
            ₹{cartTotal.toLocaleString()}
          </span>
        </div>
        <ShippingEstimate items={cartItems} />
        <Link
          href="/checkout"
          className="w-full bg-gradient-to-r from-primary to-primary-dark text-white py-4 rounded-xl font-bold text-sm flex items-center justify-center gap-2 shadow-lg"
        >
          Proceed to Checkout <ArrowRight size={18} />
        </Link>
        <PaymentLogos />
      </aside>
    </div>
  );
}
