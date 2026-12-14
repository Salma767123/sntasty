"use client";

import { useState, useEffect, useRef } from "react";
import Image from "next/image";
import { authClient } from "@/lib/auth-client";
import { useRouter } from "next/navigation";
import Script from "next/script";
import Navbar from "@/components/Navbar";
import {
  MapPin,
  CreditCard,
  ChevronRight,
  CheckCircle2,
  ShieldCheck,
  Loader2,
  ArrowLeft,
  Check,
  User,
  Mail,
  Phone,
  Home,
  Building2,
  MapPinned,
  Ticket,
  Package,
  IndianRupee,
  ChevronDown,
  Plus,
  Trash2,
  Pencil,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import toast from "react-hot-toast";
import { useCart } from "@/context/CartContext";
import CouponInput from "@/components/CouponInput";
import Link from "next/link";
import { validateForm, checkoutSchema, FieldErrors } from "@/lib/validations";
import FormError from "@/components/FormError";
import {
  calcCartWeightGrams,
  calcShippingForWeight,
  findShippingRateForState,
} from "@/lib/shipping";
import {
  newEventId,
  saveMatchUser,
  savePendingPurchase,
  setPixelUser,
  trackPixel,
} from "@/lib/fbpixel";
import PaymentLogos from "@/components/PaymentLogos";

const CHECKOUT_MODE_KEY = "sn_checkout_mode";

const INDIAN_STATES = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Andaman and Nicobar Islands",
  "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Jammu and Kashmir",
  "Ladakh",
  "Lakshadweep",
  "Puducherry",
];

export default function CheckoutClient({
  initialSettings,
  initialShippingRates,
  initialCoupons,
  initialUomWeights,
}: {
  initialSettings: any;
  initialShippingRates?: any[];
  initialCoupons?: any[];
  initialUomWeights?: Record<string, number>;
}) {
  const { data: session, isPending: status } = authClient.useSession();
  const router = useRouter();
  const {
    cartItems: cartItemsAll,
    cartTotal: cartTotalAll,
    clearCart,
    replaceCart,
    buyNowItem,
    setBuyNow,
    clearBuyNow,
  } = useCart();
  // "Buy It Now" (?buynow=1) checks out only that item, leaving the cart untouched.
  // Resolved synchronously (lazy initializer, not a useEffect) so the InitiateCheckout
  // effect below never sees a stale "false" on its first run and fires with the whole
  // cart instead of just the buy-now item.
  const [isBuyNow] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("buynow") === "1",
  );
  const buyNowActive = isBuyNow && !!buyNowItem;
  const cartItems = buyNowActive ? [buyNowItem!] : cartItemsAll;
  const cartTotal = buyNowActive
    ? buyNowItem!.price * buyNowItem!.qty
    : cartTotalAll;
  const finishCheckout = () => (buyNowActive ? clearBuyNow() : clearCart());

  // Refresh saved carts (old browser cart, WhatsApp reminder link, Buy It Now) to
  // today's prices; drop items that are no longer sold.
  const priceSyncKey = useRef("");
  useEffect(() => {
    const lines = [...cartItemsAll, ...(buyNowItem ? [buyNowItem] : [])];
    const key = lines.map((i) => `${i._id}|${i.uom}|${i.price}`).join(",");
    if (!lines.length || key === priceSyncKey.current) return;
    priceSyncKey.current = key;

    fetch("/api/cart/prices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: lines.map((i) => ({ productId: i._id, uom: i.uom })),
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d?.prices) return;
        const priceOf = (i: { _id: string; uom?: string }) =>
          d.prices.find((p: any) => p.productId === i._id && p.uom === i.uom)?.price;

        let changed = false;
        let removed = 0;
        const fresh = cartItemsAll.flatMap((i) => {
          const price = priceOf(i);
          if (price === null) {
            removed += 1;
            return [];
          }
          if (typeof price === "number" && price !== i.price) {
            changed = true;
            return [{ ...i, price }];
          }
          return [i];
        });
        if (changed || removed) replaceCart(fresh);

        if (buyNowItem) {
          const price = priceOf(buyNowItem);
          if (price === null) {
            removed += 1;
            clearBuyNow();
          } else if (typeof price === "number" && price !== buyNowItem.price) {
            changed = true;
            setBuyNow({ ...buyNowItem, price }, buyNowItem.qty);
          }
        }

        if (removed) toast.error("Some items are no longer available and were removed.");
        else if (changed) toast("Prices in your cart were updated to today's prices.");
      })
      .catch(() => {});
  }, [cartItemsAll, buyNowItem, replaceCart, setBuyNow, clearBuyNow]);

  const [loading, setLoading] = useState(false);
  // Set the instant Pay is pressed; `loading` only turns on after the async checks
  const payLock = useRef(false);
  const [paymentMethod, setPaymentMethod] = useState("prepaid");
  const activeGateway: "razorpay" | "phonepe" | "both" =
    initialSettings?.payment?.activeGateway || "razorpay";
  const [selectedGateway, setSelectedGateway] = useState<"razorpay" | "phonepe">(
    activeGateway === "phonepe" ? "phonepe" : "razorpay",
  );
  const [showSummary, setShowSummary] = useState(false);

  const [address, setAddress] = useState({
    fullName: "",
    email: "",
    phone: "",
    street: "",
    city: "",
    pincode: "",
    state: "",
  });

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [pincodeLookup, setPincodeLookup] = useState(false);
  // Opt-in for WhatsApp order updates + a reminder if checkout isn't completed
  const [whatsappConsent, setWhatsappConsent] = useState(false);

  // Auto-fill city and state from a valid 6-digit pincode
  useEffect(() => {
    const pin = address.pincode.trim();
    if (!/^[1-9]\d{5}$/.test(pin)) return;
    let active = true;
    setPincodeLookup(true);
    fetch(`/api/pincode/${pin}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d) return;
        const state = INDIAN_STATES.find(
          (st) => st.toLowerCase() === String(d.state).toLowerCase(),
        );
        setAddress((prev) =>
          prev.pincode.trim() !== pin
            ? prev
            : {
                ...prev,
                city: prev.city || d.city || "",
                state: state || prev.state,
              },
        );
        setFieldErrors((prev) => ({ ...prev, city: "", state: "" }));
      })
      .catch(() => {})
      .finally(() => active && setPincodeLookup(false));
    return () => {
      active = false;
    };
  }, [address.pincode]);

  // Save the checkout (with consent) so an unpaid cart can get one WhatsApp reminder
  const abandonedSnapshot = JSON.stringify({
    consent: whatsappConsent,
    phone: address.phone,
    name: address.fullName,
    email: address.email,
    items: cartItems.map((i) => [i._id, i.uom, i.qty, i.price]),
  });
  useEffect(() => {
    const phone = address.phone.replace(/\D/g, "").slice(-10);
    let savedId: string | null = null;
    try {
      savedId = sessionStorage.getItem("sn_abandoned_id");
    } catch {}
    if (!/^[6-9]\d{9}$/.test(phone) || cartItems.length === 0) return;
    if (!whatsappConsent && !savedId) return;

    const timer = setTimeout(() => {
      fetch("/api/checkout/abandoned", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: savedId,
          phone,
          name: address.fullName,
          email: address.email,
          consent: whatsappConsent,
          total: itemsPrice,
          items: cartItems.map((i) => ({
            productId: i._id,
            name: i.name,
            price: i.price,
            qty: i.qty,
            uom: i.uom,
            image: i.image,
          })),
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.id) {
            try {
              sessionStorage.setItem("sn_abandoned_id", d.id);
            } catch {}
          }
        })
        .catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abandonedSnapshot]);

  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    type: string;
    value: number;
    discount: number;
    isFreeDelivery?: boolean;
    description?: string;
  } | null>(null);

  // Saved addresses
  const [savedAddresses, setSavedAddresses] = useState<any[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [saveAddress, setSaveAddress] = useState(true);
  const [addressLabel, setAddressLabel] = useState("Home");
  const [addressesLoaded, setAddressesLoaded] = useState(false);

  // Redirect admin users away from checkout — admins should not use the customer flow
  useEffect(() => {
    if (!status && session?.user && (session.user as any).role === "admin") {
      router.replace("/admin/dashboard");
    }
  }, [session, status, router]);

  // Fetch saved addresses and auto-fill defaults
  useEffect(() => {
    if (session?.user && (session.user as any).role !== "admin") {
      setAddress((prev) => ({
        ...prev,
        fullName: session.user?.name || "",
        email: session.user?.email || "",
      }));

      // Fetch saved addresses
      fetch("/api/user/addresses")
        .then((res) => res.json())
        .then((data) => {
          if (Array.isArray(data) && data.length > 0) {
            setSavedAddresses(data);
            // Auto-select default address or first one
            const defaultAddr = data.find((a: any) => a.isDefault) || data[0];
            selectAddress(defaultAddr);
          } else {
            setShowAddressForm(true);
          }
        })
        .catch(() => {
          setShowAddressForm(true);
        })
        .finally(() => setAddressesLoaded(true));
    } else {
      setShowAddressForm(true);
    }
  }, [session, status]);

  // Customer details sent (hashed) with the checkout events so Meta can match the buyer
  const matchUser = () => ({
    email: address.email,
    phone: address.phone,
    name: address.fullName,
    city: address.city,
    state: address.state,
    pincode: address.pincode,
  });

  // Fire InitiateCheckout once, after the cart has loaded. A logged-in customer's saved
  // address is waited for (3s at most) so the event can carry their details; a guest has
  // typed nothing yet, so theirs goes out without.
  const initiateCheckoutSent = useRef(false);
  const [matchWaitOver, setMatchWaitOver] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setMatchWaitOver(true), 3000);
    return () => clearTimeout(timer);
  }, []);
  const isCustomer = !!session?.user && (session.user as any).role !== "admin";
  const matchReady = matchWaitOver || (!status && (!isCustomer || addressesLoaded));
  useEffect(() => {
    if (initiateCheckoutSent.current || cartItems.length === 0 || !matchReady) return;
    initiateCheckoutSent.current = true;
    trackPixel(
      "InitiateCheckout",
      {
        content_ids: cartItems.map((item) => item._id),
        num_items: cartItems.reduce((n, item) => n + item.qty, 0),
        value: cartTotal,
        currency: "INR",
      },
      undefined,
      matchUser(),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartItems, cartTotal, matchReady]);

  const selectAddress = (addr: any) => {
    setSelectedAddressId(addr._id);
    setShowAddressForm(false);
    setAddress({
      fullName: addr.fullName,
      email: addr.email || session?.user?.email || "",
      phone: addr.phone,
      street: addr.street,
      city: addr.city,
      pincode: addr.pincode,
      state: addr.state,
    });
    setFieldErrors({});
  };

  const handleAddNewClick = () => {
    setSelectedAddressId(null);
    setEditingAddressId(null);
    setShowAddressForm(true);
    setAddress({
      fullName: session?.user?.name || "",
      email: session?.user?.email || "",
      phone: "",
      street: "",
      city: "",
      pincode: "",
      state: "",
    });
    setFieldErrors({});
  };

  const handleDeleteAddress = async (id: string) => {
    try {
      const res = await fetch(`/api/user/addresses?id=${id}`, { method: "DELETE" });
      const data = await res.json();
      if (Array.isArray(data)) {
        setSavedAddresses(data);
        if (selectedAddressId === id) {
          if (data.length > 0) {
            selectAddress(data[0]);
          } else {
            handleAddNewClick();
          }
        }
        toast.success("Address removed");
      }
    } catch {
      toast.error("Failed to remove address");
    }
  };

  const handleEditAddress = (addr: any) => {
    setEditingAddressId(addr._id);
    setSelectedAddressId(null);
    setShowAddressForm(true);
    setAddressLabel(addr.label || "Home");
    setAddress({
      fullName: addr.fullName,
      email: addr.email || session?.user?.email || "",
      phone: addr.phone,
      street: addr.street,
      city: addr.city,
      pincode: addr.pincode,
      state: addr.state,
    });
    setFieldErrors({});
  };

  const handleSaveEditedAddress = async () => {
    if (!editingAddressId) return;
    try {
      const res = await fetch("/api/user/addresses", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingAddressId,
          label: addressLabel,
          fullName: address.fullName,
          email: address.email,
          phone: address.phone,
          street: address.street,
          city: address.city,
          pincode: address.pincode,
          state: address.state,
        }),
      });
      const data = await res.json();
      if (Array.isArray(data)) {
        setSavedAddresses(data);
        const updated = data.find((a: any) => a._id === editingAddressId);
        if (updated) selectAddress(updated);
        setEditingAddressId(null);
        toast.success("Address updated");
      }
    } catch {
      toast.error("Failed to update address");
    }
  };

  const itemsPrice = cartTotal;

  // Total order weight (grams) = Σ(uom weight × qty)
  const totalWeight = calcCartWeightGrams(
    cartItems as any[],
    initialUomWeights || {},
  );

  // Find the matching shipping rate for a state (exact match first, then "Other States" fallback)
  const findShippingRate = () =>
    findShippingRateForState(initialShippingRates, address.state);

  // Get estimated delivery time for selected location
  const getEstimatedDelivery = () => {
    return findShippingRate()?.estimatedDelivery || null;
  };

  // Dynamic Shipping Price Logic — weight + location based
  const calculateShipping = () => {
    if (appliedCoupon?.isFreeDelivery) return 0;

    if (initialShippingRates && initialShippingRates.length > 0 && address.state) {
      const applicableRate = findShippingRate();
      if (!applicableRate) return null; // no rate for this state

      // Resolve charge for the order's total weight against the state's slabs
      return calcShippingForWeight(totalWeight, applicableRate);
    }

    return null;
  };

  const shippingPrice = calculateShipping();
  const discountAmount = appliedCoupon?.discount || 0;
  const estimatedDelivery = getEstimatedDelivery();

  // Check if shipping is available for selected location
  const isShippingAvailable = shippingPrice !== null;

  // Coupons customers can actually use — the "Available Coupons" box hides when empty
  const visibleCoupons = (initialCoupons || []).filter(
    (c) =>
      c.isActive &&
      c.displayInCheckout &&
      (!c.expiresAt || new Date(c.expiresAt) > new Date()) &&
      (c.usageLimit === undefined || (c.usedCount || 0) < c.usageLimit),
  );
  // Only block payment once a state is chosen and we can't ship there
  const deliveryBlocked = !!address.state && !isShippingAvailable;

  const totalPrice = Math.max(
    0,
    itemsPrice + (shippingPrice || 0) - discountAmount,
  );

  const applyCouponCode = async (code: string) => {
    if (!session?.user && !address.email.trim() && !address.phone.trim()) {
      toast.error("Please enter your phone number before applying a coupon.");
      return;
    }
    try {
      setLoading(true);
      const res = await fetch("/api/coupons/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: code.trim(),
          orderAmount: itemsPrice,
          guestEmail: !session?.user ? address.email : undefined,
          guestPhone: !session?.user ? address.phone : undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to apply coupon");
        return;
      }

      setAppliedCoupon({
        code: data.data.code,
        type: data.data.type,
        value: data.data.value,
        discount: data.data.discount,
        isFreeDelivery: data.data.isFreeDelivery,
        description: data.data.description,
      });
      toast.success("Coupon applied successfully!");
    } catch (err) {
      toast.error("Failed to apply coupon. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // One press = one payment attempt (one AddPaymentInfo, one gateway order)
  const makePayment = async () => {
    if (loading || payLock.current) return;
    payLock.current = true;
    try {
      await startPayment();
    } finally {
      payLock.current = false;
    }
  };

  const startPayment = async () => {
    const validation = validateForm(checkoutSchema, address);
    if (!validation.success) {
      setFieldErrors(validation.errors);
      toast.error("Please fix the errors in the delivery form.");
      return;
    }
    setFieldErrors({});

    // If guest, check if email belongs to a registered user
    if (!session?.user && address.email) {
      try {
        const checkRes = await fetch("/api/auth/check-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: address.email.trim() }),
        });
        const checkData = await checkRes.json();
        if (checkData.exists) {
          toast.error("You already have an account with this email. Please login for a better experience!", { duration: 5000 });
          router.push(`/login?callbackUrl=/checkout`);
          return;
        }
      } catch {
        // If check fails, allow guest checkout to continue
      }
    }

    // Check if shipping is available for selected location
    if (!isShippingAvailable) {
      toast.error(`Sorry, we don't deliver to ${address.state} yet. Please select a different state or contact us.`);
      return;
    }

    const contentIds = cartItems.map((item) => item._id);
    const customer = matchUser();
    await setPixelUser(customer);
    saveMatchUser(customer);
    trackPixel(
      "AddPaymentInfo",
      { content_ids: contentIds, value: totalPrice, currency: "INR" },
      newEventId("api"),
      customer,
    );
    // Read on /orders/success for the browser Purchase. Its event_id is
    // "purchase_<orderId>" — the same ID the server sends — so it is saved once the
    // order exists.
    const pendingPurchase = {
      value: totalPrice,
      contentIds,
      numItems: cartItems.reduce((n, item) => n + item.qty, 0),
    };
    try {
      localStorage.setItem(CHECKOUT_MODE_KEY, buyNowActive ? "buynow" : "cart");
    } catch {}

    setLoading(true);
    try {
      // Prepare order data (will be sent to server only after payment succeeds)
      const orderData = {
        orderItems: cartItems.map((item) => ({
          productId: item._id,
          name: item.name,
          qty: item.qty,
          image: item.image,
          price: item.price,
          uom: item.uom,
        })),
        shippingAddress: {
          fullName: address.fullName,
          email: address.email,
          phone: address.phone,
          address: address.street,
          city: address.city,
          pincode: address.pincode,
          state: address.state,
        },
        paymentMethod: selectedGateway === "phonepe" ? "PhonePe" : "Razorpay",
        itemsPrice,
        taxPrice: 0,
        shippingPrice,
        discountPrice: discountAmount,
        totalWeight,
        totalPrice,
        couponCode: appliedCoupon?.code || null,
        discount: discountAmount,
        whatsappOptIn: whatsappConsent,
      };

      // === PhonePe Flow ===
      if (selectedGateway === "phonepe") {
        try {
          const ppRes = await fetch("/api/payments/phonepe/initiate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ amount: totalPrice, orderData }),
          });
          const ppData = await ppRes.json();

          if (!ppRes.ok || !ppData.success || !ppData.redirectUrl) {
            console.error("PhonePe initiate error:", ppData);
            toast.error(ppData.error || "PhonePe payment initiation failed");
            setLoading(false);
            return;
          }

          if (ppData.orderId) {
            savePendingPurchase({
              eventID: `purchase_${ppData.orderId}`,
              ...pendingPurchase,
            });
          }

          // Save address if user opted to BEFORE redirect
          if (saveAddress && showAddressForm && session?.user) {
            try {
              await fetch("/api/user/addresses", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  label: addressLabel,
                  fullName: address.fullName,
                  email: address.email,
                  phone: address.phone,
                  street: address.street,
                  city: address.city,
                  pincode: address.pincode,
                  state: address.state,
                  isDefault: savedAddresses.length === 0,
                }),
              });
            } catch {}
          }

          // Redirect to PhonePe payment page
          window.location.href = ppData.redirectUrl;
          return;
        } catch (ppErr: any) {
          console.error("PhonePe checkout failed", ppErr);
          toast.error("PhonePe initiation failed: " + ppErr.message);
          setLoading(false);
          return;
        }
      }

      // === Razorpay Flow ===
      // 1. Create Razorpay order (no DB order yet)
      const payRes = await fetch("/api/payments/razorpay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: totalPrice }),
      });
      const rzpOrder = await payRes.json();

      if (!payRes.ok) {
        console.error("Payment API Error:", rzpOrder);
        throw new Error(rzpOrder.error || "Payment initiation failed");
      }

      if (!rzpOrder.id)
        throw new Error("Could not create Razorpay order (ID missing)");

      if (!(window as any).Razorpay) {
        toast.error(
          "Razorpay SDK failed to load. Please check your internet connection.",
        );
        setLoading(false);
        return;
      }

      const handlerRanRef = { current: false };
      const options = {
        key: rzpOrder.key,
        amount: rzpOrder.amount,
        currency: rzpOrder.currency,
        name: initialSettings?.shopName || "Sai Nandhini Tasty World",
        description:
          initialSettings?.seo?.metaDescription ||
          "Authentic South Indian Delicacies",
        order_id: rzpOrder.id,
        handler: async function (response: any) {
          // Razorpay can invoke this callback more than once for the same payment
          // (e.g. SDK retry) — guard against sending a second verify request.
          if (handlerRanRef.current) return;
          handlerRanRef.current = true;
          // Payment succeeded — verify and create order in DB
          try {
            const verifyRes = await fetch("/api/payments/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
                orderData,
              }),
            });

            const verifyData = await verifyRes.json().catch(() => ({}));

            if (verifyRes.ok) {
              if (verifyData.orderId) {
                savePendingPurchase({
                  eventID: `purchase_${verifyData.orderId}`,
                  ...pendingPurchase,
                });
              }
              // Save address if user opted to and it's a new address (consistent with PhonePe flow)
              if (saveAddress && showAddressForm && session?.user) {
                try {
                  await fetch("/api/user/addresses", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      label: addressLabel,
                      fullName: address.fullName,
                      email: address.email,
                      phone: address.phone,
                      street: address.street,
                      city: address.city,
                      pincode: address.pincode,
                      state: address.state,
                      isDefault: savedAddresses.length === 0,
                    }),
                  });
                } catch {
                  // address save failure shouldn't block successful order — log only
                  console.warn("Failed to save address to profile (order succeeded)");
                }
              }
              finishCheckout();
              window.location.href = "/orders/success";
            } else {
              toast.error(
                `Payment verification failed: ${verifyData.error || "Unknown error"}`,
              );
              setLoading(false);
            }
          } catch (verifyErr) {
            toast.error("Payment verification failed. Please contact support.");
            setLoading(false);
          }
        },
        prefill: {
          name: address.fullName,
          email: address.email,
          contact: address.phone,
        },
        theme: { color: "#234d1b" },
        modal: {
          ondismiss: function () {
            setLoading(false);
            toast.error("Payment cancelled.");
          },
        },
      };

      const rzp = new (window as any).Razorpay(options);
      rzp.on("payment.failed", function (response: any) {
        toast.error(
          `Payment Failed: ${response.error.description || "Unknown error"}`,
        );
        setLoading(false);
      });
      rzp.open();
    } catch (err: any) {
      console.error("Checkout failed", err);
      toast.error("Checkout initialization failed: " + err.message);
      setLoading(false);
    }
  };

  if (cartItems.length === 0) {
    return (
      <main className="min-h-screen bg-white relative z-0 flex flex-col items-center justify-center p-4">
        <div className="text-center space-y-6">
          <div className="w-24 h-24 bg-gray-50 rounded-full flex items-center justify-center text-gray-200 mx-auto">
            <Loader2 size={48} className="animate-spin-slow" />
          </div>
          <h1 className="text-3xl font-serif font-bold text-primary-dark">
            Your cart is empty
          </h1>
          <Link
            href="/shop"
            className="btn-primary inline-flex items-center gap-2"
          >
            <ArrowLeft size={18} /> Return to Shop
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gradient-to-br from-gray-50 via-white to-gray-50 relative z-0">
      <Script
        src="https://checkout.razorpay.com/v1/checkout.js"
        strategy="lazyOnload"
      />

      <div className="pt-44 pb-16 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Enhanced Progress Indicator */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-12"
        >
          <div className="max-w-md mx-auto">
            <div className="flex items-center justify-between relative">
              {/* Background Line */}
              <div className="absolute top-5 md:top-6 left-0 right-0 h-0.5 bg-gray-200" />
              <div className="absolute top-5 md:top-6 left-0 w-1/2 h-0.5 bg-primary transition-all duration-500" />

              {/* Step 1 - Active */}
              <div className="flex flex-col items-center relative z-10">
                <motion.div
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ delay: 0.2 }}
                  className="w-10 h-10 md:w-12 md:h-12 rounded-full bg-primary text-white flex items-center justify-center shadow-lg ring-4 ring-primary/20"
                >
                  <MapPin size={18} className="md:w-5 md:h-5" />
                </motion.div>
                <span className="text-[10px] md:text-xs font-semibold text-primary mt-2 md:mt-3">
                  Delivery
                </span>
              </div>

              {/* Step 2 - Pending */}
              <div className="flex flex-col items-center relative z-10">
                <div className="w-10 h-10 md:w-12 md:h-12 rounded-full bg-white border-2 border-gray-300 text-gray-400 flex items-center justify-center shadow-sm">
                  <CreditCard size={18} className="md:w-5 md:h-5" />
                </div>
                <span className="text-[10px] md:text-xs font-semibold text-gray-400 mt-2 md:mt-3">
                  Payment
                </span>
              </div>

              {/* Step 3 - Pending */}
              <div className="flex flex-col items-center relative z-10">
                <div className="w-10 h-10 md:w-12 md:h-12 rounded-full bg-white border-2 border-gray-300 text-gray-400 flex items-center justify-center shadow-sm">
                  <Check size={18} className="md:w-5 md:h-5" />
                </div>
                <span className="text-[10px] md:text-xs font-semibold text-gray-400 mt-2 md:mt-3">
                  Complete
                </span>
              </div>
            </div>
          </div>
        </motion.div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 md:gap-8">
          {/* Left Column - Forms */}
          <div className="lg:col-span-2 space-y-6">
            {/* Delivery Details Card */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3 }}
              className="bg-white rounded-2xl shadow-lg border border-gray-100 overflow-hidden"
            >
              <div className="bg-gradient-to-r from-primary to-primary-dark px-5 md:px-8 py-4 md:py-6">
                <h2 className="text-lg md:text-xl font-bold text-white flex items-center gap-3">
                  <div className="w-8 h-8 md:w-10 md:h-10 bg-white/20 rounded-lg flex items-center justify-center">
                    <MapPin className="text-white" size={18} />
                  </div>
                  Delivery Information
                </h2>
                <p className="text-white/80 text-xs md:text-sm mt-1 md:mt-2">
                  Where should we deliver your order?
                </p>
              </div>

              <div className="p-5 md:p-8 space-y-4 md:space-y-6">
                {/* Saved Addresses */}
                {savedAddresses.length > 0 && (
                  <div className="space-y-3">
                    <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
                      Saved Addresses
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {savedAddresses.map((addr) => (
                        <div
                          key={addr._id}
                          onClick={() => selectAddress(addr)}
                          className={`relative p-4 rounded-xl border-2 cursor-pointer transition-all group ${
                            selectedAddressId === addr._id && !showAddressForm
                              ? "border-primary bg-primary/5 shadow-md"
                              : "border-gray-200 hover:border-primary/40 bg-gray-50"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 mb-2">
                              <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                selectedAddressId === addr._id && !showAddressForm
                                  ? "border-primary"
                                  : "border-gray-300"
                              }`}>
                                {selectedAddressId === addr._id && !showAddressForm && (
                                  <div className="w-2 h-2 rounded-full bg-primary" />
                                )}
                              </div>
                              <span className="text-[10px] font-black uppercase tracking-widest text-primary bg-primary/10 px-2 py-0.5 rounded-md">
                                {addr.label || "Home"}
                              </span>
                              {addr.isDefault && (
                                <span className="text-[9px] font-bold text-green-600 bg-green-50 px-1.5 py-0.5 rounded">
                                  Default
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-all">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleEditAddress(addr);
                                }}
                                className="p-1.5 text-gray-300 hover:text-primary hover:bg-primary/10 rounded-lg transition-colors"
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteAddress(addr._id);
                                }}
                                className="p-1.5 text-gray-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>
                          <p className="text-sm font-semibold text-gray-800 truncate">
                            {addr.fullName}
                          </p>
                          <p className="text-xs text-gray-500 mt-0.5 line-clamp-2">
                            {addr.street}, {addr.city} - {addr.pincode}
                          </p>
                          <p className="text-xs text-gray-400 mt-0.5">
                            {addr.state} | {addr.phone}
                          </p>
                        </div>
                      ))}

                      {/* Add New Address Card */}
                      <div
                        onClick={handleAddNewClick}
                        className={`p-4 rounded-xl border-2 border-dashed cursor-pointer flex flex-col items-center justify-center gap-2 min-h-[120px] transition-all ${
                          showAddressForm
                            ? "border-primary bg-primary/5"
                            : "border-gray-300 hover:border-primary/40 bg-gray-50/50"
                        }`}
                      >
                        <div className={`w-10 h-10 rounded-full flex items-center justify-center ${
                          showAddressForm ? "bg-primary text-white" : "bg-gray-200 text-gray-500"
                        }`}>
                          <Plus size={20} />
                        </div>
                        <span className="text-xs font-bold text-gray-500">
                          Add New Address
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Address Form */}
                <AnimatePresence mode="wait">
                  {showAddressForm && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.2 }}
                    >
                      {savedAddresses.length > 0 && (
                        <div className="border-t border-gray-100 pt-5 mb-4 flex items-center justify-between">
                          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
                            {editingAddressId ? "Edit Address" : "New Address Details"}
                          </p>
                          {editingAddressId && (
                            <button
                              type="button"
                              onClick={handleSaveEditedAddress}
                              className="text-[10px] font-bold uppercase tracking-wider px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary-dark transition-colors"
                            >
                              Update Address
                            </button>
                          )}
                        </div>
                      )}

              <form className="space-y-4 md:space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* Full Name */}
                  <div className="md:col-span-2">
                    <label className="text-sm font-semibold text-gray-700 block mb-2">
                      Full Name <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <User className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
                      <input
                        type="text"
                        required
                        value={address.fullName}
                        onChange={(e) => {
                          setAddress({ ...address, fullName: e.target.value });
                          setFieldErrors((prev) => ({ ...prev, fullName: "" }));
                        }}
                        placeholder="Enter your full name"
                        className={`w-full border-2 ${fieldErrors.fullName ? "border-red-300" : "border-gray-200"} rounded-xl py-3 pl-12 pr-4 outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all text-sm bg-gray-50 focus:bg-white`}
                      />
                      <FormError message={fieldErrors.fullName} />
                    </div>
                  </div>

                  {/* Email */}
                  <div>
                    <label className="text-sm font-semibold text-gray-700 block mb-2">
                      Email Address{" "}
                      <span className="text-gray-400 font-normal">(optional)</span>
                    </label>
                    <div className="relative">
                      <Mail className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
                      <input
                        type="email"
                        value={address.email}
                        onChange={(e) => {
                          setAddress({ ...address, email: e.target.value });
                          setFieldErrors((prev) => ({ ...prev, email: "" }));
                        }}
                        placeholder="For invoice by email"
                        className={`w-full border-2 ${fieldErrors.email ? "border-red-300" : "border-gray-200"} rounded-xl py-3 pl-12 pr-4 outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all text-sm bg-gray-50 focus:bg-white`}
                      />
                      <FormError message={fieldErrors.email} />
                    </div>
                  </div>

                  {/* Phone */}
                  <div>
                    <label className="text-sm font-semibold text-gray-700 block mb-2">
                      Phone Number <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <Phone className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
                      <input
                        type="tel"
                        required
                        value={address.phone}
                        onChange={(e) => {
                          setAddress({ ...address, phone: e.target.value });
                          setFieldErrors((prev) => ({ ...prev, phone: "" }));
                        }}
                        placeholder="+91 XXXXX XXXXX"
                        className={`w-full border-2 ${fieldErrors.phone ? "border-red-300" : "border-gray-200"} rounded-xl py-3 pl-12 pr-4 outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all text-sm bg-gray-50 focus:bg-white`}
                      />
                      <FormError message={fieldErrors.phone} />
                    </div>
                  </div>

                  {/* Street Address */}
                  <div className="md:col-span-2">
                    <label className="text-sm font-semibold text-gray-700 block mb-2">
                      Street Address <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <Home className="absolute left-4 top-4 h-5 w-5 text-gray-400" />
                      <textarea
                        rows={3}
                        required
                        value={address.street}
                        onChange={(e) => {
                          setAddress({ ...address, street: e.target.value });
                          setFieldErrors((prev) => ({ ...prev, street: "" }));
                        }}
                        placeholder="House number, building name, street name"
                        className={`w-full border-2 ${fieldErrors.street ? "border-red-300" : "border-gray-200"} rounded-xl py-3 pl-12 pr-4 outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all text-sm resize-none bg-gray-50 focus:bg-white`}
                      />
                      <FormError message={fieldErrors.street} />
                    </div>
                  </div>

                  {/* City */}
                  <div>
                    <label className="text-sm font-semibold text-gray-700 block mb-2">
                      City / Town <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <Building2 className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
                      <input
                        type="text"
                        required
                        value={address.city}
                        onChange={(e) => {
                          setAddress({ ...address, city: e.target.value });
                          setFieldErrors((prev) => ({ ...prev, city: "" }));
                        }}
                        placeholder="Enter city"
                        className={`w-full border-2 ${fieldErrors.city ? "border-red-300" : "border-gray-200"} rounded-xl py-3 pl-12 pr-4 outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all text-sm bg-gray-50 focus:bg-white`}
                      />
                      <FormError message={fieldErrors.city} />
                    </div>
                  </div>

                  {/* Pincode */}
                  <div>
                    <label className="text-sm font-semibold text-gray-700 block mb-2">
                      Pincode <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <MapPinned className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
                      <input
                        type="text"
                        required
                        value={address.pincode}
                        onChange={(e) => {
                          setAddress({
                            ...address,
                            pincode: e.target.value.replace(/\D/g, ""),
                          });
                          setFieldErrors((prev) => ({ ...prev, pincode: "" }));
                        }}
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="6-digit pincode (fills city & state)"
                        className={`w-full border-2 ${fieldErrors.pincode ? "border-red-300" : "border-gray-200"} rounded-xl py-3 pl-12 pr-4 outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all text-sm bg-gray-50 focus:bg-white`}
                      />
                      {pincodeLookup && (
                        <Loader2 className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-gray-400" />
                      )}
                      <FormError message={fieldErrors.pincode} />
                    </div>
                  </div>

                  {/* State */}
                  <div className="md:col-span-2">
                    <label className="text-sm font-semibold text-gray-700 block mb-2">
                      State <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <MapPin className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
                      <select
                        required
                        value={address.state}
                        onChange={(e) => {
                          setAddress({ ...address, state: e.target.value });
                          setFieldErrors((prev) => ({ ...prev, state: "" }));
                        }}
                        className={`w-full border-2 ${fieldErrors.state ? "border-red-300" : "border-gray-200"} rounded-xl py-3 pl-12 pr-10 outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all text-sm bg-gray-50 focus:bg-white appearance-none`}
                      >
                        <option value="">Select State</option>
                        {INDIAN_STATES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                      <FormError message={fieldErrors.state} />
                    </div>
                  </div>
                </div>

                {/* Save Address Option */}
                {session?.user && !editingAddressId && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-2">
                    <label className="flex items-center gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={saveAddress}
                        onChange={(e) => setSaveAddress(e.target.checked)}
                        className="w-4 h-4 rounded border-gray-300 text-primary focus:ring-primary/20 cursor-pointer"
                      />
                      <span className="text-sm font-medium text-gray-600">
                        Save this address
                      </span>
                    </label>
                    {saveAddress && (
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-gray-400">as</span>
                        {["Home", "Office", "Other"].map((lbl) => (
                          <button
                            key={lbl}
                            type="button"
                            onClick={() => setAddressLabel(lbl)}
                            className={`text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 rounded-lg transition-all ${
                              addressLabel === lbl
                                ? "bg-primary text-white"
                                : "bg-gray-100 text-gray-500 hover:bg-gray-200"
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </form>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </motion.div>

            {/* Payment Method Card */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.4 }}
              className="bg-white rounded-2xl shadow-lg border border-gray-100 overflow-hidden"
            >
              <div className="bg-gradient-to-r from-primary to-primary-dark px-5 md:px-8 py-4 md:py-6">
                <h2 className="text-lg md:text-xl font-bold text-white flex items-center gap-3">
                  <div className="w-8 h-8 md:w-10 md:h-10 bg-white/20 rounded-lg flex items-center justify-center">
                    <CreditCard className="text-white" size={18} />
                  </div>
                  Payment Method
                </h2>
                <p className="text-white/80 text-xs md:text-sm mt-1 md:mt-2">
                  Choose your preferred payment option
                </p>
              </div>

              <div className="p-5 md:p-8 space-y-4">
                {/* WhatsApp updates opt-in */}
                <label className="flex items-start gap-3 p-4 rounded-xl border border-gray-200 bg-gray-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={whatsappConsent}
                    onChange={(e) => setWhatsappConsent(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-primary flex-shrink-0"
                  />
                  <span className="text-xs text-gray-600 leading-relaxed">
                    Send me order updates on WhatsApp, and a reminder if I
                    don&apos;t complete this order.
                  </span>
                </label>

                {/* Online Payment Option */}
                <label
                  className={`group flex items-start gap-4 p-6 rounded-xl border-2 cursor-pointer transition-all ${paymentMethod === "prepaid"
                      ? "border-primary bg-primary/5 shadow-md ring-2 ring-primary/20"
                      : "border-gray-200 hover:border-gray-300 hover:shadow-sm"
                    }`}
                >
                  <div className="flex items-center h-6">
                    <div
                      className={`w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-all ${paymentMethod === "prepaid"
                          ? "border-primary bg-primary"
                          : "border-gray-300 group-hover:border-gray-400"
                        }`}
                    >
                      {paymentMethod === "prepaid" && (
                        <motion.div
                          initial={{ scale: 0 }}
                          animate={{ scale: 1 }}
                          className="w-3 h-3 rounded-full bg-white"
                        />
                      )}
                    </div>
                  </div>
                  <div className="flex-grow">
                    <div className="flex items-center gap-2 mb-2">
                      <CreditCard className="h-5 w-5 text-primary" />
                      <p className="font-bold text-primary-dark text-lg">
                        Online Payment
                      </p>
                      <span className="px-2 py-0.5 bg-green-100 text-green-700 text-xs font-semibold rounded-full">
                        Recommended
                      </span>
                    </div>
                    <p className="text-sm text-gray-600 mb-3">
                      Pay securely using Cards, UPI, Net Banking & more
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <span className="px-3 py-1.5 bg-white border border-gray-200 text-gray-700 text-xs font-medium rounded-lg flex items-center gap-1.5">
                        💳 Cards
                      </span>
                      <span className="px-3 py-1.5 bg-white border border-gray-200 text-gray-700 text-xs font-medium rounded-lg flex items-center gap-1.5">
                        📱 UPI
                      </span>
                      <span className="px-3 py-1.5 bg-white border border-gray-200 text-gray-700 text-xs font-medium rounded-lg flex items-center gap-1.5">
                        🏦 Net Banking
                      </span>
                      <span className="px-3 py-1.5 bg-white border border-gray-200 text-gray-700 text-xs font-medium rounded-lg flex items-center gap-1.5">
                        💰 Wallets
                      </span>
                    </div>
                  </div>
                  <input
                    type="radio"
                    name="payment"
                    className="hidden"
                    checked={paymentMethod === "prepaid"}
                    onChange={() => setPaymentMethod("prepaid")}
                  />
                </label>

                {/* Gateway Selector — only shown when 'both' enabled */}
                {paymentMethod === "prepaid" && activeGateway === "both" && (
                  <div className="border-t border-gray-100 pt-5 mt-2">
                    <p className="text-sm font-semibold text-gray-700 mb-3">
                      Choose Payment Provider
                    </p>
                    <div className="grid grid-cols-2 gap-3">
                      <label
                        className={`flex items-center gap-3 p-4 rounded-xl border-2 cursor-pointer transition-all ${
                          selectedGateway === "razorpay"
                            ? "border-primary bg-primary/5"
                            : "border-gray-200 hover:border-gray-300"
                        }`}
                      >
                        <input
                          type="radio"
                          name="gateway"
                          value="razorpay"
                          checked={selectedGateway === "razorpay"}
                          onChange={() => setSelectedGateway("razorpay")}
                          className="w-4 h-4 accent-primary"
                        />
                        <div>
                          <p className="text-sm font-bold text-primary-dark">Razorpay</p>
                          <p className="text-[11px] text-gray-500">Cards, UPI, NetBanking</p>
                        </div>
                      </label>
                      <label
                        className={`flex items-center gap-3 p-4 rounded-xl border-2 cursor-pointer transition-all ${
                          selectedGateway === "phonepe"
                            ? "border-primary bg-primary/5"
                            : "border-gray-200 hover:border-gray-300"
                        }`}
                      >
                        <input
                          type="radio"
                          name="gateway"
                          value="phonepe"
                          checked={selectedGateway === "phonepe"}
                          onChange={() => setSelectedGateway("phonepe")}
                          className="w-4 h-4 accent-primary"
                        />
                        <div>
                          <p className="text-sm font-bold text-primary-dark">PhonePe</p>
                          <p className="text-[11px] text-gray-500">UPI, Wallet, Cards</p>
                        </div>
                      </label>
                    </div>
                  </div>
                )}

              </div>
            </motion.div>

            {/* Security Badges */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.5 }}
              className="grid grid-cols-1 sm:grid-cols-3 gap-4"
            >
              <div className="flex items-center gap-3 p-4 bg-gradient-to-br from-green-50 to-green-100 rounded-xl border border-green-200">
                <div className="w-10 h-10 bg-green-500 rounded-lg flex items-center justify-center flex-shrink-0">
                  <ShieldCheck size={20} className="text-white" />
                </div>
                <div>
                  <p className="text-sm font-bold text-green-900">
                    SSL Encrypted
                  </p>
                  <p className="text-xs text-green-700">100% Secure</p>
                </div>
              </div>
              <div className="flex items-center gap-3 p-4 bg-gradient-to-br from-blue-50 to-blue-100 rounded-xl border border-blue-200">
                <div className="w-10 h-10 bg-blue-500 rounded-lg flex items-center justify-center flex-shrink-0">
                  <CheckCircle2 size={20} className="text-white" />
                </div>
                <div>
                  <p className="text-sm font-bold text-blue-900">
                    Verified Seller
                  </p>
                  <p className="text-xs text-blue-700">Trusted Origin</p>
                </div>
              </div>
              <div className="flex items-center gap-3 p-4 bg-gradient-to-br from-purple-50 to-purple-100 rounded-xl border border-purple-200">
                <div className="w-10 h-10 bg-purple-500 rounded-lg flex items-center justify-center flex-shrink-0">
                  <ShieldCheck size={20} className="text-white" />
                </div>
                <div>
                  <p className="text-sm font-bold text-purple-900">
                    Safe Payment
                  </p>
                  <p className="text-xs text-purple-700">PCI Compliant</p>
                </div>
              </div>
            </motion.div>
          </div>

          {/* Right Column - Order Summary */}
          <aside className="lg:col-span-1">
            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.3 }}
              className="bg-white rounded-2xl shadow-xl border border-gray-100 sticky top-24 overflow-hidden"
            >
              {/* Summary Header with Gradient */}
              <div className="bg-gradient-to-r from-[#f8bf51] to-[#d4b876] px-5 md:px-8 py-4 md:py-6">
                <h2 className="text-lg md:text-xl font-bold text-white">
                  Order Summary
                </h2>
                <p className="text-white/80 text-xs md:text-sm mt-1">
                  {cartItems.length} {cartItems.length === 1 ? "item" : "items"}
                </p>
              </div>

              <div className="p-6 space-y-6 max-h-[calc(100vh-240px)] overflow-y-auto custom-scrollbar">
                {/* Items List */}
                <div className="space-y-4">
                  {cartItems.map((item, index) => (
                    <motion.div
                      key={item._id}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.4 + index * 0.1 }}
                      className="flex gap-4 p-3 rounded-xl bg-gray-50 hover:bg-gray-100 transition-colors"
                    >
                      <div className="w-16 h-16 rounded-lg bg-white overflow-hidden flex-shrink-0 relative shadow-sm">
                        <Image
                          src={item.image}
                          alt={item.name}
                          className="w-full h-full object-cover"
                          fill
                          sizes="64px"
                        />
                      </div>
                      <div className="flex-grow min-w-0">
                        <h4 className="text-sm font-semibold text-primary-dark line-clamp-2 mb-2">
                          {item.name}
                        </h4>
                        <div className="flex justify-between items-center">
                          <span className="text-xs text-gray-500 bg-white px-2 py-1 rounded-md">
                            Qty: {item.qty}
                          </span>
                          <span className="text-sm font-bold text-primary">
                            ₹{(item.price * item.qty).toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </div>

                {/* Divider */}
                <div className="h-px bg-gradient-to-r from-transparent via-gray-300 to-transparent" />

                {/* Price Breakdown */}
                <div className="space-y-3">
                  <div className="flex justify-between text-sm items-center">
                    <span className="text-gray-600 flex items-center gap-2">
                      <Package size={16} className="text-gray-400" />
                      Subtotal
                    </span>
                    <span className="font-semibold text-primary-dark">
                      ₹{itemsPrice.toLocaleString()}
                    </span>
                  </div>

                  {/* Shipping Progress Bar — only when freeShippingThreshold is configured */}
                  {shippingPrice !== null && shippingPrice > 0 && initialSettings?.freeShippingThreshold > 0 && (
                    <div className="pt-2 space-y-2">
                      <div className="flex justify-between text-[10px] font-bold uppercase tracking-wider text-gray-400">
                        <span>Free Shipping Progress</span>
                        <span>
                          {Math.min(
                            100,
                            Math.round(
                              (itemsPrice / initialSettings.freeShippingThreshold) * 100,
                            ),
                          )}
                          %
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="flex justify-between text-sm items-center">
                    <span className="text-gray-600 flex items-center gap-2">
                      <MapPin size={16} className="text-gray-400" />
                      Shipping
                    </span>
                    {shippingPrice === null ? (
                      <span
                        className={`font-semibold text-xs ${address.state ? "text-red-500" : "text-gray-500"}`}
                      >
                        {address.state ? "Not Available" : "Enter pincode"}
                      </span>
                    ) : (
                      <span
                        className={`font-semibold ${shippingPrice === 0
                            ? "text-green-600"
                            : "text-primary-dark"
                          }`}
                      >
                        {shippingPrice === 0 ? (
                          <span className="flex items-center gap-1">
                            <CheckCircle2 size={14} /> FREE
                          </span>
                        ) : (
                          `₹${shippingPrice}`
                        )}
                      </span>
                    )}
                  </div>

                  {/* Show total order weight */}
                  {totalWeight > 0 && (
                    <div className="flex justify-between text-xs text-gray-500 -mt-2">
                      <span>Total Weight</span>
                      <span className="font-medium">
                        {(totalWeight / 1000).toFixed(2)} kg
                      </span>
                    </div>
                  )}

                  {/* Show delivery estimate if available */}
                  {estimatedDelivery && shippingPrice !== null && (
                    <div className="flex justify-between text-xs text-gray-500 -mt-2">
                      <span>Estimated Delivery</span>
                      <span className="font-medium">{estimatedDelivery}</span>
                    </div>
                  )}

                  {/* Show warning if shipping not available */}
                  {shippingPrice === null && address.state && (
                    <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-700">
                      <p className="font-semibold mb-1">⚠️ Delivery Not Available</p>
                      <p>We don't deliver to {address.state} yet. Please select a different state or contact us.</p>
                    </div>
                  )}

                  {/* Coupon Section */}
                  <div className="pt-4 border-t border-gray-200 space-y-4">
                    <CouponInput
                      orderAmount={itemsPrice}
                      guestEmail={!session?.user ? address.email : undefined}
                      guestPhone={!session?.user ? address.phone : undefined}
                      onApplyCoupon={setAppliedCoupon}
                      onRemoveCoupon={() => setAppliedCoupon(null)}
                      appliedCoupon={appliedCoupon}
                    />

                    {/* Available Coupons List */}
                    {!appliedCoupon &&
                      visibleCoupons.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
                            Available Coupons
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {visibleCoupons.map((coupon) => (
                                <button
                                  key={coupon._id}
                                  onClick={() => applyCouponCode(coupon.code)}
                                  disabled={loading}
                                  className="group bg-[#ece0cc] hover:bg-primary/5 border border-gray-200 hover:border-primary/30 py-2 px-3 rounded-xl transition-all text-left disabled:opacity-50"
                                >
                                  <div className="flex items-center gap-2 mb-1">
                                    <span className="text-xs font-bold text-primary tracking-wider uppercase">
                                      {coupon.code}
                                    </span>
                                    <Ticket
                                      size={10}
                                      className="text-primary/50"
                                    />
                                  </div>
                                  <p className="text-[10px] text-gray-500 line-clamp-1 group-hover:text-gray-700">
                                    {coupon.description ||
                                      (coupon.discountType === "percentage"
                                        ? `${coupon.discountValue}% OFF`
                                        : coupon.discountType === "fixed"
                                          ? `₹${coupon.discountValue} OFF`
                                          : "Free Delivery")}
                                  </p>
                                </button>
                              ))}
                          </div>
                        </div>
                      )}
                  </div>

                  {/* Discount Display */}
                  {discountAmount > 0 && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      className="flex justify-between text-sm p-3 bg-gradient-to-r from-green-50 to-emerald-50 rounded-xl border border-green-200"
                    >
                      <span className="text-green-700 font-semibold flex items-center gap-2">
                        <Ticket size={16} />
                        Discount ({appliedCoupon?.code})
                      </span>
                      <span className="text-green-700 font-bold">
                        -₹{discountAmount.toFixed(2)}
                      </span>
                    </motion.div>
                  )}
                </div>

                {/* Divider */}
                <div className="h-px bg-gradient-to-r from-transparent via-gray-400 to-transparent" />

                {/* Total Amount */}
                <div className="space-y-4">
                  <div className="flex justify-between items-center p-4 bg-gradient-to-br from-primary/5 to-primary/10 rounded-xl">
                    <span className="text-gray-700 font-semibold">
                      Total Amount
                    </span>
                    <div className="text-right">
                      <p className="text-3xl font-bold text-primary">
                        ₹{totalPrice.toFixed(2)}
                      </p>
                      <p className="text-xs text-gray-500 mt-1">
                        Inclusive of all taxes
                      </p>
                    </div>
                  </div>

                  {/* CTA Button */}
                  <button
                    onClick={makePayment}
                    disabled={loading || deliveryBlocked}
                    className="w-full bg-gradient-to-r from-primary to-primary-dark hover:from-primary-dark hover:to-primary text-white py-4 rounded-xl flex items-center justify-center gap-3 font-bold text-base transition-all shadow-lg hover:shadow-xl active:scale-95 disabled:opacity-70 disabled:cursor-not-allowed group"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="animate-spin" size={20} />
                        Processing...
                      </>
                    ) : deliveryBlocked ? (
                      <>
                        Delivery Not Available
                      </>
                    ) : (
                      <>
                        {paymentMethod === "cod"
                          ? "Place Order"
                          : "Proceed to Payment"}
                        <ChevronRight
                          size={20}
                          className="group-hover:translate-x-1 transition-transform"
                        />
                      </>
                    )}
                  </button>

                  <div className="flex items-center justify-center gap-2 text-xs text-gray-500">
                    <ShieldCheck size={14} className="text-green-600" />
                    <span className="font-semibold">
                      100% Secure & Encrypted Payment
                    </span>
                  </div>
                </div>
              </div>
            </motion.div>
          </aside>
        </div>
      </div>

      {/* Floating Sticky Summary for Mobile */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 z-[50] pb-safe shadow-[0_-8px_30px_rgb(0,0,0,0.12)]">
        <div className="p-4">
          <div className="flex items-center justify-between mb-4">
            <button
              onClick={() => setShowSummary(!showSummary)}
              className="flex items-center gap-2 text-xs font-bold text-primary-dark uppercase tracking-widest"
            >
              Order Details {showSummary ? "↓" : "↑"}
            </button>
            <div className="text-right">
              <p className="text-[10px] font-bold text-gray-400 uppercase leading-none mb-1">
                Total Amount
              </p>
              <p className="text-lg font-black text-primary">
                ₹{totalPrice.toLocaleString()}
              </p>
            </div>
          </div>

          <button
            onClick={makePayment}
            disabled={loading || deliveryBlocked}
            className="w-full bg-primary text-white py-4 rounded-xl font-black uppercase tracking-widest text-sm shadow-xl flex items-center justify-center gap-3 active:scale-[0.98] transition-all disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="animate-spin" size={20} />
            ) : deliveryBlocked ? (
              <>
                Delivery Not Available
              </>
            ) : paymentMethod === "cod" ? (
              <>
                Confirm COD Order <ChevronRight size={18} />
              </>
            ) : (
              <>
                Proceed To Secure Pay <ChevronRight size={18} />
              </>
            )}
          </button>
        </div>

        {/* Expandable Summary Overlay */}
        <AnimatePresence>
          {showSummary && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden bg-gray-50 border-t border-gray-100"
            >
              <div className="p-5 space-y-4 max-h-[60vh] overflow-y-auto">
                {cartItems.map((item) => (
                  <div key={item._id} className="flex justify-between text-sm">
                    <span className="text-gray-600 line-clamp-1 flex-grow pr-4">
                      {item.name} x {item.qty}
                    </span>
                    <span className="font-bold text-primary-dark shrink-0">
                      ₹{(item.price * item.qty).toLocaleString()}
                    </span>
                  </div>
                ))}
                <div className="h-px bg-gray-200" />
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-gray-400">Subtotal</span>
                    <span className="font-bold">
                      ₹{itemsPrice.toLocaleString()}
                    </span>
                  </div>
                  {shippingPrice !== null && shippingPrice > 0 && (
                    <div className="flex justify-between text-xs">
                      <span className="text-gray-400">Shipping</span>
                      <span className="font-bold">
                        ₹{shippingPrice.toLocaleString()}
                      </span>
                    </div>
                  )}
                  {shippingPrice === 0 && (
                    <div className="flex justify-between text-xs">
                      <span className="text-gray-400">Shipping</span>
                      <span className="font-bold text-green-600">FREE</span>
                    </div>
                  )}
                  {shippingPrice === null && (
                    <div className="flex justify-between text-xs">
                      <span className="text-gray-400">Shipping</span>
                      <span className="font-bold text-red-500">Not Available</span>
                    </div>
                  )}
                  {discountAmount > 0 && (
                    <div className="flex justify-between text-xs text-green-600">
                      <span>Discount</span>
                      <span className="font-bold">
                        -₹{discountAmount.toLocaleString()}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Spacer for Floating Summary on Mobile */}
      <div className="h-32 lg:hidden" />
    </main>
  );
}
