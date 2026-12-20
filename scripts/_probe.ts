import { parseNote } from "../src/lib/party";
for (const s of process.argv.slice(2)) console.log(s, JSON.stringify(parseNote(s)));
