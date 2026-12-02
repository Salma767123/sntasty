"use client";

import { useEffect, useState } from "react";
import { Star } from "lucide-react";

// Short "4.9 ★ from 101 Google reviews" line shown next to the price
export default function GoogleRatingBadge() {
  const [rating, setRating] = useState<{ avg: number; count: number } | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    fetch("/api/reviews/google")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && d?.averageRating > 0 && d?.totalReviewCount > 0) {
          setRating({ avg: d.averageRating, count: d.totalReviewCount });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!rating) return null;

  return (
    <a
      href="#reviews-section"
      className="inline-flex items-center gap-1.5 text-sm text-gray-700 hover:text-primary transition-colors"
    >
      <Star size={16} className="fill-accent text-accent" />
      <span className="font-bold">{rating.avg.toFixed(1)}</span>
      <span className="text-gray-500">
        from {rating.count} Google reviews
      </span>
    </a>
  );
}
