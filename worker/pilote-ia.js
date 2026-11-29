// Relais « Demander à Pilote IA » (Cloudflare Worker, offre gratuite).
// Reçoit une question de l'appli, lit les données publiques du site (agent.json, news.json, cours.json, prix.json)
// et fait répondre Workers AI en s'appuyant seulement sur ces données.
// Aucune clé : le modèle est appelé par la liaison « AI » du Worker. Sur le plan gratuit, au-delà de
// 10 000 neurones par jour, Cloudflare refuse la demande : rien n'est jamais facturé.
const SITE = "https://tristanderoquefeuil-tech.github.io/pilote-fl/";
const ORIGINES = ["https://tristanderoquefeuil-tech.github.io", "null"]; // site et appli Android (page locale)
const MODELES = ["@cf/mistralai/mistral-small-3.1-24b-instruct", "@cf/google/gemma-4-26b-a4b-it"];
const PAR_APPAREIL = 10, PAR_IP = 20, PAR_JOUR = 80; // questions par jour

const CONSIGNE = `Tu es « Pilote IA », l'assistant d'un category manager fruits et légumes en grande distribution en France.
Réponds UNIQUEMENT à partir des DONNÉES ci-dessous (actualités, cours d'achat, prix de vente, saisons, tendances).
N'invente aucun chiffre, aucun fait, aucun nom. Si la réponse n'est pas dans les données, dis-le simplement
(« Je n'ai pas cette information dans les données du jour ») et propose où la chercher.
Cite la source entre parenthèses après chaque fait, par exemple (source : Commission européenne) ou (source : FreshPlaza).
Français simple, phrases courtes, 120 mots au maximum. Pas de titre, pas de tableau.`;

const json = (obj, status, cors) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors } });
const lire = async (f) => { try { const r = await fetch(SITE + "data/" + f, { cf: { cacheTtl: 900, cacheEverything: true } }); return r.ok ? await r.json() : null; } catch { return null; } };
const pct = (x) => (x > 0 ? "+" : "") + (Math.round(x * 1000) / 10).toFixed(1).replace(".", ",") + " %";
const eur = (x) => x.toFixed(2).replace(".", ",") + " €";

async function donnees() {
  const [agent, news, cours, prix] = await Promise.all(["agent.json", "news.json", "cours.json", "prix.json"].map(lire));
  const l = [];
  if (agent) {
    l.push("L'ESSENTIEL DU JOUR :", ...(agent.essentiel || []).map((e) => `- ${e.titre} (${e.source}) : ${e.pourquoi}`));
    l.push("ACTIONS DE LA SEMAINE :", ...(agent.actions || []).map((a) => `- ${a.texte} (source : ${a.source})`));
    l.push("TENDANCES :", ...(agent.tendances || []).map((t) => `- ${t.sujet} : ${t.signal} (source : ${t.source})`));
  }
  if (news && news.articles) l.push("ACTUALITÉS RÉCENTES :", ...news.articles.slice(0, 40).map((a) => `- ${a.titre} (${a.source}, ${a.date.slice(0, 10)})${a.resume ? " : " + a.resume.slice(0, 160) : ""}`));
  if (cours && cours.produits) {
    l.push("COURS D'ACHAT (prix départ station, € HT/kg, source : Commission européenne) :");
    for (const c of cours.produits) {
      const p = c.points || [], b = p[p.length - 1], a = p[p.length - 2];
      if (b) l.push(`- ${c.produit} : ${eur(b.p)} semaine ${b.s}${a && a.p > 0 ? ` (${pct(b.p / a.p - 1)} sur une semaine)` : ""}`);
    }
  }
  if (prix && prix.produits) {
    l.push("PRIX MOYENS DE VENTE EN RAYON (€ TTC/kg) :");
    for (const p of prix.produits) l.push(`- ${p.produit} : ${eur(p.prix)} en ${p.periode} (source : ${p.source === "insee" ? "INSEE" : "Open Prices"})`);
  }
  return l.join("\n").slice(0, 14000);
}

// Compteurs du jour (stockage KV gratuit) ; renvoie faux si une limite est atteinte
async function compter(env, cles) {
  if (!env.LIMITES) return true;
  const jour = new Date().toISOString().slice(0, 10);
  const vals = await Promise.all(cles.map(([k]) => env.LIMITES.get(`${jour}:${k}`)));
  if (cles.some(([, max], i) => +(vals[i] || 0) >= max)) return false;
  await Promise.all(cles.map(([k], i) => env.LIMITES.put(`${jour}:${k}`, String(+(vals[i] || 0) + 1), { expirationTtl: 172800 })));
  return true;
}

export default {
  async fetch(req, env) {
    const origine = req.headers.get("Origin") || "";
    const cors = ORIGINES.includes(origine) ? { "Access-Control-Allow-Origin": origine, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", Vary: "Origin" } : {};
    if (req.method === "OPTIONS") return new Response(null, { status: ORIGINES.includes(origine) ? 204 : 403, headers: cors });
    if (req.method !== "POST" || !ORIGINES.includes(origine)) return json({ erreur: "Accès réservé à l'appli Pilote F&L." }, 403, cors);
    let q = "", appareil = "";
    try { const b = await req.json(); q = String(b.question || "").trim().slice(0, 400); appareil = String(b.appareil || "").replace(/[^a-z0-9-]/gi, "").slice(0, 40); } catch {}
    if (q.length < 3) return json({ erreur: "Posez une question un peu plus longue." }, 400, cors);
    const ip = req.headers.get("CF-Connecting-IP") || "?";
    if (!(await compter(env, [["tous", PAR_JOUR], ["ip:" + ip, PAR_IP], ["app:" + (appareil || ip), PAR_APPAREIL]])))
      return json({ erreur: `Limite de questions atteinte pour aujourd'hui (${PAR_APPAREIL} par appareil). Revenez demain !` }, 429, cors);
    const contexte = await donnees();
    for (const modele of MODELES) {
      try {
        const r = await env.AI.run(modele, {
          messages: [{ role: "system", content: CONSIGNE + "\n\nDONNÉES DU JOUR :\n" + contexte }, { role: "user", content: q }],
          max_tokens: 450, temperature: 0.2,
        });
        const rep = String((r && r.response) || "").trim();
        if (rep) return json({ reponse: rep, modele }, 200, cors);
      } catch (e) { console.log("IA", modele, e && e.message); }
    }
    return json({ erreur: "Pilote IA ne peut pas répondre pour le moment (quota gratuit du jour atteint ou service indisponible). Réessayez plus tard." }, 503, cors);
  },
};
