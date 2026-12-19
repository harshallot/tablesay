// Menu types, matching the CSV columns. Enums are literal: never read "on_request" or "unknown" as true.
export type Tri = "yes" | "no" | "unknown";
export type Mod = "yes" | "no" | "on_request" | "unknown";
export type Course = "starter" | "snack" | "main" | "bread" | "side" | "drink" | "bar" | "dessert";
export type Spice = "none" | "mild" | "medium" | "hot" | "n/a";
export type Sharing = "shared" | "individual" | "drinkers_only";
export type Allergen = "milk" | "wheat" | "soy" | "egg" | "tree_nut" | "mustard" | "sesame" | "peanut" | "fish" | "crustacean" | "barley" | "gluten" | "mollusc" | "celery" | "sulphite";

export interface Dish {
  id: string;
  name: string;
  category: string;
  course: Course;
  role: string;
  price: number; // whole rupees per order
  desc: string;
  veg: Tri; // egg counts as non-veg here
  jain: Mod;
  vegan: Mod;
  jainChange?: string;
  veganChange?: string;
  spice: Spice;
  cuisine: string;
  ingredient: string;
  bone?: string;
  textures: string[];
  aliases: string[];
  pairs: string[];
  portion: string;
  pieces: number | null; // null: no reliable count
  servesMin: number;
  servesMax: number;
  sharing: Sharing;
  alcohol: boolean;
  available: boolean;
  allergens: string[]; // unverified hints, only ever used to block
  hasPhoto: boolean;
  /** Links a regular dish and its separately listed Jain version. Never merged: each has its own id, price and stock. */
  familyId?: string;
}

export interface PhotoRef {
  url: string;
  source: string;
  title: string;
  author: string;
  license: string;
  licenseUrl: string;
}
