"use client";
// The guide's pieces. A model may choose and order them; every word and number inside comes from the
// menu and the restaurant's own notes, in the guest's language. Only the headline is the model's.
import { createLibrary, defineComponent } from "@openuidev/react-lang";
import { createContext, useContext } from "react";
import { z } from "zod/v4";
import { DietMark, money } from "@/components/marks";
import { Photo } from "@/components/Photo";
import { CONTENT, GLOSSARY } from "../../data/content";
import { DISH_BY_ID, type Dish } from "../../data/menu";
import { strings, type Lang } from "../i18n";
import { ContrastProps, DishFocusProps, EatingTipProps, GUIDE_DESCRIPTIONS as D, GuideProps, TastingProps } from "./spec";
import type { Turn } from "./turn";

export const GuideContext = createContext<{ turn: Turn; lang: Lang; onView: (id: string) => void } | null>(null);
const useGuide = () => useContext(GuideContext);

const taste = (d: Dish, lang: Lang) => CONTENT[d.id]?.taste[lang] ?? d.desc;
const short = (d: Dish, lang: Lang) => CONTENT[d.id]?.short?.[lang] ?? taste(d, lang);

export function metaLine(d: Dish, lang: Lang) {
  const t = strings(lang);
  const parts = [d.pieces ? t.pieces(d.pieces) : d.portion, t.heat[d.spice]].filter(Boolean);
  return parts.join(" · ");
}

/** Glossary words that appear in these dish names, e.g. "sev" in Sev Puri. */
export function termsIn(ids: string[]) {
  const names = ids.map((id) => DISH_BY_ID[id]?.name.toLowerCase() ?? "").join(" ");
  return Object.keys(GLOSSARY).filter((k) => new RegExp(`\\b${k}\\b`).test(names));
}

function Term({ term, lang }: { term: string; lang: Lang }) {
  return (
    <details className="term">
      <summary>{strings(lang).whatIs(term)}</summary>
      <p>{GLOSSARY[term][lang]}</p>
    </details>
  );
}

const DishFocus = defineComponent({
  name: "DishFocus",
  description: D.DishFocus,
  props: DishFocusProps,
  component: function DishFocusView({ props }) {
    const g = useGuide();
    const d = DISH_BY_ID[props.dishId];
    if (!g || !d || !g.turn.allowed.includes(d.id)) return null;
    const t = strings(g.lang);
    const identity = CONTENT[d.id]?.identity?.[g.lang];
    const each = g.turn.people && d.pieces && d.pieces % g.turn.people === 0 ? d.pieces / g.turn.people : null;
    return (
      <section className="focus">
        {identity && props.angle === "identify" && <p className="focus-identity">{identity}</p>}
        <Photo dishId={d.id} name={d.name} />
        <div className="focus-title">
          <h3><DietMark dish={d} /> {d.name}</h3>
          <span className="price">{money(d.price)}</span>
        </div>
        <p className="focus-meta">{metaLine(d, g.lang)}</p>
        <p className="focus-taste">{props.angle === "identify" ? d.desc : taste(d, g.lang)}</p>
        {!d.available && <p className="note">{t.unavailable(d.name)}</p>}
        {props.angle === "discover" && each && <p className="focus-share">{t.tasteEach(each)}</p>}
      </section>
    );
  },
});

const EatingTip = defineComponent({
  name: "EatingTip",
  description: D.EatingTip,
  props: EatingTipProps,
  component: function EatingTipView({ props }) {
    const g = useGuide();
    const tip = CONTENT[props.dishId]?.eat;
    if (!g || !tip || !g.turn.allowed.includes(props.dishId)) return null;
    return <p className="tip"><b>{strings(g.lang).howToEat}</b> {tip[g.lang]}</p>;
  },
});

const Contrast = defineComponent({
  name: "Contrast",
  description: D.Contrast,
  props: ContrastProps,
  component: function ContrastView({ props }) {
    const g = useGuide();
    if (!g) return null;
    const ds = props.dishIds.map((id) => DISH_BY_ID[id]).filter((d): d is Dish => !!d && g.turn.allowed.includes(d.id));
    if (ds.length !== 2 || ds[0].id === ds[1].id) return null;
    const t = strings(g.lang);
    const [a, b] = ds;
    const rows: [string, string, string][] = [[t.tasteLabel, short(a, g.lang), short(b, g.lang)]];
    if (a.spice !== b.spice) rows.push([t.heatLabel, t.heat[a.spice], t.heat[b.spice]]);
    if (a.price !== b.price) rows.push([t.priceLabel, money(a.price), money(b.price)]);
    const same = a.pieces && a.pieces === b.pieces ? a.pieces : null;
    return (
      <section className="contrast">
        <table>
          <thead><tr><th scope="col"><span className="sr-only">—</span></th>{ds.map((d) => <th key={d.id} scope="col">{d.name}</th>)}</tr></thead>
          <tbody>
            {rows.map(([label, x, y]) => (
              <tr key={label}><th scope="row">{label}</th><td>{x}</td><td>{y}</td></tr>
            ))}
          </tbody>
        </table>
        {same && <p className="small muted">{t.bothPieces(same)}</p>}
        {termsIn(ds.map((d) => d.id)).map((k) => <Term key={k} term={k} lang={g.lang} />)}
      </section>
    );
  },
});

const Tasting = defineComponent({
  name: "Tasting",
  description: D.Tasting,
  props: TastingProps,
  component: function TastingView() {
    const g = useGuide();
    const ts = g?.turn.tasting;
    if (!g || !ts) return null;
    const t = strings(g.lang);
    const short_ = ts.dishIds.length < ts.asked;
    return (
      <section className="tasting">
        {short_ && ts.dropped.filter((x) => x.reason === "heat").map((x) => (
          <p key={x.dishId}>{t.droppedBecause(DISH_BY_ID[x.dishId].name, t.heat[DISH_BY_ID[x.dishId].spice])} {ts.dishIds.length ? t.startWith : ""}</p>
        ))}
        <ul className="tasting-rows">
          {ts.dishIds.map((id) => {
            const d = DISH_BY_ID[id];
            const each = g.turn.people && d.pieces && d.pieces % g.turn.people === 0 ? d.pieces / g.turn.people : null;
            return (
              <li key={id}>
                <div className="focus-title">
                  <button className="name-link" onClick={() => g.onView(id)}><DietMark dish={d} /> {d.name}</button>
                  <span className="price">{money(d.price)}</span>
                </div>
                <p className="small muted">{short_ && each ? `${t.pieces(d.pieces!)} · ${t.perPerson(each)}` : short(d, g.lang)}</p>
              </li>
            );
          })}
        </ul>
        {termsIn(ts.dishIds).map((k) => <Term key={k} term={k} lang={g.lang} />)}
        {!short_ && ts.each && <p className="tasting-share"><b>{t.tastingShare(ts.each)}</b></p>}
        {!short_ && ts.bites && <p className="small">{t.bitesTotal(ts.bites)}</p>}
        {ts.left !== null && ts.left < 0 && <p className="note">{t.overLimit(-ts.left, ts.total - ts.left)}</p>}
      </section>
    );
  },
});

const Piece = z.union([DishFocus.ref, EatingTip.ref, Contrast.ref, Tasting.ref]);
const Guide = defineComponent({
  name: "Guide",
  description: D.Guide,
  props: GuideProps(Piece),
  component: function GuideView({ props, renderNode }) {
    const support = Array.isArray(props.support) ? props.support.slice(0, 2) : [];
    return (
      <article className="guide">
        <h2 className="guide-headline">{String(props.headline ?? "").slice(0, 60)}</h2>
        {renderNode(props.lead)}
        {support.map((s, i) => <div key={i} className="contents">{renderNode(s)}</div>)}
      </article>
    );
  },
});

export const guideLibrary = createLibrary({ root: "Guide", components: [Guide, DishFocus, EatingTip, Contrast, Tasting] });
