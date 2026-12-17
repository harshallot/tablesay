"use client";
// EN / ES. Changing the language never touches the order.
import { strings, type Lang } from "@/lib/i18n";

export function LangSwitch({ lang, onPick }: { lang: Lang; onPick: (l: Lang) => void }) {
  return (
    <div className="lang-switch" role="group" aria-label={strings(lang).language}>
      {(["en", "es"] as const).map((l) => (
        <button key={l} type="button" aria-pressed={lang === l} className={lang === l ? "on" : ""} onClick={() => onPick(l)} lang={l} aria-label={l === "en" ? "English" : "Español"}>
          {l === "en" ? "EN" : "ES"}
        </button>
      ))}
    </div>
  );
}
