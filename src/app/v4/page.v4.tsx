"use client";
// The V4 page. Built only where NEXT_PUBLIC_TABLESAY_V4=1, and then served at "/".
import { Shell } from "./_shell/Shell";

export default function V4Page() {
  return <Shell />;
}
