// Restores binary image assets from their base64 text files.
//
// The GitHub push tooling used for this repo only handles UTF-8 text, so the
// .webp/.png assets are stored as `<name>.b64` text files and decoded back
// to real image files by this script. It runs automatically before build and
// test (see the `prebuild` / `pretest` scripts in package.json), and on
// Vercel before `npm run build`. The decoded files are gitignored; only the
// .b64 sources are committed. Run it manually with:
//   node scripts/restore-assets.mjs
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assetDirs = [
  "client/src/assets",
  "public",
  "public/assets",
  "server/assets",
];

let restored = 0;
for (const dir of assetDirs) {
  const abs = join(root, dir);
  let entries;
  try {
    entries = readdirSync(abs);
  } catch {
    continue;
  }
  for (const entry of entries) {
    if (!entry.endsWith(".b64")) continue;
    const src = join(abs, entry);
    const dest = join(abs, basename(entry, ".b64"));
    const bytes = Buffer.from(
      readFileSync(src, "utf8").replace(/\s+/g, ""),
      "base64",
    );
    let existing = null;
    try {
      existing = statSync(dest).size;
    } catch {
      existing = null;
    }
    if (existing === bytes.length) continue;
    writeFileSync(dest, bytes);
    restored += 1;
  }
}
console.log(`restore-assets: ${restored} asset(s) written`);
