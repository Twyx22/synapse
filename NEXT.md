# NEXT — synapse

Priorisé impact/effort. Mettre à jour en fin de session.

1. **CodeQL + gitleaks** : vérifier la première run hebdo programmée (CodeQL lundi 05:30 UTC) et que gitleaks ne crie pas sur l'historique.
2. **Dépendances `@opencode/plugin`** : les CVE transitives sont tenues par `overrides` (tar 8.1.8 / glob 14.0.9 / minimatch 11.0.13). Surveiller les sorties amont : si `@opencode/util` publie des ranges au lieu de versions exactes, retirer les `overrides` devenus inutiles.
3. **Suite de la qualification** : la paire d'expériences a un quality gate vert si la fixture `f1` est rendue sans outil (pur raisonnement) et >= 3 paires sont exécutées — prérequis de toute recommandation de protocole. Optionnel : hardening `FileStore.list()` (tolérer un fichier corrompu) et sa regression test.

## 2.1.0 — portes de sortie de la RC

- Exécuter un vrai désaccord A/B/A sur OpenCode, contrôler les permissions, la trace et les coûts. Comparer plusieurs fixtures avec et sans débat, sans prétendre à un gain avant mesure.
- CI Node 22 et 24, typecheck SDK, demo, scripts et audit live ; vérifier les résultats du dernier commit (pas seulement ceux de la RC1).
- Vérifier les tentatives de débat échouées/interrompues, la concordance avec le ledger, la persistance après redémarrage et la compatibilité des anciens enregistrements.
- Hors périmètre stable initial : détection sémantique ou débat pendant un graphe, avec admission budgétaire explicite et sans abaisser les exigences de revue. Les challenges explicites après exécution restent la seule détection automatique.

## Traité

- **Qualification sur hôte réel** : FAITE le 2026-12-17 sur un vrai hôte OpenCode (provider réel). Cycles complets plan → execute → review avec contrats vérifiés par le moteur et reviews indépendantes approuvées ; mission de code avec patch revu (SHA-256 enregistré, staging manuel) ; une paire d'expériences enregistrée et évaluée via le protocole A–E (quality gate failed sur une fixture, `gain: null` honnête). Semantiques de panne exercées en réel (3 timeouts : jamais de retry auto, dépendants bloqués fail-closed). Limitations L1–L7 publiées dans docs/ROADMAP.md. Bundle de preuves : `release/v2.0.0.md`. Le bandeau README est levé. **2.0.0 stable préparée.**
- **Vulnérabilités Dependabot** : 30 alertes (1 critique, 24 hautes, 5 modérées) → **0** le 2026-12-15. `npm audit fix` a couvert `cross-spawn` ; le reste passait par `overrides` car `@opencode/util` épingle des versions exactes. Vérifié : `npm audit` = 0, 210/210 tests, typecheck + typecheck:core + demo verts.
- **Patch v1.0.1** : sans objet. Les docs nettoyées et les chemins XDG sont livrés par `v2.0.0-rc.1`, qui remplace le besoin d'un re-publish 1.0.x.
