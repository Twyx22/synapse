# Synapse

![Synapse — Independent intelligence. Collective execution.](assets/brand/banner.svg)

**Coordonner des agents indépendants. Relire leur travail. Garder le contrôle.**

Runtime collaboratif pour [OpenCode](https://opencode.ai/), créé par [Matthieu Simon (Twyx22)](https://github.com/Twyx22).

[English](README.md) · [Installation](#installation) · [Documentation](#documentation)

Synapse est un plugin OpenCode V2 pour le travail qui gagne à être mené par plus d'un agent : un plan devient un graphe de dépendances, les tâches indépendantes s'exécutent en parallèle, leurs résultats reviennent dans la session principale. Les workers peuvent échanger des messages, livrer des résultats et demander des revues indépendantes. L'historique reste sur ta machine, scoped par projet.

L'objectif n'est pas de multiplier les agents, mais de les utiliser lorsqu'ils apportent un bénéfice. Les workers restent en lecture seule par défaut. Les revues, les mesures de consommation et les propositions d'amélioration ne déclenchent ni déploiement ni changement de modèle automatique, et un patch relu n'est jamais mergé automatiquement.

## Installation

**Depuis les sources** (Node.js 22+, npm) :

```sh
npm ci
npm test
npm run typecheck
npm run setup -- --global --dry-run   # aperçu
npm run setup -- --global             # enregistrement global
```

Pour un seul projet : `npm run setup -- --project /chemin/absolu`. Redémarre OpenCode puis vérifie `synapse_version`, `synapse_doctor` et `npm run health -- --project /chemin/absolu`.

**Depuis une release Linux** : télécharge les fichiers de la même release (ZIP versionné, `install.sh` et `SHA256SUMS.txt`), ferme OpenCode puis, par exemple pour la v2.1.2 :

```sh
sha256sum -c SHA256SUMS.txt
unzip Synapse-OpenCode-v2.1.2.zip
bash synapse-opencode/scripts/install-synapse.sh Synapse-OpenCode-v2.1.2.zip
```

Garde un chemin d'installation stable ; installation et rollback : [docs/INSTALLATION.md](docs/INSTALLATION.md). Sans OpenCode : `npm run demo` (adaptateur simulé).

## Documentation

Les moteurs v2 (analyse de plan, routage par profils d'agents sous allowlist, budgets hiérarchiques, policies candidates, benchmark A–E, mémoire sémantique) sont opt-in et documentés dans [docs/V2.md](docs/V2.md) — par défaut, le comportement v1 est bit-identique.

Le [README principal](README.md) donne la vue produit ; les guides détaillés vivent dans [docs/](docs/README.md) — [installation](docs/INSTALLATION.md), [contrats de tâches](docs/CONTRACTS.md), [capacité et verrous](docs/OPERATING.md), [stockage](docs/STORAGE.md), [patchs relus](docs/CONTRIBUTIONS.md), [expériences](docs/EXPERIMENTS.md), [diagnostics](docs/DIAGNOSTICS.md).

## Données

Le stockage persistant se trouve sous `${XDG_DATA_HOME:-$HOME/.local/share}/synapse/projects/`. Ne publie ni sauvegardes, ni données de projets, ni ZIP de diagnostic sans vérification.

La v2.0.0 est qualifiée sur un hôte OpenCode réel (décembre 2026) ; les limitations connues (L1–L7) sont documentées dans [docs/ROADMAP.md](docs/ROADMAP.md). Licence MIT, projet indépendant d'OpenCode.

## Version stable 2.1.2

Compatibilité SDK OpenCode 2.7.0, restrictions des appels API et corrections de fiabilité des sessions, messages, vérifications et données. Voir [les notes de version](release/v2.1.2.md) pour les validations et limites.

[Débat borné entre agents](docs/DEBATE.md) : repérage des contestations explicites sans appel supplémentaire, trois sessions maximum sur autorisation, arbitrage du coordinateur et trace persistante. Qualification fonctionnelle OpenCode documentée dans [les notes de version](release/v2.1.0.md).

[Identité visuelle](docs/BRAND.md) · [Guide de communication (anglais)](docs/COMMUNICATION.md)
