# Étendre le catalogue AniList

Pour ajouter des personnages sans rééquilibrer les cartes existantes, préparer l'import :

```powershell
node --import tsx scripts/import-characters.mts --limit 10000 --preserve-existing --stage-only
```

Les pages sont enregistrées dans le staging et l'aperçu est écrit dans
`.import/staged-preview.json`. Le catalogue public et les pools de boosters restent inchangés.
Une interruption se reprend avec la même commande.

Le mode `--preserve-existing` insère uniquement les personnages absents de la base. Aucune
carte ni œuvre existante n'est réécrite : identifiants, numéros, raretés, statistiques, noms
et images restent inchangés, même si AniList les modifie ou ne les renvoie plus.
Les nouveaux personnages reçoivent les raretés et statistiques prévues par les réglages actuels,
selon leur popularité dans le catalogue agrandi. Leurs numéros suivent le dernier numéro existant.
Le nombre d'ajouts est limité aux places restantes pour atteindre l'objectif total.

Après vérification de l'aperçu, publier le staging sans rappeler AniList :

```powershell
node --import tsx scripts/import-characters.mts --limit 10000 --preserve-existing --finalize-only
```

La publication est transactionnelle, revérifie les cartes existantes sous verrou et actualise
`catalog.size`. Le script recalcule ensuite les pools des boosters avec leurs filtres habituels.
Les collections, découvertes, annonces et soldes des joueurs ne sont pas modifiés par l'import.
Le wiki détecte le nouvel import finalisé pour renouveler son cache sans redéploiement.

Pour une simulation sans aucune écriture en base, utiliser `--dry-run` à la place de
`--stage-only`. Cette simulation charge le catalogue de départ pour calculer les vrais ajouts.


## Fool Night : sélection préparée le 30/11/2026

AniList 213457 (ANIME) : 43 personnages récupérés, 21 sélectionnés avec image, aucun id manquant.
Raretés validées : 1 Légendaire, 2 Épiques, 2 Rares, 3 Peu communes et 13 Communes.
Le catalogue existant n’a pas pu être comparé : la connexion configurée dans `.env.local` répond
« tenant/user not found ». Aucune écriture de production n’a été effectuée.

Après correction de la connexion, lancer cet aperçu en lecture seule :

```powershell
npx tsx scripts/import-media.mts --media 213457 --ids '305110,305111,330905,330907,402253,330904,402254,402333,402334,413361,402255,402335,402336,412191,413475,403768,403771,403770,413416,413478,413480' --rarity '305110=LEGENDARY,305111=EPIC,330905=EPIC,330907=RARE,402253=RARE,330904=UNCOMMON,402254=UNCOMMON,402333=UNCOMMON,402334=COMMON,413361=COMMON,402255=COMMON,402335=COMMON,402336=COMMON,412191=COMMON,413475=COMMON,403768=COMMON,403771=COMMON,403770=COMMON,413416=COMMON,413478=COMMON,413480=COMMON' --draft --dry-run
```

Relire `.import/media-213457.json` pour les personnages déjà présents (notamment Toshirou Kamiya).
Après accord explicite pour écrire en production, retirer seulement `--dry-run` et garder `--draft`.
Une carte existante n’est jamais modifiée par ce script : sa rareté se règle dans `/admin/catalogue`.
