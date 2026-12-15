# NEXT — synapse

Priorisé impact/effort. Mettre à jour en fin de session.

1. **Qualification sur hôte réel** : valider un plan → execute → review + une paire d'expériences (docs/CONTRACTS.md, docs/EXPERIMENTS.md) sur un vrai hôte OpenCode, puis lever le bandeau « pas une certification de production ». C'est le seul verrou restant pour sortir le `rc` en 2.0.0 stable.
2. **CodeQL + gitleaks** : vérifier la première run hebdo programmée (CodeQL lundi 05:30 UTC) et que gitleaks ne crie pas sur l'historique.
3. **Dépendances `@opencode/plugin`** : les CVE transitives sont tenues par `overrides` (tar 8.1.8 / glob 14.0.9 / minimatch 11.0.13). Surveiller les sorties amont : si `@opencode/util` publie des ranges au lieu de versions exactes, retirer les `overrides` devenus inutiles.

## Traité

- **Vulnérabilités Dependabot** : 30 alertes (1 critique, 24 hautes, 5 modérées) → **0** le 2026-12-15. `npm audit fix` a couvert `cross-spawn` ; le reste passait par `overrides` car `@opencode/util` épingle des versions exactes. Vérifié : `npm audit` = 0, 210/210 tests, typecheck + typecheck:core + demo verts.
- **Patch v1.0.1** : sans objet. Les docs nettoyées et les chemins XDG sont livrés par `v2.0.0-rc.1`, qui remplace le besoin d'un re-publish 1.0.x.
