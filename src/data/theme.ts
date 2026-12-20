// The app's identity in one place. Tablesay names no restaurant.
export const RESTAURANT = {
  name: "Tablesay",
  tagline: "Just say it at the table.",
  city: "Mumbai",
  defaultTable: "7",
  // Demo only: show the Wikimedia Commons reference photos, labelled and credited.
  // A real restaurant sets this to false and supplies its own approved photos.
  referencePhotos: true,
  storagePrefix: "tablesay",
} as const;
