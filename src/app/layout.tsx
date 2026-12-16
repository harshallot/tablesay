import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Kesar Lantern · Table menu",
  description: "Tell us who's at the table and we'll plan the meal. A Burn the Chat demo built with OpenUI.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#FBF5EC" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body>{children}</body>
    </html>
  );
}
