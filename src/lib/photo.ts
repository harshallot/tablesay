// The one place the app gets a dish photo. Today it reads the Wikimedia reference photos in
// src/data/photos.generated.ts (kept as data, credits included, but never shown). Generated images
// will replace them here, in one place, by changing what `url` points at.
import { PHOTOS } from "../data/photos.generated";

export interface DishPhoto {
  /** The only field the screen reads. Swap the source here and every photo changes with it. */
  url: string;
}

const ALLOWED = /^https:\/\/(upload|thumb)\.wikimedia\.org\/wikipedia\/commons\//;

export function photoFor(dishId: string): DishPhoto | null {
  const p = PHOTOS[dishId];
  return p && ALLOWED.test(p.url) ? { url: p.url } : null;
}
