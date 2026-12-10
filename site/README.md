# Site vitrine Gesti-Scolaire

Site de présentation (publicité) de Gesti-Scolaire : HTML, CSS et JavaScript simples, sans étape de construction.

| Fichier | Rôle |
|---|---|
| `index.html` | Page d'accueil |
| `contact/index.html` | Formulaire de démonstration |
| `css/site.css` | Mise en page et couleurs (variables en haut du fichier) |
| `js/config.js` | **Seul fichier à régler** : adresse de l'application, de l'API, téléphone, WhatsApp, email |
| `js/main.js` | Menu mobile, onglets, galerie de documents, vidéo et envoi du formulaire |
| `images/ecrans/`, `images/documents/` | Captures de l'application et documents (données fictives) |
| `images/partage-2.jpg` | Image affichée quand le lien est partagé (WhatsApp, Facebook) |
| `video/` | Présentation de 2 min 30, chargée seulement au clic |
| `fonts/` | Polices Gabarito et Atkinson Hyperlegible Next, hébergées sur le site |

Les images sont gardées une semaine par les navigateurs : pour en remplacer une, donnez-lui un nouveau nom.

## Formulaire « Demander une démonstration »
Les demandes sont envoyées à l'API (`POST /api/v1/public/demande-demo/`) et apparaissent dans la console de l'équipe,
onglet **Demandes**. Pour que le navigateur accepte l'envoi, l'adresse du site doit figurer dans la variable
`CORS_ALLOWED_ORIGINS` du service API sur Render.

## Voir le site en local
```
cd site
python -m http.server 8080
```
puis ouvrir http://localhost:8080

## Déploiement (Render, site statique)
Service `gesti-school-site` dans `render.yaml` : dossier racine `site`, aucune commande de construction, dossier publié `.`.
