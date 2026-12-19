"use client";
// Reference photos: Wikimedia only, labelled, credited, loaded only when a card or sheet opens.
// A photo that fails is removed quietly; the box keeps its size, so nothing jumps.
import { useState } from "react";
import { PHOTOS } from "@/data/photos.generated";

const ALLOWED = /^https:\/\/(upload|thumb)\.wikimedia\.org\/wikipedia\/commons\//;
export const photoFor = (id: string) => {
  const p = PHOTOS[id];
  return p && ALLOWED.test(p.url) ? p : null;
};

export function Photo({ dishId, name, eager, fallback }: { dishId: string; name: string; eager?: boolean; fallback?: React.ReactNode }) {
  const p = photoFor(dishId);
  const [broken, setBroken] = useState(false);
  if (!p || broken) return fallback ? <>{fallback}</> : null;
  return (
    <>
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
      <p className="credit">
        <a href={p.source} target="_blank" rel="noopener noreferrer">{p.title}</a> by {p.author}, <a href={p.licenseUrl} target="_blank" rel="noopener noreferrer">{p.license}</a>. Not this kitchen&apos;s plating.
      </p>
    </>
  );
}
