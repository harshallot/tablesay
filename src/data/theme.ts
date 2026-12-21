// The app's identity in one place. Tablesay names no restaurant.
export const RESTAURANT = {
  name: "Tablesay",
  tagline: "Just say it at the table.",
  city: "Mumbai",
  defaultTable: "7",
  // Demo only: show the Wikimedia Commons reference photos, labelled "Reference photo", with no credits.
  // Generated images will replace them through src/lib/photo.ts.
  referencePhotos: true,
  storagePrefix: "tablesay",
} as const;
