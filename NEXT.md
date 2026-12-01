# NEXT — synapse

Priorisé impact/effort. Mettre à jour en fin de session.

1. **Dependabot (4 alerts)** : cross-spawn critique + glob/minimatch/rimraf modérés — tous transitifs de `@opencode/plugin` (`@opencode/util *`), sans fix dispo, cross-spawn = injection batch Windows-only non exploitable ici. Fermer/ignorer avec ce rationale ou merger un fix ; ré-armer `npm audit` bloquant dès qu'un SDK corrigé sort (le CI le documente).
2. **Qualification sur hôte réel** : valider un plan → execute → review + une paire d'expériences (docs/CONTRACTS.md, docs/EXPERIMENTS.md) sur un vrai hôte OpenCode, puis lever le bandeau « pas une certification de production ».
3. **Patch v1.0.1** : re-publier les assets avec les docs nettoyés (les ZIP v1.0.0 datent d'avant le cleanup, release note fixée vers OPERATING seulement côté repo).
4. **CodeQL + gitleaks** : vérifier la première run hebdo programmée (CodeQL lundi 05:30 UTC) et que gitleaks ne crie pas sur l'historique.
