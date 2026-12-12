// Exit 1 (so the GitHub run fails and the owner gets an email) when bank rates are over 2 hours old.
import fs from "node:fs";
const file = process.argv[2] || "site-data/state.json";
const s = JSON.parse(fs.readFileSync(file, "utf8")).sources.nbg;
const age = (Date.now() - Date.parse(s.at)) / 36e5;
console.log(`NBG rates read ${age.toFixed(1)} h ago (${s.at})`);
if (age > 2) { console.error("::error::Bank rates are older than 2 hours"); process.exit(1); }
