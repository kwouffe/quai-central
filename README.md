# Quai Central — Jeu Web de Gestion de Gare

Prototype de jeu web **mobile-first** (compatible smartphone portrait & paysage, avec **mode plein écran**) réalisé en **HTML5, CSS3 et JavaScript vanilla** sans aucune dépendance externe.

## Jouer en ligne

👉 **[https://kwouffe.github.io/quai-central/](https://kwouffe.github.io/quai-central/)**

## Principe du jeu

Prenez les commandes de **Quai Central** :
- **Remplissez vos trains** : tapez directement sur un train à quai pour appeler les voyageurs de la bonne ligne, ou **glissez-déposez** un groupe de voyageurs depuis le hall jusqu'au quai correspondant.
- **Validez les billets (`?`)** : tapez ou balayez les voyageurs sans billet pour les valider avant l'embarquement (`+10 €`).
- **Expédiez à l'heure** : remplissez une rame à **100 %** pour déclencher le bonus **Train Complet** et faire grimper votre multiplicateur de combo.
- **Gérez les imprévus** : voyageurs **VIP (×3)**, **groupes familiaux**, **heures de pointe (×1,5)** et **incidents de voie** à réparer en 3 taps.
- **Améliorez votre gare** : ouvrez le **Quai 4**, débloquez l'**Aiguillage Fixe** pour verrouiller un quai sur une ligne précise (`Q1–Q4`), installez une **Borne Express** automatique, rallongez vos rames, ouvrez le **Café du Hall** et boostez les **Haut-parleurs**.

## Compatibilité Smartphone & Plein écran

- Layout adaptatif **portrait** (quais en haut, hall en bas) et **paysage** (quais à gauche, hall à droite).
- Bouton **Plein écran** natif (Fullscreen API sur Android/Desktop) + mode immersif et manifeste PWA (`manifest.json`) pour ajout sur l'écran d'accueil iOS/Android.
- Sons synthétisés en temps réel via **Web Audio API** (aucun fichier audio ou librairie externe).

## Lancer en local

```bash
python3 -m http.server 8080
```

Puis ouvrir `http://localhost:8080`.
