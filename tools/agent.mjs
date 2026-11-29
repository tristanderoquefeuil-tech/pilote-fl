// Pilote IA : chaque matin, l'essentiel du jour pour un category manager fruits et légumes.
// Usage : node tools/agent.mjs docs/data/agent.json
// Exécuté par GitHub Actions (.github/workflows/agent.yml). Entièrement gratuit :
//  - données du site : docs/data/news.json, cours.json, prix.json et le calendrier des saisons (src/app.html) ;
//  - tendances : Google Trends France (flux public), Bluesky (API publique sans clé), YouTube en option (clé gratuite) ;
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
const { CF_ACCOUNT_ID, CF_API_TOKEN, YT_API_KEY } = process.env;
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
const CUISINE = /recette|cuisin|mang|repas|plat|soupe|velout|four|po[eê]l|marche|march[ée]|saison|potager|jardin|legume|fruit|dessert|gout|miam|diner|dejeuner/;
async function bluesky() {
  const iso = (j) => new Date(Date.now() - j * 864e5).toISOString().replace(/\.\d+Z$/, "Z");
  const termes = [...new Set([...enSaison.map((n) => AMBIGUS[n] || n.toLowerCase()), ...RECETTES])].slice(0, 32);
  const out = [];
  for (const q of termes) {
    try {
      const u = (s, e) => `https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(q)}&lang=fr&limit=100&since=${s}${e ? "&until=" + e : ""}`;
      // On ne compte que les messages qui contiennent l'expression exacte (la recherche Bluesky prend aussi les mots séparés)
      const mot = new RegExp("(^|[^a-z])" + norm(q).replace(/[^a-z ]/g, ".") + "s?([^a-z]|$)");
      const garder = (j) => (j.posts || []).filter((p) => p.record && p.record.text && mot.test(norm(p.record.text)) && !NON_ALIM.test(p.record.text));
      const sem = garder(JSON.parse(await getTexte(u(iso(7)))));
      await pause(400);
      const av = garder(JSON.parse(await getTexte(u(iso(14), iso(7)))));
      await pause(400);
      const ex = sem.filter((p) => p.record.text.length > 30 && CUISINE.test(norm(p.record.text))).slice(0, 2).map((p) => ({
        texte: p.record.text.replace(/\s+/g, " ").slice(0, 160),
        lien: `https://bsky.app/profile/${p.author.handle}/post/${p.uri.split("/").pop()}`,
      }));
      out.push({ terme: q, semaine: sem.length, avant: av.length, exemples: ex });
    } catch (e) { console.warn("Bluesky", q, e.message); }
  }
  // « Ce qui monte » : au moins 5 messages et nettement plus que la semaine d'avant
  return out.filter((b) => b.semaine >= 5 && b.semaine >= b.avant * 1.3 + 2).sort((x, y) => y.semaine / (y.avant + 3) - x.semaine / (x.avant + 3)).slice(0, 6);
}
async function youtube() {
  if (!YT_API_KEY) return [];
  const apres = new Date(Date.now() - 7 * 864e5).toISOString();
  const u = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&q=${encodeURIComponent("recette légumes OR recette fruits")}&regionCode=FR&relevanceLanguage=fr&order=viewCount&publishedAfter=${apres}&maxResults=10&key=${YT_API_KEY}`;
  const j = JSON.parse(await getTexte(u));
  return (j.items || []).map((v) => ({ titre: v.snippet.title.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&"), chaine: v.snippet.channelTitle, lien: "https://www.youtube.com/watch?v=" + v.id.videoId })).slice(0, 6);
}
const sans = async (f, nom) => { try { return await f(); } catch (e) { console.warn(nom, "indisponible :", e.message); return []; } };
const [trends, bsky, yt] = [await sans(googleTrends, "Google Trends"), await sans(bluesky, "Bluesky"), await sans(youtube, "YouTube")];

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
  "BLUESKY (messages publics en français, 7 derniers jours contre 7 jours d'avant) :", ...(bsky.length ? bsky.map((b) => `- « ${b.terme} » : ${b.semaine} messages contre ${b.avant}`) : ["- pas de hausse nette"]),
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
  if (top) out.push({ texte: `Profiter de l'intérêt pour « ${top.terme} » (${top.semaine} messages Bluesky cette semaine contre ${top.avant}) : mise en avant ou idée recette en rayon.`, source: "Bluesky" });
  const pv = faitsPrix.find((f) => Math.abs(f.ev) >= 0.05);
  if (pv) out.push({ texte: `Comparer votre prix de ${pv.produit} au prix moyen en rayon : ${eurTxt(pv.prix)}/kg (${pctTxt(pv.ev)} sur un mois).`, source: pv.source });
  const doux = faitsCours.find((f) => f.saison && f.ev < 0);
  if (doux && doux !== baisse) out.push({ texte: `${doux.produit} est en pleine saison et son cours d'achat baisse (${pctTxt(doux.ev)}) : bon candidat pour une promo.`, source: "Commission européenne" });
  return out.slice(0, 3);
}
function tendancesRegles() {
  return [
    ...bsky.slice(0, 3).map((b) => ({ sujet: b.terme, signal: `${b.semaine} messages cette semaine sur Bluesky (${b.avant} la semaine d'avant)`, idee: "", source: "Bluesky", lien: `https://bsky.app/search?q=${encodeURIComponent(b.terme)}` })),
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
 "tendances":[{"sujet":"<produit ou recette>","signal":"<ce que montrent les données>","idee":"<idée de mise en avant en rayon>","source":"Bluesky, Google Trends ou YouTube"}]}
Règles : "essentiel" contient 3 à 6 actualités VRAIMENT importantes pour le métier (prix et cours, météo et récoltes, réglementation, enseignes et négociations, rappels produits), par ordre d'importance ; écarte la finance, la bourse, le sport, le marketing sans lien avec les fruits et légumes.
"actions" contient exactement 3 actions, chacune appuyée sur une donnée fournie. "tendances" contient 0 à 4 éléments, seulement à partir des tendances fournies ; liste vide s'il n'y a rien d'alimentaire.`;
async function appelIA() {
  for (const modele of MODELES) {
    try {
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/ai/run/${modele}`, {
        method: "POST",
        headers: { Authorization: "Bearer " + CF_API_TOKEN, "Content-Type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "system", content: CONSIGNE }, { role: "user", content: contexte }], max_tokens: 1600, temperature: 0.2 }),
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
      .map((t) => ({ sujet: t.sujet, signal: t.signal, idee: t.idee || "", source: t.source || "", lien: /bluesky/i.test(t.source) ? `https://bsky.app/search?q=${encodeURIComponent(t.sujet)}` : /youtube/i.test(t.source) ? (yt[0] || {}).lien || "" : "https://trends.google.fr/trending?geo=FR" })).slice(0, 4);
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
sortie.sources = { trends, bluesky: bsky, youtube: yt };
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(sortie, null, 1) + "\n");
console.log(`${OUT} : ${sortie.essentiel.length} actus, ${sortie.actions.length} actions, ${sortie.tendances.length} tendances (mode ${sortie.mode}${sortie.modele ? ", " + sortie.modele : ""}).`);
