# Pilote F&L

Boîte à outils du category manager fruits et légumes : analyse express des ventes, studio promo, atelier assortiment, atelier com, cours d'achat réels, simulateur de marge, saisonnalité et veille (Pilote IA, actualités, tendances).

Sur téléphone, 5 onglets : Accueil, Promo, Assortiment, Prix, Tendances ; les Actualités s'ouvrent par le bouton journal du haut et l'Analyse express par le bouton vert. Affichage **Simple** par défaut (Paramètres › Affichage : **Expert** pour réafficher les outils avancés) et mise en route en 3 questions au premier lancement.

- **Site** : https://tristanderoquefeuil-tech.github.io/pilote-fl/
- **Appli Android** : https://github.com/tristanderoquefeuil-tech/pilote-fl/releases/latest/download/PiloteFL.apk

Les saisies (opérations, rendez-vous, relevés de prix…) restent sur l'appareil de l'utilisateur ; les fichiers de ventes analysés ne sont jamais enregistrés ni envoyés. Les données d'exemple sont fictives.

## Organisation

| Dossier | Contenu |
|---|---|
| `src/` | Sources de l'application (`app.html`, styles, logo) et script d'assemblage `build-web.js` |
| `docs/` | Site publié sur GitHub Pages (généré), cours (`data/cours.json`) et `version.json` |
| `android/` | Projet de l'appli Android (WebView) et script de compilation `build.sh` |
| `tools/cours.mjs` | Récupère les cours réels de la Commission européenne |
| `tools/prix.mjs` | Récupère les prix de vente au détail réels (INSEE, Open Prices) |
| `tools/news.mjs` | Récupère les actualités fruits et légumes et GMS (flux RSS publics) |
| `tools/agent.mjs` | Pilote IA : l'essentiel du jour, les actions de la semaine et les tendances (`docs/data/agent.json`) |
| `.github/workflows/robot.yml` | Robot du matin : vers 6 h, actualités, cours, prix puis Pilote IA ; ensuite les actualités toutes les 3 heures jusqu'à 21 h |
| `worker/` | Relais Cloudflare gratuit pour « Demander à Pilote IA » (voir `worker/LISEZMOI.md`) |

## Cours réels

Source : Commission européenne, [Agri-food Data Portal](https://agridata.ec.europa.eu/extensions/API_Documentation/fruitandvegetables.html) (prix moyen départ station, France, hebdomadaire). Le robot du matin (`robot.yml`) les met à jour chaque jour ; on peut le lancer à la main depuis l'onglet **Actions**.

## Pilote IA (gratuit)

Chaque matin, le robot du matin (`robot.yml`), après avoir mis à jour les autres données, lit les actus, les cours, les prix et le calendrier des saisons, puis choisit les 3 à 6 actus qui comptent pour le rayon fruits et légumes, avec 3 actions pour la semaine et « ce qui monte » et les produits les plus cités sur les réseaux (Google Trends France, Bluesky, Mastodon ; YouTube en option). L'essentiel s'affiche sur l'Accueil (les questions se posent dans la barre du haut), et les tendances dans l'onglet **Tendances** (bulles), avec un résumé et une idée de mise en avant rédigés par l'IA pour chaque sujet.

- **Sans réglage** : sélection automatique par mots-clés, sans IA.
- **Avec l'IA gratuite de Cloudflare** (Workers AI, 10 000 neurones par jour, jamais facturé sur le plan gratuit) : ajoutez dans GitHub › Settings › Secrets and variables › Actions les secrets `CF_ACCOUNT_ID` et `CF_API_TOKEN` (voir `worker/LISEZMOI.md`).
- **Questions à Pilote IA** (dans la barre du haut, la même que la recherche de produit) : relais Cloudflare gratuit à installer une fois (`worker/LISEZMOI.md`) ; son adresse se colle dans l'appli (bouton Brancher ou Paramètres), sans nouvelle version.
- **YouTube (option, gratuit)** : vidéos et Shorts recettes publiés cette semaine en France, produit par produit (nombre de vidéos et de vues), ajoutés aux bulles de l'onglet Tendances. Clé gratuite, sans carte bancaire :
  1. Sur [console.cloud.google.com](https://console.cloud.google.com), créez un projet (par ex. « pilote-fl »).
  2. Menu « API et services › Bibliothèque » : cherchez **YouTube Data API v3** et cliquez sur **Activer**.
  3. « API et services › Identifiants › Créer des identifiants › Clé API ». Copiez la clé (vous pouvez la restreindre à YouTube Data API v3).
  4. Sur GitHub : dépôt › **Settings › Secrets and variables › Actions › New repository secret**, nom `YT_API_KEY`, valeur : la clé.
  5. Onglet **Actions › Robot du matin › Run workflow** (tournée complète) pour un premier essai. Le robot fait au plus 45 recherches par jour, sous le quota gratuit de 10 000 unités.
- **Pinterest (option, gratuit, sur validation)** : recherches alimentaires qui montent en France, en bulles grises et dans le détail des produits. Il faut un compte Pinterest professionnel (gratuit) et une application déclarée sur [developers.pinterest.com](https://developers.pinterest.com) (« My apps › Connect app »), validée par Pinterest ; l'accès aux tendances peut être réservé à certains partenaires. Une fois l'application acceptée, générez un jeton d'accès (droit `user_accounts:read`) et ajoutez-le en secret `PINTEREST_TOKEN` (il expire au bout de 30 jours). Pour qu'il se renouvelle seul, ajoutez plutôt `PINTEREST_APP_ID`, `PINTEREST_APP_SECRET` et `PINTEREST_REFRESH_TOKEN`. Si Pinterest refuse, le robot continue sans.

Règles : aucun chiffre absent des données (les phrases de l'IA qui en citent un autre sont écartées), chaque point cite sa source, et si l'IA échoue le résumé précédent est gardé. GitHub Models, prévu au départ, a été arrêté par GitHub le 30 juillet 2026.

## Publier une nouvelle version

1. Modifier les sources dans `src/`, puis assembler : `node src/build-web.js`.
2. Augmenter `versionCode` et `versionName` dans `android/AndroidManifest.xml`, puis compiler : `bash android/build.sh`.
3. Reporter le même numéro dans `docs/version.json`.
4. Publier : `git commit` + `git push`, puis créer une release avec l'APK :
   `gh release create v3.5 android/PiloteFL.apk --title "Pilote F&L 3.5" --notes "…"`

Au démarrage, l'appli Android compare sa version à `docs/version.json` et propose d'installer la nouvelle.
