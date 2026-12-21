"use client";
// Dish photos, loaded only when a card or sheet opens. No credit line is shown. A photo that fails is
// removed quietly; the box keeps its size, so nothing jumps. The source comes from photoFor alone.
import { useState } from "react";
import { photoFor } from "@/lib/photo";

export { photoFor };

export function Photo({ dishId, name, eager, fallback }: { dishId: string; name: string; eager?: boolean; fallback?: React.ReactNode }) {
  const p = photoFor(dishId);
  const [broken, setBroken] = useState(false);
  if (!p || broken) return fallback ? <>{fallback}</> : null;
  return (
    <div className="photo">
      <img
        src={p.url}
        alt={`Reference photo of ${name}`}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        referrerPolicy="no-referrer"
        draggable={false}
        onError={() => setBroken(true)}
      />
      <span className="ref">Reference photo</span>
    </div>
  );
}
