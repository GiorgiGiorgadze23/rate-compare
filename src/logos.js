// Bank logos, cached next to the data and refreshed about once a month.
// Each bank's own site is opened in the browser and its best icon is saved:
// apple-touch-icon (usually 180 px) > SVG icon > largest PNG icon > favicon.ico > sharing image > Google's favicon service.
// logos/manifest.json maps slug → file, so a logo can be PNG, SVG, ICO or JPEG.
import fs from "node:fs";
import path from "node:path";
import { bankBySlug } from "./banks.js";
import { newPage } from "./scrape.js";

const VERSION = 2; // bump to fetch every logo again after changing how they are picked
const MAX_AGE_DAYS = Number(process.env.LOGO_MAX_AGE_DAYS || 30);
const EXT = { "image/png": "png", "image/svg+xml": "svg", "image/x-icon": "ico", "image/vnd.microsoft.icon": "ico", "image/jpeg": "jpg", "image/webp": "webp" };

// Pixel width of a PNG from its header; null for other formats.
function pngWidth(buf) {
  return buf.length > 24 && buf.toString("ascii", 1, 4) === "PNG" ? buf.readUInt32BE(16) : null;
}
function extOf(type, url, buf) {
  const t = (type || "").split(";")[0].trim().toLowerCase();
  if (EXT[t]) return EXT[t];
  if (buf.toString("ascii", 1, 4) === "PNG") return "png";
  if (/<svg[\s>]/i.test(buf.toString("utf8", 0, 400))) return "svg";
  const m = url.toLowerCase().match(/\.(png|svg|ico|jpe?g|webp)(\?|$)/);
  return m ? m[1].replace("jpeg", "jpg") : null;
}
function score(c) {
  if (c.rel === "og:image") return 1;
  const size = Math.max(0, ...(c.sizes || "").split(/\s+/).map((s) => parseInt(s, 10) || 0));
  if (/apple-touch/.test(c.rel)) return 2000 + size;
  if (/svg/.test(c.type) || /\.svg(\?|$)/i.test(c.href)) return 1500;
  if (/\.ico(\?|$)/i.test(c.href)) return 10 + size;
  return 100 + size;
}

// A sharing image is a wide banner with the logo in the middle: cut away the plain
// background and centre the logo in a square, so it reads at 36 px.
async function squareTrim(page, buf, ext) {
  const mime = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
  const data = await page.evaluate(async (src) => {
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const { data: px, width: W, height: H } = x.getImageData(0, 0, c.width, c.height);
    const bg = [px[0], px[1], px[2]], far = (i) => Math.abs(px[i] - bg[0]) + Math.abs(px[i + 1] - bg[1]) + Math.abs(px[i + 2] - bg[2]) > 60;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let k = 0; k < W; k++) if (far((y * W + k) * 4)) { if (k < x0) x0 = k; if (k > x1) x1 = k; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return null;
    const h = y1 - y0 + 1;
    // A wide lockup (symbol + name): keep only the symbol on the left, which is what reads at icon size.
    let w = x1 - x0 + 1;
    if (w > h * 1.6) {
      let cut = x1 + 1; // no gap found: keep the whole lockup
      for (let k = x0 + Math.round(h * 0.5); k < Math.min(x1, x0 + h * 3); k++) { // first empty column after the symbol
        let empty = true;
        for (let y = y0; y <= y1 && empty; y++) if (far((y * W + k) * 4)) empty = false;
        if (empty) { cut = k; break; }
      }
      w = cut - x0;
    }
    const side = Math.round(Math.max(w, h) * 1.25);
    const o = document.createElement("canvas"); o.width = o.height = side;
    const ox = o.getContext("2d"); ox.fillStyle = `rgb(${bg})`; ox.fillRect(0, 0, side, side);
    ox.drawImage(c, x0, y0, w, h, (side - w) / 2, (side - h) / 2, w, h);
    return o.toDataURL("image/png").split(",")[1];
  }, `data:${mime};base64,${buf.toString("base64")}`).catch(() => null);
  return data ? { buf: Buffer.from(data, "base64"), ext: "png" } : {};
}

export async function refreshLogos(browser, slugs, dir, log = console.log) {
  const ldir = path.join(dir, "logos");
  fs.mkdirSync(ldir, { recursive: true });
  const mfile = path.join(ldir, "manifest.json");
  let manifest = {};
  try { manifest = JSON.parse(fs.readFileSync(mfile, "utf8")); } catch {}

  for (const slug of slugs) {
    const bank = bankBySlug(slug);
    if (!bank?.domain) continue;
    const m = manifest[slug];
    const fresh = m && m.v === VERSION && !m.fallback && fs.existsSync(path.join(ldir, m.file)) && Date.now() - Date.parse(m.at) < MAX_AGE_DAYS * 864e5;
    if (fresh) continue;

    let saved = null;
    const page = await newPage(browser);
    try {
      await page.goto(`https://${bank.domain}/`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.waitForTimeout(1500);
      const cands = await page.evaluate(() => [...document.querySelectorAll('link[rel~="icon"],link[rel="shortcut icon"],link[rel^="apple-touch-icon"]')]
        .map((l) => ({ href: l.href, rel: l.rel, sizes: l.getAttribute("sizes") || "", type: l.type || "" })));
      cands.push({ href: new URL("/favicon.ico", page.url()).href, rel: "icon", sizes: "", type: "" });
      // Some banks (e.g. Cartu) publish no icon at all, only a sharing image: use it as a last resort.
      const og = await page.evaluate(() => document.querySelector('meta[property="og:image"]')?.content || null);
      if (og) cands.push({ href: new URL(og, page.url()).href, rel: "og:image", sizes: "", type: "" });
      for (const c of cands.sort((a, b) => score(b) - score(a))) {
        try {
          const r = await page.request.get(c.href, { timeout: 20000 });
          if (!r.ok()) continue;
          const buf = await r.body();
          const ext = extOf(r.headers()["content-type"], c.href, buf);
          const w = pngWidth(buf);
          if (!ext || buf.length < 200 || (w !== null && w < 32)) continue; // skip broken or tiny icons
          saved = { buf, ext, src: c.href, fallback: false };
          if (c.rel === "og:image") saved = { ...saved, ...(await squareTrim(page, buf, ext)) };
          break;
        } catch {}
      }
    } catch (e) {
      log(`logo ${slug}: site not reachable (${e.message.split("\n")[0]})`);
    } finally {
      await page.close();
    }

    if (!saved) { // last resort: Google's favicon service
      try {
        const r = await fetch(`https://www.google.com/s2/favicons?domain=${bank.domain}&sz=128`);
        const buf = Buffer.from(await r.arrayBuffer());
        if (r.ok && buf.length > 200) saved = { buf, ext: "png", src: "google-s2", fallback: (pngWidth(buf) || 0) < 64 };
      } catch {}
    }
    if (!saved) { log(`logo ${slug}: none found, keeping the old one`); continue; }

    const file = `${slug}.${saved.ext}`;
    for (const f of fs.readdirSync(ldir)) if (f.startsWith(slug + ".") && f !== file && f !== "manifest.json") fs.rmSync(path.join(ldir, f));
    fs.writeFileSync(path.join(ldir, file), saved.buf);
    manifest[slug] = { v: VERSION, file, at: new Date().toISOString(), src: saved.src, fallback: saved.fallback };
    log(`logo ${slug}: ${file} from ${saved.src}`);
  }
  fs.writeFileSync(mfile, JSON.stringify(manifest, null, 1));
  return manifest;
}
