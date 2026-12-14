---
translated_by: machine
---

{#intro}

La tentative officielle de mémoire collective a été scellée. Une archive publique ne dure que si elle est conçue pour survivre aux personnes qui l'ont lancée.

## Conçu pour survivre à ses auteurs {#survival}

DeepTunisia n'appartient à aucun parti politique, aucun ministère, aucun groupe médiatique commercial et aucune ligne éditoriale de bailleur. Le jeu de données vit en YAML en texte brut sous contrôle de version, le graphe complet s'exporte en JSON et CSV sur [/data](/data), et chaque modification laisse un diff public sur [/corrections](/corrections).

Il n'existe aucune base de comptes à saisir, aucune table d'utilisateurs à réquisitionner et aucun paywall entre un lecteur et une source. Chaque ressource — polices et cartes comprises — est servie localement sans aucune requête vers un tiers.

## Où va réellement le soutien {#priorities}

Ajouter des fiches coûte peu et coûte de moins en moins cher. La vérification humaine indépendante, non. La véritable contrainte d'une archive fondée sur la preuve n'est jamais le volume, mais la capacité de lecteurs qualifiés à ouvrir les documents primaires et vérifier chaque affirmation ligne par ligne.

Le soutien est consacré à cinq priorités, dans cet ordre :

1. **Vérification humaine indépendante.** Ouvrir les sources citées sur les relations impliquant des personnes nommées et les fiches contestées afin de passer d'une simple note à une vérification humaine documentée.
2. **Sources primaires du journal officiel.** Indexer les décrets et parutions au JORT afin que les dates de mandat reposent sur le texte officiel plutôt que sur la presse secondaire.
3. **Traduction humaine en arabe et en français.** Remplacer les brouillons automatiques par une prose vérifiée par des personnes sur les notices, résumés et notes d'analyse.
4. **Examen juridique indépendant.** Évaluer l'exposition juridique liée à un graphe d'entités nommées et aux contributions publiques avant l'ouverture de la couche de discussion.
5. **Hébergement statique et miroirs résilients.** Assurer une distribution redondante et des instantanés d'archives des URL citées contre la disparition des liens.

## Ce qui reste volontairement hors liste {#not-funded}

Une couche de génération automatique de prose par IA au-dessus du graphe est volontairement exclue. Produire du volume avant d'avoir la capacité de vérification reproduirait précisément le bruit que ce registre cherche à corriger. Sur [/investigate](/investigate), la recherche parcourt le graphe et cite directement les fiches.

## L'Agora et l'identité en douze mots {#agora}

La couche de discussion — [/agora](/agora) — est construite mais pas encore ouverte. Son principe est simple : la discussion reste ancrée à la fiche, qui demeure visible à l'écran.

Pour ne jamais imposer de choix entre participation et sécurité personnelle, l'Agora n'utilise ni e-mail, ni mot de passe, ni compte serveur. L'identité repose sur une paire de clés générée localement à partir de douze mots BIP-39 tirés aléatoirement, jamais transmis ni récupérables par l'opérateur.

La spécification décrit également un budget de publication glissant et un délai de retenue de dix minutes avant parution. **Ces deux mécanismes sont spécifiés sur le papier et ne sont pas encore câblés dans le système en production** ; leur mise en œuvre attend l'examen juridique et l'ouverture publique.

## Gouvernance et contact {#contact}

Aucun bailleur ne peut fixer les cibles de recherche, modifier le classement d'une preuve, retarder une publication ou orienter les conclusions éditoriales. Chaque financement et ses conditions sont publiés sur [/about](/about).

Pour un partenariat de vérification, un archivage institutionnel, un examen juridique ou un soutien, écrivez à `contact@deeptunisia.org`.
