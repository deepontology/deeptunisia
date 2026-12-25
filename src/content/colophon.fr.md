---
translated_by: machine
---

{#intro}

DeepTunisia est construit par un seul mainteneur travaillant avec un essaim coordonné d'assistants IA. Ce fait est énoncé clairement, car la manière dont une archive est fabriquée détermine comment un lecteur doit l'auditer.

## Un mainteneur, des modèles en parallèle {#what}

L'application, la chaîne de compilation, les validateurs, les vues temporelles et l'infrastructure de recherche ont été écrits par un humain dirigeant plusieurs modèles de langage en parallèle via OpenCode. Chaque semaine active, plusieurs assistants rédigent, vérifient, testent et révisent le même dépôt en parallèle.

Cet effet de levier explique l'ampleur du projet : une personne seule ne peut autrement maintenir un graphe historique sourcé, une interface trilingue temporelle, des études préenregistrées et un compilateur d'exigences probatoires. Le contrôle éditorial reste unique. Aucun modèle ne surveille l'actualité seul, n'intègre une fiche sans validation ou ne publie de version.

## Typographie, design et confidentialité {#type}

L'interface est composée en **OpenMono** — la police monospace open source d'Anomaly basée sur Iosevka — associée à **IBM Plex Sans Arabic** pour l'arabe et à **Inter** à l'intérieur des canevas graphiques denses afin d'éviter la troncature des étiquettes.

Chaque police, fond de carte, icône et fichier de données est **auto-hébergé**. Le site n'effectue aucune requête vers un domaine tiers : aucune police distante, aucun CDN de ressources tiers, aucun traceur analytique. Notre hébergeur (Cloudflare) exécute un contrôle de sécurité qui pose un cookie, divulgué sur [/introduction](/introduction) ; le parcours de lecture d'un visiteur n'est jamais communiqué à un prestataire analytique tiers.

Le système visuel propose trois éditions de presse — Sombre N&B (`Eclipse`), Papier chaud (`Paper`) et Blanc N&B pur (`Daylight`) — en suivant par défaut le thème du système d'exploitation. Dans chaque édition, les teintes des couches institutionnelles et les quatre styles de trait probatoire restent fixes afin que l'habillage ne repeigne jamais la preuve.

## Le compilateur est l'épistémologie {#paper}

Le contrat est détaillé dans l'[article système](/deeptunisia-release-paper-v1.0.pdf) et la [note de version V1.0.0](/deeptunisia-release-paper-v1.0.0.pdf) : *The Epistemology Is the Compiler*.

Demander aux éditeurs de se souvenir d'une règle de preuve échoue sous la pression. DeepTunisia compile donc la règle dans la porte de compilation. Chaque affirmation porte sa source, sa provenance et sa base (`documented`, `reported`, `inferred` ou `unsubstantiated`). La compilation échoue immédiatement en cas de manquement :

- une affirmation sans source
- une déduction sans raisonnement ni critère de réfutation
- une affirmation faible sans nommer qui la porte
- un intervalle de dates impossible ou inversé
- un lien d'influence qui ne s'ancre sur rien de documenté

Le jeu de données peut encore être incomplet lorsque ses sources le sont, mais il ne peut pas enfreindre silencieusement son contrat de preuve. Voir [/methodology](/methodology) pour la saisie et [/about](/about) pour la couverture réelle de relecture.

## Ce que les modèles ne font pas {#not}

Aucune affirmation n'entre dans le graphe publié parce qu'un modèle l'a écrite. [/investigate](/investigate) parcourt le graphe et cite directement les fiches sans générer de prose. Le fil de presse associe un titre à une entité par correspondance déterministe, jamais par modèle de langage.

Les modèles interviennent sur trois périmètres délimités et signalés :

- **Brouillons de traduction.** Les textes marqués `translated_by: machine` ou `model-reviewed` ont été produits par modèle sans relecture humaine. Seul `human` garantit une relecture humaine. Les comptes par niveau sont publiés séparément sur [/about](/about) sans jamais être additionnés.
- **Propositions de recherche.** Les fiches candidates dans `data/contrib/` peuvent être ébauchées avec assistance. Elles restent hors du graphe canonique tant qu'un humain ne vérifie pas la source citée.
- **Code et outillage.** L'application et les scripts sont coécrits sous licence MIT ; les sources citées restent soumises à leurs propres conditions.

## Relecture humaine assistée par IA {#review}

Un relecteur humain peut s'aider de modèles pour repérer un numéro de JORT, détecter une contradiction de date ou comparer une notice à un décret. La responsabilité reste entièrement humaine. Une fiche ne devient `verified` que lorsqu'une personne ouvre la source citée dans le cadre de `source-check`. Les fiches publiques portent des étiquettes de rôle plutôt que des noms personnels ; l'historique complet vit dans le contrôle de version.

## Pourquoi les chiffres restent sans complaisance {#why}

Les machines proposent ; les humains vérifient. La seconde moitié est celle qui compte, et presque rien n'a encore reçu de second regard indépendant. L'état par défaut reste `unflagged`, les vérifications indépendantes sont à zéro, et la prose analytique longue n'est pas traduite automatiquement en silence afin que la fluidité ne passe jamais pour une validation. Voir [/support](/support) pour les cinq priorités de vérification.

## Comment tout vérifier {#how}

- Chaque page de contenu indique son niveau `translated_by` en en-tête.
- Chaque fiche du graphe affiche sa `basis`, ses citations et — pour `inferred` — son critère de réfutation.
- Chaque correction factuelle apparaît automatiquement sur [/corrections](/corrections) depuis le contrôle de version.

Si vous réutilisez le graphe, conservez la `basis` attachée à chaque affirmation. Retirer le critère de réfutation d'une déduction ou présenter une rumeur non étayée comme un décret trahit la source.
