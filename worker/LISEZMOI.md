# Pilote IA avec Cloudflare (gratuit)

Cloudflare offre chaque jour 10 000 « neurones » d'IA (Workers AI) sur son **plan gratuit**. Au-delà, la demande est simplement refusée jusqu'au lendemain : **rien n'est jamais facturé**, tant que vous ne passez pas à l'offre payante « Workers Paid ». N'ajoutez pas de carte bancaire.

Ordre de grandeur : le résumé du matin consomme environ 200 neurones, une question environ 150. Le relais est limité à 80 questions par jour au total, 10 par appareil.

Aucune clé n'est mise dans l'appli ni dans le dépôt : la clé du robot est rangée dans les secrets GitHub, et le relais n'a pas besoin de clé.

## 1. Créer le compte (5 minutes)

1. Allez sur <https://dash.cloudflare.com/sign-up>, saisissez votre e-mail et un mot de passe, puis validez l'e-mail reçu.
2. Si Cloudflare propose d'ajouter un site ou de choisir une offre, passez cette étape (aucun site n'est nécessaire).

## 2. Brancher l'IA sur le robot du matin

1. **Identifiant du compte** : dans le tableau de bord Cloudflare, menu **Compute (Workers) › Workers & Pages** : l'**Account ID** est affiché à droite. Copiez-le.
2. **Clé du robot** : en haut à droite, icône de profil › **Profile › API Tokens › Create Token**. Choisissez le modèle **Workers AI** › **Continue to summary** › **Create Token**. Copiez la clé affichée (elle n'est montrée qu'une fois).
3. Sur GitHub, dans le dépôt `pilote-fl` : **Settings › Secrets and variables › Actions › New repository secret**. Créez deux secrets :
   - `CF_ACCOUNT_ID` : l'identifiant du compte ;
   - `CF_API_TOKEN` : la clé du robot.
4. Onglet **Actions › Robot du matin › Run workflow** : le robot rédige l'essentiel du jour avec l'IA. Dans l'appli, la mention devient « Résumé généré par IA ».

## 3. Installer le relais « Demander à Pilote IA »

Dans PowerShell, depuis le dossier du projet (Node.js est déjà installé ; `npx` télécharge `wrangler`, l'outil de Cloudflare) :

```powershell
cd worker
```

```powershell
npx wrangler login
```

Une page Cloudflare s'ouvre : cliquez sur **Allow**.

```powershell
npx wrangler kv namespace create LIMITES
```

Copiez l'`id` affiché et collez-le à la place de `A_REMPLACER` dans `worker/wrangler.toml`.

```powershell
npx wrangler deploy
```

L'adresse du relais s'affiche, du type `https://pilote-ia.<votre-nom>.workers.dev`. Collez-la dans l'appli : tapez une question dans la barre du haut, choisissez « Demander à Pilote IA » › bouton **Brancher**, ou **Paramètres › Adresse du relais Pilote IA**. Pas besoin de nouvelle version.

**Sans `wrangler`** : tableau de bord Cloudflare › **Workers & Pages › Create › Create Worker** (nom `pilote-ia`) › **Deploy** › **Edit code** : collez le contenu de `worker/pilote-ia.js` › **Deploy**. Puis **Settings › Bindings** : ajoutez **Workers AI** (nom `AI`) et un **KV namespace** créé dans **Storage & Databases › KV** (nom `LIMITES`).

## Sécurité

- Le relais n'accepte que les demandes venant du site `tristanderoquefeuil-tech.github.io` et de l'appli Android.
- Il ne lit que les fichiers publics du site (`agent.json`, `news.json`, `cours.json`, `prix.json`).
- Pour tout arrêter : Cloudflare › Workers & Pages › `pilote-ia` › Settings › Delete.
