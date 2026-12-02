"use client";

import { useEffect, useState } from "react";
import { Truck } from "lucide-react";
import {
  calcCartWeightGrams,
  calcShippingForWeight,
  findShippingRateForState,
  ShippingRateLike,
  UomWeightMap,
} from "@/lib/shipping";

const HOME_STATE = "Tamil Nadu";

let shippingDataPromise: Promise<{
  rates: ShippingRateLike[];
  uomWeights: UomWeightMap;
} | null> | null = null;

function loadShippingData() {
  if (!shippingDataPromise) {
    shippingDataPromise = fetch("/api/shipping-rates")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return shippingDataPromise;
}

/**
 * Shows the shipping charge for Tamil Nadu and other states for the given items,
 * so the customer sees it before checkout.
 */
export default function ShippingEstimate({
  items,
  className = "",
}: {
  items: Array<{ uom?: string; qty: number }>;
  className?: string;
}) {
  const [data, setData] = useState<{
    rates: ShippingRateLike[];
    uomWeights: UomWeightMap;
  } | null>(null);

  useEffect(() => {
    let active = true;
    loadShippingData().then((d) => {
      if (active && d) setData(d);
    });
    return () => {
      active = false;
    };
  }, []);

  if (!data || !data.rates?.length) return null;

  const grams = calcCartWeightGrams(items, data.uomWeights || {});
  if (grams <= 0) return null;

  const homeRate = findShippingRateForState(data.rates, HOME_STATE);
  const homeCharge = calcShippingForWeight(grams, homeRate);

  const otherCharges = data.rates
    .filter((r) => r.location !== HOME_STATE)
    .map((r) => calcShippingForWeight(grams, r))
    .filter((c): c is number => typeof c === "number");
  const otherMin = otherCharges.length ? Math.min(...otherCharges) : null;
  const otherMax = otherCharges.length ? Math.max(...otherCharges) : null;

  if (homeCharge === null && otherMin === null) return null;

  return (
    <div className={`flex items-start gap-2 text-xs text-gray-600 ${className}`}>
      <Truck size={14} className="text-gray-400 mt-0.5 flex-shrink-0" />
      <p>
        Shipping for {parseFloat((grams / 1000).toFixed(2))} kg:{" "}
        {homeCharge !== null && (
          <span className="font-semibold text-primary-dark">
            ₹{homeCharge} in Tamil Nadu
          </span>
        )}
        {homeCharge !== null && otherMin !== null && " · "}
        {otherMin !== null && (
          <span className="font-semibold text-primary-dark">
            {otherMin === otherMax
              ? `₹${otherMin}`
              : `₹${otherMin}–₹${otherMax}`}{" "}
            other states
          </span>
        )}
      </p>
    </div>
  );
}
