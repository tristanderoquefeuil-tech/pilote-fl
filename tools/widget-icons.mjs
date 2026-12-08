// Pilote F&L : convertit les dessins des produits de l'appli (PICO_SVG dans src/app.html, 32 × 32)
// en icônes vectorielles Android (android/res/drawable/prod_*.xml) pour le widget d'écran d'accueil.
// Usage : node tools/widget-icons.mjs   (à relancer si un dessin change dans l'appli)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// Produits du widget : ceux qui ont des cours d'achat (Commission européenne)
export const WIDGET_ICONS = {
  "Tomate": "prod_tomate", "Pomme": "prod_pomme", "Poire": "prod_poire", "Clémentine": "prod_clementine",
  "Chou-fleur": "prod_choufleur", "Concombre": "prod_concombre", "Raisin": "prod_raisin", "Kiwi": "prod_kiwi",
  "Aubergine": "prod_aubergine", "Melon": "prod_melon", "Pêche / nectarine": "prod_peche", "Abricot": "prod_abricot",
};

export function readPico() {
  const html = fs.readFileSync(path.join(ROOT, "src/app.html"), "utf8");
  const block = html.slice(html.indexOf("const PICO_SVG = {"), html.indexOf("};", html.indexOf("const PICO_SVG = {")) + 1);
  return Function(`"use strict"; return (${block.slice(block.indexOf("{"))});`)();
}

const n = (v) => +(+v).toFixed(3);
const ellipse = (cx, cy, rx, ry) =>
  `M${n(cx - rx)},${n(cy)}a${n(rx)},${n(ry)} 0 1,0 ${n(2 * rx)},0a${n(rx)},${n(ry)} 0 1,0 ${n(-2 * rx)},0z`;
const rrect = (x, y, w, h, r) => {
  r = Math.min(r, w / 2, h / 2);
  return `M${n(x + r)},${n(y)}h${n(w - 2 * r)}a${n(r)},${n(r)} 0 0,1 ${n(r)},${n(r)}v${n(h - 2 * r)}a${n(r)},${n(r)} 0 0,1 ${n(-r)},${n(r)}h${n(-(w - 2 * r))}a${n(r)},${n(r)} 0 0,1 ${n(-r)},${n(-r)}v${n(-(h - 2 * r))}a${n(r)},${n(r)} 0 0,1 ${n(r)},${n(-r)}z`;
};
const color = (c) => {
  if (!c || c === "none") return null;
  if (c === "#fff") return "#FFFFFF";
  if (/^#[0-9a-f]{3}$/i.test(c)) return "#" + c.slice(1).split("").map((x) => x + x).join("").toUpperCase();
  return c.toUpperCase();
};

// Mini-analyseur : les dessins n'utilisent que g, path, circle, ellipse, rect et rotate()
function convert(svg) {
  const out = [];
  const stack = [{ attrs: {}, close: "" }];
  const re = /<(\/?)(g|path|circle|ellipse|rect)\b([^>]*?)(\/?)>/g;
  let m;
  const indent = () => "    ".repeat(stack.length);
  const parse = (s) => Object.fromEntries([...s.matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
  const openGroup = (a) => {
    const rot = /rotate\(([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\)/.exec(a.transform || "");
    if (rot) {
      out.push(`${indent()}<group android:rotation="${rot[1]}" android:pivotX="${rot[2]}" android:pivotY="${rot[3]}">`);
      return "</group>";
    }
    return "";
  };
  while ((m = re.exec(svg))) {
    const [, end, tag, rawAttrs, self] = m;
    if (end) { const top = stack.pop(); if (top.close) out.push(indent() + top.close); continue; }
    const own = parse(rawAttrs);
    const inherited = { ...stack[stack.length - 1].attrs };
    delete inherited.transform;
    const a = { ...inherited, ...own };
    if (tag === "g") { const close = openGroup(own); stack.push({ attrs: a, close }); continue; }
    let close = openGroup(own);
    if (close) stack.push({ attrs: {}, close });
    let d;
    if (tag === "path") d = a.d;
    else if (tag === "circle") d = ellipse(+a.cx, +a.cy, +a.r, +a.r);
    else if (tag === "ellipse") d = ellipse(+a.cx, +a.cy, +a.rx, +a.ry);
    else d = rrect(+(a.x || 0), +(a.y || 0), +a.width, +a.height, +(a.rx || 0));
    // Sans fill, SVG remplit en noir ; ici seuls des traits ouverts (surface nulle) en sont dépourvus
    const fill = a.fill === undefined ? (a.stroke ? null : "#000000") : color(a.fill);
    const stroke = color(a.stroke);
    const op = a.opacity !== undefined ? +a.opacity : 1;
    let x = `${indent()}<path android:pathData="${d.replace(/\s+/g, " ").trim()}"`;
    if (fill) x += ` android:fillColor="${fill}"` + (op < 1 ? ` android:fillAlpha="${op}"` : "");
    if (stroke) {
      x += ` android:strokeColor="${stroke}" android:strokeWidth="${a["stroke-width"] || 1}"`;
      if (op < 1) x += ` android:strokeAlpha="${op}"`;
      if (a["stroke-linecap"]) x += ` android:strokeLineCap="${a["stroke-linecap"]}"`;
    }
    out.push(x + " />");
    if (close) { stack.pop(); out.push(indent() + close); }
    void self;
  }
  return out.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const pico = readPico();
  for (const [nom, file] of Object.entries(WIDGET_ICONS)) {
    if (!pico[nom]) throw new Error("Dessin introuvable : " + nom);
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<!-- ${nom} : généré par tools/widget-icons.mjs depuis le dessin de l'appli (src/app.html) -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="32dp" android:height="32dp" android:viewportWidth="32" android:viewportHeight="32">
${convert(pico[nom])}
</vector>
`;
    fs.writeFileSync(path.join(ROOT, "android/res/drawable", file + ".xml"), xml);
    console.log("OK", file);
  }
}
