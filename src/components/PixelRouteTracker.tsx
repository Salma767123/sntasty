"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { captureFbclid, trackPixel } from "@/lib/fbpixel";

// Fires a Meta PageView on every client-side route change.
// The first page load is already counted by the base pixel code.
export default function PixelRouteTracker() {
  const pathname = usePathname();
  const isFirst = useRef(true);

  useEffect(() => {
    captureFbclid();
    const fbq = (window as any).fbq;
    // Stop the pixel's own history-change PageView so it isn't counted twice
    if (fbq) fbq.disablePushState = true;

    if (isFirst.current) {
      isFirst.current = false;
      return;
    }
    trackPixel("PageView");
  }, [pathname]);

  return null;
}
