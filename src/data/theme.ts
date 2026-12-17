// The restaurant's identity in one place, so the same app can carry another name.
export const RESTAURANT = {
  name: "Menu Sagar",
  tagline: "Jagah thodi hai. Menu bada hai.",
  city: "Mumbai",
  defaultTable: "7",
  // Demo only: show the Wikimedia Commons reference photos, labelled and credited.
  // A real restaurant sets this to false and supplies its own approved photos.
  referencePhotos: true,
  storagePrefix: "menu-sagar",
} as const;
