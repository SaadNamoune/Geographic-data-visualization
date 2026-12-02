# Geographic data visualization : ArcGIS + D3.js

Tableau de bord interactif des wilayas d'Algérie (Master Infovis 2026, TP « Extending an ArcGIS + D3.js Dashboard »).

**Démo en ligne :** https://saadnamoune.github.io/Geographic-data-visualization/
· **Rapport :** [rapport.html](rapport.html) / [rapport.pdf](rapport.pdf)

![Tableau de bord](captures/01_tableau_de_bord.png)

| Fichier | Contenu |
|---|---|
| `ArcGIS_D3.html` | L'application, en un seul fichier (HTML + CSS + JavaScript), tâches 1 à 6 |
| `index.html` | Page d'accueil GitHub Pages (redirige vers l'application) |
| `rapport.html`, `rapport.pdf` | Rapport avec captures |
| `tools/tests_captures.js` | 46 tests automatiques dans Edge/Chrome + captures du rapport |
| `tools/generer_pdf.js` | Régénère `rapport.pdf` |
| `captures/` | Captures d'écran + `resultats_tests.json` |

## Ouvrir en local

VS Code → clic droit sur `ArcGIS_D3.html` → *Open with Live Server*. Il faut Internet (ArcGIS Maps SDK 5.2,
D3 7.9 et le fond de carte viennent de CDN).

Raccourcis : `Échap` efface la sélection · `F` loupe fisheye · `←` `→` wilaya voisine ouest / est ·
`Maj` + clic = ajouter à la comparaison.

## Contenu

1. **Données** : Blida ajoutée (coordonnées du centre-ville, valeurs illustratives).
2. **Couleurs** : une teinte par wilaya, la même partout ; palette lisible par les daltoniens, attribution optimisée pour les wilayas voisines.
3. **Camembert** : `d3.pie` + `d3.arc`, légende cliquable, part sélectionnée détachée.
4. **Barres** : `scaleBand` / `scaleLinear`, liste déroulante, axes nommés, tri.
5. **Synchronisation** : une seule règle (`data-wilaya`) pour toutes les vues + zoom de la carte.
6. **Barres dans la carte + fisheye** : un petit diagramme par wilaya ; loupe fisheye (Sarkar et Brown) qui déforme la carte
   elle-même (seconde vue ArcGIS zoomée + shader WebGL), marqueurs et diagrammes déformés par la même fonction.

En plus : un seul encadré à 8 vues (barres, camembert, bulles animées avec cartogramme de Dorling, treemap, écart à la moyenne,
coordonnées parallèles, tableau, comparaison), comparaison par glisser-déposer (y compris depuis la carte), tour guidé, recherche.

## Tests, captures et PDF

```bash
npm install playwright-core       # une seule fois (utilise Edge ou Chrome déjà installé)
node tools/tests_captures.js      # 46 tests + captures/
node tools/generer_pdf.js         # rapport.pdf
```
