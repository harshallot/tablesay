"use client";
// React hooks for the guest's language. Kept apart from the strings so the server route can use them.
import { useSyncExternalStore } from "react";
import { getLang, strings, subscribeLang, type Lang, type Strings } from "./i18n";

export function useLang(): Lang {
  return useSyncExternalStore(subscribeLang, getLang, () => "en");
}

export function useStrings(): Strings {
  return strings(useLang());
}
