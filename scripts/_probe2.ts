import { readRequest } from "../src/lib/request";
import { EMPTY_PARTY } from "../src/lib/party";
for (const s of process.argv.slice(2)) { const r = readRequest(s, EMPTY_PARTY); console.log(s, "|", r.protein?.kind, "|", JSON.stringify(r.scope) + " p=" + r.people, "|", r.advice?.veg, "|", JSON.stringify(r.items.map((i) => [i.dishId, i.qty]))); }
