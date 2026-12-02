"use client";

import React, { createContext, useContext, useState, useEffect, useRef, useMemo, useCallback } from "react";
import toast from "react-hot-toast";
import { authClient } from "@/lib/auth-client";
import { trackPixel } from "@/lib/fbpixel";

const BUY_NOW_KEY = "sn_buy_now_item";

interface CartItem {
  _id: string;
  name: string;
  price: number;
  image: string;
  qty: number;
  uom?: string;
}

interface CartContextType {
  cartItems: CartItem[];
  addToCart: (product: any, qty: number) => void;
  removeFromCart: (id: string, uom?: string) => void;
  updateQty: (id: string, qty: number, uom?: string) => void;
  clearCart: () => void;
  replaceCart: (items: CartItem[]) => void;
  cartTotal: number;
  cartCount: number;
  buyNowItem: CartItem | null;
  setBuyNow: (product: any, qty: number) => boolean;
  clearBuyNow: () => void;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  // "Buy It Now" item — checked out on its own, never merged into the cart
  const [buyNowItem, setBuyNowItem] = useState<CartItem | null>(null);
  const isInitialLoad = useRef(true);
  const { data: session } = authClient.useSession();

  // Load cart from localStorage on mount
  useEffect(() => {
    const savedCart = localStorage.getItem("sai_nandhini_cart");
    if (savedCart) {
      try {
        setCartItems(JSON.parse(savedCart));
      } catch (err) {
        console.error("Failed to parse cart", err);
      }
    }
    try {
      const savedBuyNow = sessionStorage.getItem(BUY_NOW_KEY);
      if (savedBuyNow) setBuyNowItem(JSON.parse(savedBuyNow));
    } catch {}
    isInitialLoad.current = false;
  }, []);

  // Save cart to localStorage on change (but not on initial load)
  useEffect(() => {
    if (!isInitialLoad.current) {
      localStorage.setItem("sai_nandhini_cart", JSON.stringify(cartItems));
    }
  }, [cartItems]);

  const addToCart = useCallback((product: any, qty: number) => {
    if (session?.user?.role === "admin") {
      toast.error("Admin cannot make orders");
      return;
    }

    setCartItems((prev) => {
      const existing = prev.find(
        (item) => item._id === product._id && item.uom === product.uom,
      );
      if (existing) {
        return prev.map((item) =>
          item._id === product._id && item.uom === product.uom
            ? { ...item, qty: item.qty + qty }
            : item,
        );
      }
      return [
        ...prev,
        { ...product, qty, image: product.images?.[0] || product.image || "" },
      ];
    });

    toast.success(`${qty} item(s) added to cart!`);
    trackPixel("AddToCart", {
      content_ids: [product._id],
      content_name: product.name,
      content_type: "product",
      value: (Number(product.price) || 0) * qty,
      currency: "INR",
    });
  }, [session?.user?.role]);

  const setBuyNow = useCallback((product: any, qty: number) => {
    if (session?.user?.role === "admin") {
      toast.error("Admin cannot make orders");
      return false;
    }
    const item: CartItem = {
      ...product,
      qty,
      image: product.images?.[0] || product.image || "",
    };
    setBuyNowItem(item);
    try {
      sessionStorage.setItem(BUY_NOW_KEY, JSON.stringify(item));
    } catch {}
    return true;
  }, [session?.user?.role]);

  const clearBuyNow = useCallback(() => {
    setBuyNowItem(null);
    try {
      sessionStorage.removeItem(BUY_NOW_KEY);
    } catch {}
  }, []);

  const removeFromCart = useCallback((id: string, uom?: string) => {
    setCartItems((prev) =>
      prev.filter((item) => !(item._id === id && item.uom === uom)),
    );
  }, []);

  const updateQty = useCallback((id: string, qty: number, uom?: string) => {
    if (qty < 1) return;
    setCartItems((prev) =>
      prev.map((item) =>
        item._id === id && item.uom === uom ? { ...item, qty } : item,
      ),
    );
  }, []);

  const clearCart = useCallback(() => setCartItems([]), []);
  const replaceCart = useCallback((items: CartItem[]) => setCartItems(items), []);

  const cartTotal = useMemo(
    () => cartItems.reduce((acc, item) => acc + item.price * item.qty, 0),
    [cartItems],
  );
  const cartCount = useMemo(
    () => cartItems.reduce((acc, item) => acc + item.qty, 0),
    [cartItems],
  );

  const value = useMemo(
    () => ({
      cartItems,
      addToCart,
      removeFromCart,
      updateQty,
      clearCart,
      replaceCart,
      cartTotal,
      cartCount,
      buyNowItem,
      setBuyNow,
      clearBuyNow,
    }),
    [cartItems, addToCart, removeFromCart, updateQty, clearCart, replaceCart, cartTotal, cartCount, buyNowItem, setBuyNow, clearBuyNow],
  );

  return (
    <CartContext.Provider value={value}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);
  if (context === undefined) {
    throw new Error("useCart must be used within a CartProvider");
  }
  return context;
}
