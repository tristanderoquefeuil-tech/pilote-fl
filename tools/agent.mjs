// Pilote IA : chaque matin, l'essentiel du jour pour un category manager fruits et légumes.
// Usage : node tools/agent.mjs docs/data/agent.json
// Exécuté par GitHub Actions (.github/workflows/agent.yml). Entièrement gratuit :
//  - données du site : docs/data/news.json, cours.json, prix.json et le calendrier des saisons (src/app.html) ;
//  - tendances : Google Trends France (flux public), Bluesky et Mastodon (API publiques sans clé), YouTube en option
//    (clé gratuite, vidéos et Shorts recettes de la semaine par produit), Pinterest en option (recherches qui montent) ;
//  - rédaction : Cloudflare Workers AI (offre gratuite, 10 000 « neurones » par jour) si les secrets
//    CF_ACCOUNT_ID et CF_API_TOKEN existent ; sinon sélection automatique par mots-clés, sans IA.
// Règles : aucun chiffre ni fait absent des données ; chaque point cite sa source ; si l'IA échoue, le fichier
// précédent est gardé.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OUT = process.argv[2] || "docs/data/agent.json";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.argv[3] || path.join(ROOT, "docs", "data"); // dossier des données du site
const { CF_ACCOUNT_ID, CF_API_TOKEN, YT_API_KEY, PINTEREST_TOKEN, PINTEREST_APP_ID, PINTEREST_APP_SECRET, PINTEREST_REFRESH_TOKEN } = process.env;
const MODELES = ["@cf/mistralai/mistral-small-3.1-24b-instruct", "@cf/google/gemma-4-26b-a4b-it"]; // gratuits, bons en français
const UA = "Mozilla/5.0 (compatible; PiloteFL-IA/1.0; +https://tristanderoquefeuil-tech.github.io/pilote-fl/)";
const MOIS_LONG = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const lire = (f) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8")); } catch { return null; } };
const norm = (t) => String(t).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const pctTxt = (x) => (x > 0 ? "+" : "") + (Math.round(x * 1000) / 10).toFixed(1).replace(".", ",") + " %";
const eurTxt = (x) => x.toFixed(2).replace(".", ",") + " €";

// ---------- Données du site ----------
const news = lire("news.json"), cours = lire("cours.json"), prix = lire("prix.json");
const ancien = (() => { try { return JSON.parse(fs.readFileSync(OUT, "utf8")); } catch { return null; } })();
const now = new Date(), m0 = now.getMonth(), m1 = (m0 + 1) % 12;
// Calendrier des saisons : tableau PRODUITS de l'appli (2 pleine saison France, 1 début/fin, 0 import)
const PRODUITS = (() => {
  try {
    const src = fs.readFileSync(path.join(ROOT, "src", "app.html"), "utf8");
    const bloc = src.slice(src.indexOf("const PRODUITS = ["), src.indexOf("];", src.indexOf("const PRODUITS = [")));
    return [...bloc.matchAll(/\["([^"]+)", "([^"]+)", "([012]{12})"/g)].map((m) => ({ nom: m[1], famille: m[2], mois: [...m[3]].map(Number) }));
  } catch { return []; }
})();
const enSaison = PRODUITS.filter((p) => p.mois[m0] === 2).map((p) => p.nom);
const arrivent = PRODUITS.filter((p) => p.mois[m0] < 2 && p.mois[m1] === 2).map((p) => p.nom);
const sortent = PRODUITS.filter((p) => p.mois[m0] === 2 && p.mois[m1] === 0).map((p) => p.nom);

// Cours d'achat : variation de la dernière semaine cotée (si cotation de moins de 3 semaines)
const faitsCours = [];
for (const c of (cours && cours.produits) || []) {
  const pts = c.points || [];
  if (pts.length < 2) continue;
  const a = pts[pts.length - 2], b = pts[pts.length - 1];
  if ((now - new Date(b.d)) / 864e5 > 21 || !(a.p > 0)) continue;
  faitsCours.push({ produit: c.produit, sem: b.s, prix: b.p, ev: b.p / a.p - 1, saison: enSaison.includes(c.produit) });
}
faitsCours.sort((x, y) => Math.abs(y.ev) - Math.abs(x.ev));
// Prix de vente au détail : dernier mois connu par rapport au mois précédent
const faitsPrix = [];
for (const p of (prix && prix.produits) || []) {
  const h = p.historique || [];
  if (h.length < 2 || !(h[h.length - 2].p > 0)) continue;
  faitsPrix.push({ produit: p.produit, mois: h[h.length - 1].m, prix: h[h.length - 1].p, ev: h[h.length - 1].p / h[h.length - 2].p - 1, source: p.source === "insee" ? "INSEE" : "Open Prices" });
}
faitsPrix.sort((x, y) => Math.abs(y.ev) - Math.abs(x.ev));

// ---------- Actualités : tri par thèmes métier ----------
const THEMES = [
  { id: "rappel", label: "Rappel produit", re: /rappel|retir[ée]|contamin|listeria|salmonell|e\.? ?coli|r[ée]sidus|pesticide|alerte sanitaire/i, poids: 6 },
  { id: "prix", label: "Prix et cours", re: /prix|cours|cotation|tarif|inflation|flamb|hausse|baisse|chute|march[ée] (de|du)|co[uû]t/i, poids: 4 },
  { id: "meteo", label: "Météo et récoltes", re: /m[ée]t[ée]o|gel\b|gel[ée]e|gr[êe]le|s[ée]cheresse|canicule|intemp[ée]rie|inondation|pluie|r[ée]colte|campagne|production|rendement|volumes?/i, poids: 4 },
  { id: "reglementation", label: "Réglementation", re: /\bloi\b|d[ée]cret|egalim|r[ée]glement|norme|[ée]tiquetage|origine france|interdi|douane|droits de douane|commission europ|minist[eè]re|mercosur|accord/i, poids: 4 },
  { id: "enseignes", label: "Enseignes et négociations", re: /n[ée]gociation|centrale|enseigne|leclerc|carrefour|intermarch|lidl|auchan|syst[eè]me u|aldi|casino|monoprix|promo|rayon|drive|marque/i, poids: 2 },
];
const FL = /fruit|l[ée]gume|tomate|pomme|poire|agrume|cl[ée]mentine|orange|citron|banane|kiwi|salade|endive|carotte|pomme de terre|melon|fraise|raisin|poireau|chou|courge|potiron|champignon|primeur|mara[iî]ch|arboricult|producteur/i;
const candidats = ((news && news.articles) || [])
  .filter((a) => (now - new Date(a.date)) / 864e5 <= 7)
  .map((a) => {
    const t = a.titre + " " + (a.resume || "");
    const themes = THEMES.filter((th) => th.re.test(t));
    const fl = (a.cats || []).includes("fl") || FL.test(t);
    let score = themes.reduce((s, th) => s + th.poids, 0) + (fl ? 3 : 0) - (now - new Date(a.date)) / 864e5;
    if (!fl && !themes.some((th) => th.id === "rappel" || th.id === "reglementation" || /n[ée]gociation|egalim/i.test(t))) score -= 6; // GMS sans lien avec le rayon
    return { ...a, themes, fl, score };
  })
  .filter((a) => a.themes.length)
  .sort((x, y) => y.score - x.score)
  .slice(0, 24);
// Une actu par sujet : évite deux articles sur le même rappel
const vus = [];
const distincts = candidats.filter((a) => {
  const mots = new Set(norm(a.titre).split(/[^a-z0-9]+/).filter((w) => w.length > 4));
  if (vus.some((v) => [...mots].filter((w) => v.has(w)).length >= 3)) return false;
  vus.push(mots); return true;
});

// ---------- Tendances ----------
async function getTexte(url, opts = {}) {
  const r = await fetch(url, { headers: { "User-Agent": UA, ...(opts.headers || {}) }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.text();
}
const ALIM = new RegExp("recette|cuisine|repas|plat\\b|soupe|velout|gratin|raclette|tartiflette|compote|confiture|tarte|cr[eê]pe|g[aâ]teau|salade|l[ée]gume|fruit|bio\\b|rappel conso|supermarch|" +
  PRODUITS.map((p) => norm(p.nom).replace(/[^a-z ]/g, "")).filter((n) => n.length > 3).join("|"), "i");
async function googleTrends() {
  const xml = await getTexte("https://trends.google.com/trending/rss?geo=FR");
  const out = [];
  for (const it of xml.match(/<item>[\s\S]*?<\/item>/g) || []) {
    const titre = (it.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "";
    const trafic = (it.match(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/) || [])[1] || "";
    const actus = [...it.matchAll(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/g)].map((m) => m[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim());
    if (ALIM.test(norm(titre + " " + actus.join(" ")))) out.push({ sujet: titre, trafic, actu: actus[0] || "" });
  }
  return out.slice(0, 8);
}
// Bluesky : messages publics en français des 7 derniers jours contre les 7 jours d'avant
const AMBIGUS = { Orange: "oranges", Avocat: "avocat recette", Pomme: "pommes", "Mâche": "salade de mâche", Datte: "dattes", Kaki: "kakis", Ail: "ail cuisine" };
const RECETTES = ["soupe", "velouté", "gratin", "raclette", "tartiflette", "pot-au-feu", "compote", "crumble", "potée"];
const NON_ALIM = /apple crumble|jeu vid[ée]o|nintendo|playstation|steam\b/i; // homonymes (jeux…)
const CUISINE = /recette|cuisin|mang[eé]|repas|plat|soupe|velout|au four|poel|march[eé] |primeur|potager|legume|fruit|dessert|gout|miam|diner|dejeuner|tarte|gateau|compote|confiture|salade|cru|cuit|epluch|vitamine|panier|courses/;
// Mots suivis sur les réseaux : tous les produits du calendrier, quelques produits « tendance » et des recettes de saison
const EXTRAS = ["patate douce", "potimarron", "butternut", "châtaigne", "grenade", "mangue", "ananas", "litchi", "avocat", "champignon", "panais", "topinambour", "chou kale"];
const TERMES = [...new Map([
  ...PRODUITS.map((p) => [AMBIGUS[p.nom] || p.nom.toLowerCase(), { terme: AMBIGUS[p.nom] || p.nom.toLowerCase(), produit: p.nom, type: p.famille === "Fruit" ? "fruit" : "légume", saison: p.mois[m0] === 2 }]),
  ...EXTRAS.map((t) => [AMBIGUS[t[0].toUpperCase() + t.slice(1)] || t, { terme: AMBIGUS[t[0].toUpperCase() + t.slice(1)] || t, produit: t, type: /grenade|mangue|ananas|litchi|ch[aâ]taigne|avocat/.test(t) ? "fruit" : "légume", saison: false }]),
  ...RECETTES.map((t) => [t, { terme: t, produit: t, type: "recette", saison: false }]),
]).values()];
const motExact = (q) => new RegExp("(^|[^a-z])" + norm(q).replace(/[^a-z ]/g, ".") + "s?([^a-z]|$)");
// Bluesky : messages publics en français contenant l'expression exacte, 7 derniers jours et 7 jours d'avant
async function bluesky() {
  const iso = (j) => new Date(Date.now() - j * 864e5).toISOString().replace(/\.\d+Z$/, "Z");
  const out = {};
  for (const { terme: q } of TERMES) {
    try {
      const u = (s, e) => `https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(q)}&lang=fr&limit=100&since=${s}${e ? "&until=" + e : ""}`;
      const mot = motExact(q); // la recherche Bluesky prend aussi les mots séparés
      const garder = (j) => (j.posts || []).filter((p) => p.record && p.record.text && mot.test(norm(p.record.text)) && CUISINE.test(norm(p.record.text)) && !NON_ALIM.test(p.record.text)); // contexte cuisine obligatoire (« avoir le melon », « la cerise sur le gâteau »…)
      const sem = garder(JSON.parse(await getTexte(u(iso(7)))));
      await pause(300);
      const av = garder(JSON.parse(await getTexte(u(iso(14), iso(7)))));
      await pause(300);
      const RECETTE = /recette|#|au four|cuisin|dessert|soupe|velout|gratin|tarte|po[eê]l/i;
      const ex = sem.filter((p) => p.record.text.length > 30).sort((x, y) => RECETTE.test(y.record.text) - RECETTE.test(x.record.text)).slice(0, 2).map((p) => ({
        texte: p.record.text.replace(/\s+/g, " ").slice(0, 160), lien: `https://bsky.app/profile/${p.author.handle}/post/${p.uri.split("/").pop()}`, reseau: "Bluesky",
      }));
      out[q] = { s: sem.length, a: av.length, ex };
    } catch (e) { console.warn("Bluesky", q, e.message); }
  }
  return out;
}
const decode = (t) => t.replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
// Mastodon : messages publics des mots-dièse cuisine et fruits et légumes (instance française, sans clé)
const MASTO = "https://piaille.fr";
const HASHTAGS = ["recette", "recettes", "cuisine", "legumes", "fruits", "fruitsetlegumes", "mangerdesaison", "potager", "faitmaison", "soupe", "veggie", "vegetarien"];
async function mastodon() {
  const limite = Date.now() - 14 * 864e5, posts = new Map();
  for (const tag of HASHTAGS) {
    let max = "";
    for (let page = 0; page < 5; page++) {
      try {
        const j = JSON.parse(await getTexte(`${MASTO}/api/v1/timelines/tag/${tag}?limit=40${max ? "&max_id=" + max : ""}`));
        await pause(300);
        if (!Array.isArray(j) || !j.length) break;
        for (const p of j) if (!p.language || p.language === "fr") posts.set(p.uri, p);
        max = j[j.length - 1].id;
        if (new Date(j[j.length - 1].created_at) < limite) break;
      } catch (e) { console.warn("Mastodon", tag, e.message); break; }
    }
  }
  const semaine = Date.now() - 7 * 864e5, out = {};
  const liste = [...posts.values()].filter((p) => new Date(p.created_at) >= limite).map((p) => ({ t: norm(p.content.replace(/<[^>]+>/g, " ")), brut: decode(p.content.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim(), d: new Date(p.created_at), lien: p.url || p.uri }));
  for (const { terme: q } of TERMES) {
    const mot = motExact(q);
    const m = liste.filter((p) => mot.test(p.t));
    const sem = m.filter((p) => p.d >= semaine);
    out[q] = { s: sem.length, a: m.length - sem.length, ex: sem.filter((p) => p.brut.length > 30).slice(0, 1).map((p) => ({ texte: p.brut.slice(0, 160), lien: p.lien, reseau: "Mastodon" })) };
  }
  console.log(`Mastodon : ${liste.length} messages lus`);
  return out;
}
async function youtube() {
  if (!YT_API_KEY) return [];
  const apres = new Date(Date.now() - 7 * 864e5).toISOString();
  const u = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&q=${encodeURIComponent("recette légumes OR recette fruits")}&regionCode=FR&relevanceLanguage=fr&order=viewCount&publishedAfter=${apres}&maxResults=10&key=${YT_API_KEY}`;
  const j = JSON.parse(await getTexte(u));
  return (j.items || []).map((v) => ({ titre: v.snippet.title.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&"), chaine: v.snippet.channelTitle, lien: "https://www.youtube.com/watch?v=" + v.id.videoId })).slice(0, 6);
}
// YouTube par produit : vidéos et Shorts recettes publiés cette semaine en France qui citent le produit dans leur titre.
// Quota gratuit : 10 000 unités par jour ; une recherche coûte 100 unités, d'où 45 recherches au plus (4 500 unités).
const vuesTxt = (n) => n >= 1e6 ? (Math.round(n / 1e5) / 10).toString().replace(".", ",") + " M de vues" : n.toLocaleString("fr-FR").replace(/\s/g, " ") + " vue" + (n > 1 ? "s" : "");
// Miniature YouTube (uniquement i.ytimg.com, image moyenne 320×180)
const miniature = (th) => { const u = ((th || {}).medium || (th || {}).high || (th || {}).default || {}).url || ""; return /^https:\/\/i\.ytimg\.com\//.test(u) ? u : ""; };
async function youtubeTermes() {
  if (!YT_API_KEY) return {};
  const apres = new Date(Date.now() - 7 * 864e5).toISOString(), out = {}, ids = [];
  const liste = [...TERMES].sort((a, b) => (b.saison - a.saison) || ((a.type === "recette") - (b.type === "recette"))).slice(0, 45);
  for (const t of liste) {
    try {
      const q = t.type === "recette" ? t.terme : t.terme + " recette";
      const j = JSON.parse(await getTexte(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&q=${encodeURIComponent(q)}&regionCode=FR&relevanceLanguage=fr&order=viewCount&publishedAfter=${apres}&maxResults=10&key=${YT_API_KEY}`));
      const mot = motExact(t.terme);
      const v = (j.items || []).filter((x) => x.id && x.id.videoId && x.snippet && mot.test(norm(decode(x.snippet.title))) && !NON_ALIM.test(x.snippet.title))
        .map((x) => ({ id: x.id.videoId, titre: decode(x.snippet.title), chaine: decode(x.snippet.channelTitle || ""), desc: decode(x.snippet.description || ""), image: miniature(x.snippet.thumbnails) }));
      out[t.terme] = { n: v.length, vues: 0, videos: v };
      v.forEach((x) => ids.push(x.id));
      await pause(150);
    } catch (e) { console.warn("YouTube", t.terme, e.message); if (/HTTP 40[03]/.test(e.message)) break; } // clé refusée ou quota épuisé : on s'arrête
  }
  // Nombre de vues : une requête (1 unité) pour 50 vidéos
  const vues = {};
  for (let i = 0; i < ids.length; i += 50) {
    try {
      const j = JSON.parse(await getTexte(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids.slice(i, i + 50).join(",")}&key=${YT_API_KEY}`));
      for (const x of j.items || []) vues[x.id] = +((x.statistics || {}).viewCount) || 0;
    } catch (e) { console.warn("YouTube vues", e.message); }
  }
  for (const k of Object.keys(out)) {
    out[k].videos.forEach((x) => { x.vues = vues[x.id] || 0; });
    out[k].videos.sort((a, b) => b.vues - a.vues);
    out[k].vues = out[k].videos.reduce((t, x) => t + x.vues, 0);
  }
  console.log(`YouTube : ${Object.values(out).reduce((t, x) => t + x.n, 0)} vidéos de la semaine sur ${Object.keys(out).length} sujets`);
  return out;
}
// Pinterest : recherches qui montent en France (API officielle, application Pinterest validée nécessaire).
// Jeton : PINTEREST_TOKEN, ou renouvelé à chaque passage avec PINTEREST_APP_ID, PINTEREST_APP_SECRET et PINTEREST_REFRESH_TOKEN.
async function pinterestJeton() {
  if (PINTEREST_APP_ID && PINTEREST_APP_SECRET && PINTEREST_REFRESH_TOKEN) {
    try {
      const r = await fetch("https://api.pinterest.com/v5/oauth/token", {
        method: "POST", signal: AbortSignal.timeout(20000),
        headers: { Authorization: "Basic " + Buffer.from(`${PINTEREST_APP_ID}:${PINTEREST_APP_SECRET}`).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: PINTEREST_REFRESH_TOKEN }).toString(),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.access_token) return j.access_token;
      console.warn("Pinterest : jeton non renouvelé (HTTP " + r.status + ")");
    } catch (e) { console.warn("Pinterest : jeton non renouvelé,", e.message); }
  }
  return PINTEREST_TOKEN || "";
}
async function pinterest() {
  const jeton = await pinterestJeton();
  if (!jeton) return [];
  const j = JSON.parse(await getTexte("https://api.pinterest.com/v5/trends/keywords/FR/top/growing?limit=50", { headers: { Authorization: "Bearer " + jeton } }));
  const out = (j.trends || []).filter((t) => t.keyword && ALIM.test(norm(t.keyword)))
    .map((t) => ({ mot: String(t.keyword).trim(), semaine: +t.pct_growth_wow || 0, mois: +t.pct_growth_mom || 0, an: +t.pct_growth_yoy || 0 })).slice(0, 12);
  console.log(`Pinterest : ${out.length} recherches alimentaires qui montent`);
  return out;
}
const sans = async (f, nom) => { try { return await f(); } catch (e) { console.warn(nom, "indisponible :", e.message); return []; } };
const [trends, bs, ma, yt] = [await sans(googleTrends, "Google Trends"), await sans(bluesky, "Bluesky"), await sans(mastodon, "Mastodon"), await sans(youtube, "YouTube")];
const ytT = (await sans(youtubeTermes, "YouTube par produit")) || {}, pin = await sans(pinterest, "Pinterest");
// Base de comparaison YouTube : le passage précédent (s'il n'y en a pas, pas de hausse inventée)
const ytAvant = (ancien && ancien.youtubeTermes) || {};
const pinDe = (terme) => { const m = motExact(terme); return pin.find((p) => m.test(norm(p.mot))); };
// Réseaux : publications de la semaine (messages Bluesky + Mastodon, vidéos YouTube) et comparaison avec la semaine d'avant
const reseaux = TERMES.map((t) => {
  const b = bs[t.terme] || { s: 0, a: 0, ex: [] }, m = ma[t.terme] || { s: 0, a: 0, ex: [] }, y = (ytT && ytT[t.terme]) || { n: 0, vues: 0, videos: [] };
  const ya = ytAvant[t.terme] ? +ytAvant[t.terme].n || 0 : y.n;
  const exY = y.videos.slice(0, 1).map((v) => ({ texte: `${v.titre} (${v.chaine}${v.vues ? ", " + vuesTxt(v.vues) : ""})`, lien: "https://www.youtube.com/watch?v=" + v.id, reseau: "YouTube" }));
  return { ...t, semaine: b.s + m.s + y.n, avant: b.a + m.a + ya, bluesky: b.s, mastodon: m.s, youtube: y.n, youtubeVues: y.vues, exemples: [...[...m.ex, ...b.ex].slice(0, 2), ...exY] };
}).filter((r) => r.semaine > 0).sort((x, y) => y.semaine - x.semaine);
// Un même message ne sert d'exemple qu'une fois
const dejaVus = new Set();
for (const r of reseaux) r.exemples = r.exemples.filter((e) => !dejaVus.has(e.lien) && dejaVus.add(e.lien));
// « Ce qui monte » : au moins 5 messages et nettement plus que la semaine d'avant
const bsky = reseaux.filter((b) => b.semaine >= 5 && b.semaine >= b.avant * 1.3 + 2).sort((x, y) => y.semaine / (y.avant + 3) - x.semaine / (x.avant + 3)).slice(0, 6);

// ---------- Bulles de la page Tendances ----------
// Taille (force) : volume de messages de la semaine ; sens : comparaison avec la semaine d'avant
const maxSem = Math.max(1, ...reseaux.map((r) => r.semaine));
const sensDe = (s, a) => (!a ? "nouveau" : s / a - 1 >= 0.1 ? "hausse" : s / a - 1 <= -0.1 ? "baisse" : "stable");
const trafic = (t) => +String(t).replace(/[^\d]/g, "") || 0;
const bullesBase = [
  ...reseaux.filter((r) => r.semaine >= 3).slice(0, 16).map((r) => ({
    sujet: r.terme, type: r.type, saison: r.saison, semaine: r.semaine, avant: r.avant, sens: sensDe(r.semaine, r.avant),
    evolution: r.avant ? Math.round((r.semaine / r.avant - 1) * 100) : null,
    force: Math.max(18, Math.round(100 * Math.sqrt(r.semaine / maxSem))),
    sources: [
      r.bluesky ? { nom: "Bluesky", n: r.bluesky, lien: `https://bsky.app/search?q=${encodeURIComponent(r.terme)}` } : null,
      r.mastodon ? { nom: "Mastodon", n: r.mastodon, lien: (r.exemples.find((e) => e.reseau === "Mastodon") || {}).lien || "" } : null,
      r.youtube ? { nom: "YouTube", n: `${r.youtube} vidéo${r.youtube > 1 ? "s" : ""}${r.youtubeVues ? ", " + vuesTxt(r.youtubeVues) : ""}`, lien: `https://www.youtube.com/results?search_query=${encodeURIComponent(r.type === "recette" ? r.terme : r.terme + " recette")}&sp=EgIIAw%253D%253D` } : null,
      pinDe(r.terme) ? { nom: "Pinterest", n: `${pinDe(r.terme).mois > 0 ? "+" : ""}${Math.round(pinDe(r.terme).mois)} % de recherches sur un mois`, lien: "https://trends.pinterest.com/" } : null,
    ].filter(Boolean),
    exemples: r.exemples,
  })),
  // Pinterest : recherches qui montent, hors produits déjà en bulle
  ...pin.filter((p) => !reseaux.filter((r) => r.semaine >= 3).slice(0, 16).some((r) => motExact(r.terme).test(norm(p.mot)))).slice(0, 3).map((p) => ({
    sujet: p.mot, type: "recherche", saison: false, semaine: null, avant: null, sens: "hausse", evolution: p.mois > 0 ? Math.round(p.mois) : null,
    force: Math.min(100, 30 + Math.round(Math.log10(Math.max(0, p.mois) + 1) * 20)),
    sources: [{ nom: "Pinterest", n: `${p.mois > 0 ? "+" : ""}${Math.round(p.mois)} % sur un mois`, lien: "https://trends.pinterest.com/" }],
    exemples: [],
  })),
  ...trends.slice(0, 4).map((t) => ({
    sujet: t.sujet, type: "recherche", saison: false, semaine: null, avant: null, sens: "hausse", evolution: null,
    force: Math.min(100, 30 + Math.round(Math.log10(trafic(t.trafic) + 1) * 15)),
    sources: [{ nom: "Google Trends", n: t.trafic, lien: "https://trends.google.fr/trending?geo=FR" }],
    exemples: t.actu ? [{ texte: t.actu, lien: "", reseau: "Google Actualités" }] : [],
  })),
].map((b, i) => ({ id: "B" + (i + 1), ...b }));
const signalDe = (b) => b.type === "recherche" ? `recherche en hausse sur ${b.sources[0].nom === "Pinterest" ? "Pinterest" : "Google"} en France (${b.sources[0].n})` : `${b.semaine} publications cette semaine sur les réseaux (${b.avant} la semaine d'avant)`;
function resumeRegles(b) {
  if (b.type === "recherche") return b.sources[0].nom === "Pinterest" ? "Ce sujet fait partie des recherches qui montent sur Pinterest en France : les gens préparent leurs prochains repas." : "Ce sujet fait partie des recherches qui montent sur Google aujourd'hui en France.";
  const qui = b.type === "recette" ? "Cette recette" : "Ce produit";
  return { nouveau: `${qui} apparaît dans les conversations cette semaine.`, hausse: `On en parle de plus en plus sur les réseaux.`, baisse: `On en parle moins que la semaine dernière.`, stable: `On en parle autant que la semaine dernière.` }[b.sens];
}

// ---------- Contexte (seule matière autorisée pour l'IA) ----------
const lignesCours = faitsCours.slice(0, 10).map((f) => `- ${f.produit} : ${eurTxt(f.prix)}/kg HT départ station en semaine ${f.sem.split("-S")[1]} (${pctTxt(f.ev)} sur une semaine)${f.saison ? ", en pleine saison France" : ""} [source : Commission européenne]`);
const lignesPrix = faitsPrix.slice(0, 8).map((f) => `- ${f.produit} : ${eurTxt(f.prix)}/kg TTC en rayon en ${MOIS_LONG[+f.mois.slice(5) - 1]} (${pctTxt(f.ev)} sur un mois) [source : ${f.source}]`);
const contexte = [
  `Date : ${now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris" })}.`,
  `Calendrier des saisons (France) — en pleine saison en ${MOIS_LONG[m0]} : ${enSaison.join(", ") || "aucun"} ; arrivent en saison en ${MOIS_LONG[m1]} : ${arrivent.join(", ") || "aucun"} ; sortent de saison : ${sortent.join(", ") || "aucun"} [source : calendrier Pilote F&L].`,
  "ACTUALITÉS (numérotées) :",
  ...distincts.map((a, i) => `[${i + 1}] ${a.titre} — ${a.source}, ${new Date(a.date).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}${a.resume ? ". " + a.resume : ""}`),
  "COURS D'ACHAT :", ...(lignesCours.length ? lignesCours : ["- aucune cotation récente"]),
  "PRIX DE VENTE AU DÉTAIL :", ...(lignesPrix.length ? lignesPrix : ["- aucun"]),
  "TENDANCES GOOGLE (recherches en hausse en France, filtrées alimentation) :", ...(trends.length ? trends.map((t) => `- « ${t.sujet} » (${t.trafic} recherches)${t.actu ? " — " + t.actu : ""}`) : ["- aucune recherche alimentaire dans le top du jour"]),
  "RÉSEAUX SOCIAUX (messages publics en français sur Bluesky et Mastodon, 7 derniers jours contre 7 jours d'avant) — en hausse :", ...(bsky.length ? bsky.map((b) => `- « ${b.terme} » : ${b.semaine} messages contre ${b.avant}`) : ["- pas de hausse nette"]),
  "Les plus cités sur les réseaux cette semaine :", ...reseaux.slice(0, 8).map((r) => `- « ${r.terme} » : ${r.semaine} messages (${r.avant} la semaine d'avant)`),
  "BULLES À COMMENTER (sujets suivis sur les réseaux, numérotés) :", ...(bullesBase.length ? bullesBase.map((b) => `[${b.id}] « ${b.sujet} » (${b.type}${b.saison ? ", en pleine saison" : ""}) : ${signalDe(b)}${b.exemples.length ? " ; exemples : " + b.exemples.map((e) => "« " + e.texte.slice(0, 120) + " »").join(" ; ") : ""}`) : ["- aucune"]),
  ...(yt.length ? ["YOUTUBE (vidéos recettes les plus vues de la semaine) :", ...yt.map((v) => `- ${v.titre} (${v.chaine})`)] : []),
].join("\n");

// Chiffres présents dans le contexte : toute phrase de l'IA qui en cite un autre est écartée
const nombres = (t) => (String(t).match(/\d+(?:[.,]\d+)?/g) || []).map((n) => n.replace(",", ".").replace(/\.0+$/, ""));
const autorises = new Set(nombres(contexte));
const fiable = (t) => typeof t === "string" && t.trim().length > 8 && nombres(t).every((n) => autorises.has(n) || +n <= 7);

// ---------- Version sans IA (mots-clés) ----------
const POURQUOI = {
  rappel: "Rappel ou alerte sanitaire : vérifiez si vos magasins ont reçu les lots concernés et retirez-les du rayon.",
  prix: "Mouvement de prix : à surveiller pour vos prix d'achat, votre marge et vos prix en rayon.",
  meteo: "Météo ou récolte : les volumes et la qualité disponibles peuvent changer dans les semaines qui viennent.",
  reglementation: "Règle nouvelle ou en discussion : elle peut toucher l'étiquetage, l'origine ou vos négociations.",
  enseignes: "Ce que font les enseignes : utile pour situer vos prix et vos opérations face à la concurrence.",
};
const versEssentiel = (a, pourquoi) => ({ titre: a.titre, source: a.source, lien: a.lien, date: a.date, theme: a.themes[0].label, pourquoi: pourquoi || POURQUOI[a.themes[0].id] });
function actionsRegles() {
  const out = [];
  const hausse = faitsCours.find((f) => f.ev >= 0.08), baisse = faitsCours.find((f) => f.ev <= -0.08 && f.saison);
  if (baisse) out.push({ texte: `Mettre en avant ${baisse.produit} : en pleine saison et cours d'achat en baisse (${pctTxt(baisse.ev)} sur une semaine).`, source: "Commission européenne" });
  if (hausse) out.push({ texte: `Surveiller la marge sur ${hausse.produit} : cours d'achat en hausse (${pctTxt(hausse.ev)} sur une semaine).`, source: "Commission européenne" });
  const rappel = distincts.find((a) => a.themes[0].id === "rappel");
  if (rappel) out.push({ texte: `Vérifier en magasin les produits concernés par le rappel : « ${rappel.titre} ».`, source: rappel.source });
  if (arrivent.length) out.push({ texte: `Préparer l'arrivée en saison de ${arrivent.slice(0, 4).join(", ")} en ${MOIS_LONG[m1]} (assortiment, place en rayon).`, source: "calendrier Pilote F&L" });
  if (sortent.length) out.push({ texte: `Réduire les commandes de ${sortent.slice(0, 3).join(", ")}, qui sortent de saison.`, source: "calendrier Pilote F&L" });
  const top = bsky[0];
  if (top) out.push({ texte: `Profiter de l'intérêt pour « ${top.terme} » (${top.semaine} messages sur les réseaux cette semaine contre ${top.avant}) : mise en avant ou idée recette en rayon.`, source: "Bluesky et Mastodon" });
  const pv = faitsPrix.find((f) => Math.abs(f.ev) >= 0.05);
  if (pv) out.push({ texte: `Comparer votre prix de ${pv.produit} au prix moyen en rayon : ${eurTxt(pv.prix)}/kg (${pctTxt(pv.ev)} sur un mois).`, source: pv.source });
  const doux = faitsCours.find((f) => f.saison && f.ev < 0);
  if (doux && doux !== baisse) out.push({ texte: `${doux.produit} est en pleine saison et son cours d'achat baisse (${pctTxt(doux.ev)}) : bon candidat pour une promo.`, source: "Commission européenne" });
  return out.slice(0, 3);
}
function ideeRayon(r) {
  if (r.type === "recette") return `Implantation croisée « ${r.terme} » : regrouper les fruits et légumes de la recette avec une fiche recette.`;
  return r.saison ? `Mettre « ${r.terme} » en tête de rayon avec une idée recette : produit en pleine saison.` : `Rendre « ${r.terme} » plus visible en rayon (bout de gondole, idée recette).`;
}
function tendancesRegles() {
  return [
    ...bsky.slice(0, 4).map((b) => ({ sujet: b.terme, signal: `${b.semaine} messages cette semaine sur les réseaux (${b.avant} la semaine d'avant)`, idee: ideeRayon(b), source: "Bluesky et Mastodon", lien: `https://bsky.app/search?q=${encodeURIComponent(b.terme)}` })),
    ...trends.slice(0, 2).map((t) => ({ sujet: t.sujet, signal: `recherche en hausse sur Google (${t.trafic})`, idee: "", source: "Google Trends", lien: "https://trends.google.fr/trending?geo=FR" })),
  ];
}

// ---------- Rédaction par l'IA (Cloudflare Workers AI) ----------
const CONSIGNE = `Tu es « Pilote IA », l'assistant d'un category manager fruits et légumes en grande distribution (GMS) en France.
Tu ne dois utiliser QUE les informations fournies. N'invente aucun chiffre, aucun fait, aucun nom. Si une information manque, n'en parle pas.
Écris en français simple, phrases courtes, sans jargon.
Réponds uniquement par un objet JSON, sans texte autour, de cette forme :
{"essentiel":[{"id":<numéro de l'actualité>,"pourquoi":"<une phrase : pourquoi ça concerne un category manager fruits et légumes>"}],
 "actions":[{"texte":"<action concrète pour la semaine>","source":"<source exacte entre crochets dans les données>"}],
 "tendances":[{"sujet":"<produit ou recette>","signal":"<ce que montrent les données>","idee":"<idée de mise en avant en rayon>","source":"Bluesky et Mastodon, Google Trends ou YouTube"}],
 "bulles":[{"id":"<identifiant B1, B2…>","resume":"<une phrase : de quoi parlent les gens à ce sujet, d'après les exemples>","idee":"<une idée concrète de mise en avant en rayon>"}]}
"bulles" : une entrée pour CHAQUE sujet de la liste BULLES À COMMENTER. Si un sujet n'a manifestement rien à voir avec l'alimentation, mets "resume":"hors sujet".
Règles : "essentiel" contient 3 à 6 actualités VRAIMENT importantes pour le métier (prix et cours, météo et récoltes, réglementation, enseignes et négociations, rappels produits), par ordre d'importance ; écarte la finance, la bourse, le sport, le marketing sans lien avec les fruits et légumes.
"actions" contient exactement 3 actions, chacune appuyée sur une donnée fournie. "tendances" contient 0 à 4 éléments, seulement à partir des tendances fournies ; liste vide s'il n'y a rien d'alimentaire.`;
async function appelIA() {
  for (const modele of MODELES) {
    try {
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/ai/run/${modele}`, {
        method: "POST",
        headers: { Authorization: "Bearer " + CF_API_TOKEN, "Content-Type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "system", content: CONSIGNE }, { role: "user", content: contexte }], max_tokens: 2800, temperature: 0.2 }),
        signal: AbortSignal.timeout(90000),
      });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error("HTTP " + r.status + " " + JSON.stringify(j.errors || "").slice(0, 200));
      const rep = j.result && j.result.response;
      const obj = typeof rep === "object" ? rep : JSON.parse(String(rep).slice(String(rep).indexOf("{"), String(rep).lastIndexOf("}") + 1));
      return { obj, modele };
    } catch (e) { console.warn("IA", modele, ":", e.message); }
  }
  return null;
}

let sortie;
const base = { maj: now.toISOString(), mois: MOIS_LONG[m0] };
if (CF_ACCOUNT_ID && CF_API_TOKEN) {
  const ia = await appelIA();
  if (!ia) {
    if (ancien) { console.log("IA indisponible : le résumé précédent est gardé."); process.exit(0); }
  } else {
    const o = ia.obj || {};
    const essentiel = (Array.isArray(o.essentiel) ? o.essentiel : [])
      .map((e) => ({ a: distincts[(+e.id || 0) - 1], p: e.pourquoi }))
      .filter((e, i, arr) => e.a && arr.findIndex((x) => x.a === e.a) === i)
      .map((e) => versEssentiel(e.a, fiable(e.p) ? e.p.trim() : null)).slice(0, 6);
    const actions = (Array.isArray(o.actions) ? o.actions : []).filter((a) => fiable(a.texte) && a.source).map((a) => ({ texte: a.texte.trim(), source: String(a.source).replace(/^\[?source ?: ?|\]$/gi, "").trim() })).slice(0, 3);
    const sujetsOk = norm([...bsky.map((b) => b.terme), ...trends.map((t) => t.sujet), ...yt.map((v) => v.titre)].join(" | "));
    const tendances = (Array.isArray(o.tendances) ? o.tendances : [])
      .filter((t) => t.sujet && sujetsOk.includes(norm(t.sujet).slice(0, 12)) && fiable(t.signal) && (!t.idee || fiable(t.idee)))
      .map((t) => ({ sujet: t.sujet, signal: t.signal, idee: t.idee || "", source: t.source || "", lien: /bluesky|mastodon|r[ée]seau/i.test(t.source) ? `https://bsky.app/search?q=${encodeURIComponent(t.sujet)}` : /youtube/i.test(t.source) ? (yt[0] || {}).lien || "" : "https://trends.google.fr/trending?geo=FR" })).slice(0, 4);
    for (const x of Array.isArray(o.bulles) ? o.bulles : []) {
      const b = bullesBase.find((y) => y.id === String(x.id).trim());
      if (!b) continue;
      if (/hors sujet/i.test(x.resume || "")) { b.hors = true; continue; }
      if (fiable(x.resume)) { b.resume = x.resume.trim(); b.ia = true; }
      if (fiable(x.idee)) { b.idee = x.idee.trim(); b.ia = true; }
    }
    if (essentiel.length >= 3) {
      sortie = { ...base, mode: "ia", modele: ia.modele, essentiel, actions: actions.length ? actions : actionsRegles(), tendances: tendances.length || !bsky.length ? tendances : tendancesRegles() };
    } else if (ancien) { console.log("Réponse de l'IA inutilisable : le résumé précédent est gardé."); process.exit(0); }
  }
}
if (!sortie) {
  const essentiel = distincts.slice(0, 5).map((a) => versEssentiel(a));
  sortie = { ...base, mode: "regles", essentiel, actions: actionsRegles(), tendances: tendancesRegles() };
}
// Données brutes des tendances (affichées en détail et lues par le relais « Demander à Pilote IA »)
sortie.reseaux = reseaux.slice(0, 12).map((r) => ({ terme: r.terme, type: r.type, saison: r.saison, semaine: r.semaine, avant: r.avant, bluesky: r.bluesky, mastodon: r.mastodon, youtube: r.youtube, exemples: r.exemples }));
sortie.sources = { trends, youtube: yt, pinterest: pin };
// Recettes de la fiche produit : pour chaque produit de l'appli, les 3 vidéos recettes françaises les plus vues de la semaine,
// tirées des recherches YouTube déjà faites ci-dessus (aucune recherche en plus, donc rien de plus sur le quota).
// « avec » = les autres produits de l'appli cités dans le titre ou la description (idée de vente associée du Studio promo).
const NOMS_PRODUIT = PRODUITS.map((p) => ({ nom: p.nom, mots: [...new Set([...p.nom.split("/").map((x) => x.trim()), ...(p.nom === "Champignon de Paris" ? ["champignon"] : []), ...(p.nom === "Pêche / nectarine" ? ["brugnon"] : [])])].map(norm) }));
const produitsCites = (texte) => {
  let t = " " + norm(texte).replace(/[^a-z]+/g, " ") + " ";
  const trouves = [];
  t = t.replace(/ pommes? de ?$/, " "); // description coupée juste avant « terre »
  if (/ pommes? de terre /.test(t)) { trouves.push("Pomme de terre"); t = t.replace(/ pommes? de terre /g, " "); }
  if (/ tomates? cerises? /.test(t)) { trouves.push("Tomate"); t = t.replace(/ tomates? cerises? /g, " "); }
  for (const p of NOMS_PRODUIT) if (p.nom !== "Pomme de terre" && p.mots.some((m) => new RegExp(" " + m.replace(/[^a-z]+/g, " ").trim() + "(s|x)? ").test(t))) trouves.push(p.nom);
  return trouves;
};
const FRANCAIS = /\b(recette|facile|rapide|maison|avec|pour|sans|soupe|veloute|gratin|tarte|poelee|salade|de|du|des|la|le|les|au|aux|et)\b/i; // texte déjà sans accents
const recettes = {};
for (const t of TERMES) {
  const y = ytT && ytT[t.terme], nom = (PRODUITS.find((p) => p.nom === t.produit) || {}).nom;
  if (!y || !nom || !y.videos.length) continue;
  const liste = y.videos.filter((v) => v.vues > 0 && produitsCites(v.titre).includes(nom) && FRANCAIS.test(norm(v.titre)) && CUISINE.test(norm(v.titre + " " + v.desc))).slice(0, 3)
    .map((v) => ({ titre: v.titre, chaine: v.chaine, vues: v.vues, lien: "https://www.youtube.com/watch?v=" + v.id, image: v.image, le: now.toISOString().slice(0, 10), avec: produitsCites(v.titre + " " + v.desc).filter((n) => n !== nom).slice(0, 4) }));
  if (liste.length) recettes[nom] = liste;
}
// Produits que YouTube n'a pas pu rechercher ce matin (quota épuisé, panne) : on garde leurs recettes du passage précédent
// tant qu'elles ont moins de 8 jours (relevé du « le »), sans jamais inventer de vidéo.
const recAvant = (ancien && ancien.recettes) || {};
for (const [k, l] of Object.entries(recAvant)) {
  const t = TERMES.find((x) => x.produit === k);
  if (recettes[k] || (t && ytT && ytT[t.terme]) || !Array.isArray(l)) continue;
  const garde = l.filter((v) => v && v.titre && (now - new Date(v.le || (ancien && ancien.maj) || 0)) / 864e5 < 8 && produitsCites(v.titre).includes(k));
  if (garde.length) recettes[k] = garde.map((v) => ({ ...v, le: v.le || String((ancien && ancien.maj) || "").slice(0, 10) }));
}
if (Object.keys(recettes).length) { sortie.recettes = recettes; console.log(`Recettes : ${Object.keys(recettes).length} produits avec des vidéos de la semaine`); }
// Vidéos YouTube par sujet, gardées pour la comparaison du prochain passage (celles d'avant si YouTube n'a pas répondu)
const ytGarde = Object.keys(ytT || {}).length ? Object.fromEntries(Object.entries(ytT).map(([k, v]) => [k, { n: v.n, vues: v.vues }])) : ytAvant;
if (Object.keys(ytGarde).length) sortie.youtubeTermes = ytGarde;
sortie.bulles = bullesBase.filter((b) => !b.hors).map((b) => ({ ...b, signal: signalDe(b), resume: b.resume || resumeRegles(b), idee: b.idee || ideeRayon({ ...b, terme: b.sujet, produit: b.sujet }), ia: !!b.ia }));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(sortie, null, 1) + "\n");
console.log(`${OUT} : ${sortie.essentiel.length} actus, ${sortie.actions.length} actions, ${sortie.tendances.length} tendances, ${sortie.bulles.length} bulles (mode ${sortie.mode}${sortie.modele ? ", " + sortie.modele : ""}).`);
