// The 45 Kesar Lantern dishes (the README said 46), mapped to Tablesay catalogue ids only where it is the same dish.
// Anything listed under REVIEW is similar but not the same, so a saved order never swaps it silently.
export const LEGACY_ID: Record<string, string> = {
  s2: "kothimbir-vadi", s3: "dahi-puri", s6: "prawns-koliwada", t2: "malai-paneer-tikka",
  c1: "paneer-butter-masala", c7: "butter-chicken", d1: "dal-tadka", d3: "dal-makhani",
  r1: "steamed-rice", r2: "jeera-rice", r3: "veg-biryani", r4: "chicken-biryani",
  b1: "butter-naan", b2: "tandoori-roti", b3: "garlic-naan", x1: "gulab-jamun",
  w1: "kokum-sherbet", w2: "chaas",
};

/** Close but not the same dish: shown to the guest to pick again, never substituted. */
export const LEGACY_REVIEW: Record<string, string> = {
  s1: "Kanda Bhaji Basket", s4: "Paneer Pepper Fry", s5: "Corn & Cheese Croquettes (Corn Cheese Balls is close)",
  s7: "Chicken Sukka Bites (Chicken Sukka is a main here)", s8: "Masala Omelette Fingers", t1: "Tandoori Broccoli",
  t3: "Achari Mushroom (Mushroom Tikka is close)", t4: "Murgh Malai Kebab (Chicken Malai Tikka is close)",
  t5: "Bombay Duck Tawa Fry (Bombil Fry is close)", t6: "Mutton Seekh (Chicken Seekh is close)",
  c2: "Bharli Vangi", c3: "Kaju Matar Makhana", c4: "Mixed Veg Kolhapuri (Veg Kolhapuri is close)",
  c5: "Jain Tawa Sabzi", c6: "Malvani Chicken", c8: "Surmai Curry (Fish Curry is close)", c9: "Prawn Gassi (Prawn Curry is close)",
  c10: "Egg Curry Kolhapuri (Egg Curry is close)", d2: "Jain Dal Fry", b4: "Jowar Bhakri",
  k1: "Mini Cheese Kulcha & Dal", k2: "Chicken Tikka Wrap & Fries", x2: "Kesar Phirni", x3: "Coconut Sorbet",
  x4: "Chocolate Chikki Sundae", w3: "Mango Lassi (Sweet Lassi is close)", w4: "Fresh Lime Soda (Nimbu Soda is close)",
};

export function migrateLines<T extends { dishId: string }>(lines: T[], known: (id: string) => boolean): { lines: T[]; review: string[] } {
  const out: T[] = [];
  const review: string[] = [];
  for (const l of lines) {
    if (known(l.dishId)) out.push(l);
    else if (LEGACY_ID[l.dishId]) out.push({ ...l, dishId: LEGACY_ID[l.dishId] });
    else review.push(LEGACY_REVIEW[l.dishId] ?? l.dishId);
  }
  return { lines: out, review };
}
