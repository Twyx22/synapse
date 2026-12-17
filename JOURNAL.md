# JOURNAL — Synapse v2.0.0 ( Adaptive Intelligence & Economics Engine )

Reprise : lire la dernière section « État validé » du JALON courant, puis git log du repo.
**Règle de la session v2 (close)** : les commits étaient restés locaux sur `feature/v2-adaptive` pendant toute la phase d'implémentation. Levée le 2026-12-15 à la demande explicite : la branche a été mergée dans `main` puis supprimée, et les corrections de sécurité ont atterri sur `main`.

## Baseline validée (2026-12-01)
- Dépôt : main=6456aa8 (docs nettoyées) + branche locale feature/v2-adaptive.
- Version réelle : 1.0.0 (package.json + src/core/version.ts). Aucune donnée locale non commitée.
- Tests : **164 pass / 0 fail**, `npm run typecheck` OK, `npm run typecheck:core` OK, `npm run demo` OK.
- Audits : `npm audit` = vulns TRANSITIVES de @opencode/plugin sans fix (cross-spawn crit. Windows-only, glob/minimatch/rimraf) — CI v1 en advisory, documenté. Ne pas attribuer à v2.
- Release GitHub v1.0.0 existante avec 4 assets (publiée le 2026-12-01, pré-cleanup docs dans le ZIP).

## JALON 1 — Foundation (en cours)
- [x] Version vérifiée, baseline tests/typecheck établie.
- [ ] Carte d'intégration du code (agent d'exploration -> synthèse des points d'accroche réels).
- [ ] Décision d'architecture des nouveaux modules (advisor/registry/router/budget/policy/bench/memory).
- [ ] Consolidation interfaces (aucune régression 164 tests).

## JALON 2 — Adaptive Intelligence (à faire)
- [ ] advisor.ts : caractérisation de tâche (complexité, périmètre, incertitude, dépendances, parallélisation, risques, compétences, vérification, contexte, budgets) + stratégies (direct/sequential/parallel/hierarchical/swarm/hypotheses/hybrid) + détection « trop petit pour orchestrer » + reasons[] explicables. Heuristiques déterministes.
- [ ] allocation.ts : N agents optimal, spécialisation, priorité, autonomie, budget, dépendances, communication, vérification ; anti-motifs (agents redondants, sur-parallélisation, fragmentation, sessions inutiles, boucles).
- [ ] Réorganisation contrôlée en cours de run : fusion de tâches non lancées, division justifiée, réallocation, replanification des dépendants ; graphe versionné + journalisé ; résultats validés conservés ; autorisation requise si budget↑/vérification↓/permissions.

## JALON 3 — Economics & Routing (à faire)
- [ ] registry.ts : registre modèles via SDK réel (dispo/contexte/capacités/outils/prix déclarés) + stats OBSERVÉES (latence, réussite, erreurs, tokens) depuis ledger ; inconnu reste inconnu ; provenance+horodatage.
- [ ] router.ts : modes disabled/advisory/adaptive/quality-first/economy-first ; escalade économie->qualité vérifiée ; modèle utilisateur toujours possible ; jamais de bascule coûteuse silencieuse ; pas d'appel payant non autorisé.
- [ ] budget.ts : niveaux projet/mission/graphe/agent/tâche/tentative/fournisseur ; limites sessions/tentatives/agents/temps/tokens/coûts estimés ; réservation conservatrice + réconciliation ; zéro ≠ gratuit ; plafond local ≠ garantie de facturation.
- [ ] context (extension context.ts) : budget contextuel par agent, sélection fichiers pertinents, dédup, priorisation, résumés avec provenance, artefacts réutilisés, références au lieu de duplication, détection d'obsolescence. Compression LLM comptabilisée ; jamais comprimer contrats/permissions/preuves.

## JALON 4 — Collective Intelligence (à faire)
- [ ] memory (extension) : niveaux working/episodic/semantic/procedural/failure ; entrées {source, mission, agent, date, confiance, validation, preuves, version code, invalidation} ; lexical local, sans backend vectoriel obligatoire ; migration non destructive.
- [ ] bus (extension) : découvertes/clarifications/blocages/contestation/preuves/expertise/redondance ; acks, références, péremption, priorité, dédup, suivi des questions ouvertes, quota de volume ; pas de conversations artificielles.

## JALON 5 — Learning & Evolution (à faire)
- [ ] verification (vocab + hiérarchie de preuves) : deterministic/tests/compile/static/expected-compare/repro/review/human ; statuts done|verified|partially-verified|unverified|failed|blocked ; tests simulés vs locaux vs réels séparés.
- [ ] evolution.ts : détecteurs v2 (surconsommation tokens, mauvaise allocation, routage inefficace, échecs répétés, vérifications coûteuses, contexte mal transmis, redondance, attente inutile, régressions, coordination) ; propositions structurées {problème, preuves, hypothèses, modif, risques, métr attendues, protocole, critères, rollback} ; jamais adoptée par consensus seul.
- [ ] policy.ts : politiques candidates versionnées, baseline/candidate, activation explicite, isolation, rollback, désactivation, expiration ; invariants (permissions/vérifications/sécurité) non négociables.

## JALON 6 — Reliability & Observability (à faire)
- [ ] S'appuyer sur provider.ts (classification d'échecs) + circuit breaker par fournisseur si données ; backpressure, checkpoints, reprise, orphelins, deadlocks, disque, rotation, nettoyage — étendre l'existant avant d'ajouter.
- [ ] monitor : humain + JSON ; missions/agents/graphes/attente/bloqué/modèles/raisons routage/tokens/coûts/budgets/latence/réussite/vérifications/mémoire/stratégies/politiques ; pas de ralentissement ; pas de secrets dans les exports.

## JALON 7 — Validation & Release (à faire)
- [ ] bench (framework) : configs A (OpenCode seul) B (sous-agents natifs) C (v1.0.0) D (v2 fixe) E (v2 adaptatif) ; protocole écrit pour les configs non exécutables ici (A/B/C réels = non mesurés dans CETTE session, sans provider) ; isolation stricte, métriques (vér. succes, coût/tâche validée, tokens/catégorie, temps réel, appels, sessions, tentatives, régressions).
- [ ] metrics d'efficacité : Verified Success Rate, Cost per Successful Task, Tokens per Successful Task, Wall Time per Successful Task, First Attempt Success Rate, Review Rejection Rate, Context Duplication Ratio, Parallelization Efficiency, Retry Overhead, Model Escalation Rate, Memory Reuse Rate, Budget Compliance ; score composite optionnel à pondérations explicites.
- [ ] Version : 2.0.0-rc.1 si qualif incomplète (c'est le cas : aucun hôte réel/benchmark provider dans cette session) -> package.json + src/core/version.ts + scripts (installer + packaging) cohérents ; artifacts LOCALS via scripts/package-release.sh ; **pas de publication**.
- [ ] Docs : README/README.fr/CHANGELOG/release note + doc routage/budgets/mémoire/apprentissage/benchmarks/migration ; honest limitations.
- [ ] Rapport final 20 points dans la réponse utilisateur (#28 mission), sans stats inventées.

## Tests à ajouter (référence)
routing déterministe, modèle indisponible/incompatible/fournisseur non autorisé, dépassement budget, comptabilité incomplète, allocation dynamique, cycles interdits, annulation, crash/reprise, orphelins, graphe modifié pendant run, mémoire obsolète, migration, messages, permissions, isolation, politiques candidates/rollback, benchmarks non comparables, absence de données économiques, régressions historiques. Tout en adaptateur MOQUÉ (aucun modèle externe, aucun coût).

## État validé
2026-12-01 (fin J7) : v2.0.0-rc.1 implémentée en LOCAL (branche feature/v2-adaptive, AUCUN push). 210/210 tests (164 hérités + 46 nouveaux), typecheck + typecheck:core + demo verts, setup --dry-run OK, version 2.0.0-rc.1 (package.json + version.ts + installer + packaging), CHANGELOG + release/v2.0.0-rc.1.md + docs/V2.md + README + agents/synapse.md à jour. Livré : advisor/allocation, registry/router/budget, reorganize merge contrôlé, outcomeFor, bus ack/priority/expires, SemanticMemory, détecteurs evolution v2, PolicyStore, BenchStore A-E, metrics, 7 outils v2. PAS MESURÉ : benchmarks réels (aucun provider), hôte réel (integration) ; protocole documenté dans synapse_benchmark. Reprendre : git log de feature/v2-adaptive, JOURNAL sections jalons pour les restes (reconcile observé via ledger à brancher sur le vrai hôte, A/B/C exécutions externes, qualification hôte réel pour lever le rc).

2026-12-15 (nettoyage + intégration) : `feature/v2-adaptive` mergée dans `main` (`a7f04bc`) puis supprimée. Vulnérabilités npm réglées (30 alertes → 0) via `npm audit fix` + `overrides` ; `main` est en 2.0.0-rc.1, 210/210 tests verts. Installeur passé en chemins XDG (`~/.local/share` + litter `~/.local/state/synapse/`) et messages en anglais ; `docs/DIAGNOSTICS.md` traduit en anglais pour aligner `docs/` sur l'anglais canonique. Reste ouvert : qualification hôte réel pour lever le `rc` (voir NEXT.md).

2026-12-17 (qualification hôte réel + préparation 2.0.0) : qualification FAITE sur un vrai hôte OpenCode (provider `xiaomi-token-plan-ams` / mimo-v2.6-pro) avec le runtime lui-même. Cycles complets plan → execute → review (contrats vérifiés, reviews approuvées avec vérification de citations) ; mission de code avec patch revu `tests/recovery.test.ts` (SHA-256 `92d90c58…`, staging manuel NON exécuté) ; paire d'expériences concurrence 1 vs 2 enregistrée et évaluée via le protocole A–E (quality gate failed sur fixture f1, `gain: null` — aucun claim). Semantiques de panne exercées en réel (3 timeouts : pas de retry auto, fail-closed). Observation majeure : la forme des tâches gouverne la complétion (0/3 tâches larges vs 6/6 bornées). Limitations L1–L7 publiées (docs/ROADMAP.md). Préparé : bump 2.0.0 (package.json + lock + version.ts + monitor.test.ts + installer + docs), SECURITY.md 2.0.x, README bandeau levé, CHANGELOG + release/v2.0.0.md. Reste : tag + push + publication GitHub (à l'humain), staging du patch, vérification CodeQL/gitleaks hebdo, fixture f1 sans outil pour quality gate vert.

2026-12-17 (publication v2.0.0) : patch recovery intégré via chemin digest-vérifié (extraction depuis le run record, SHA-256 `92d90c58…` revérifié contre le digest revu, `git apply --check`, 3/3 tests exécutés — la commande de staging CLI est et reste réservée à l'humain). Suite 213/213. Merge `release/v2.0.0` -> `main` (`27391ae`), tag annoté `v2.0.0`, push, release GitHub publiée avec les 3 artifacts (ZIP + install.sh + SHA256SUMS.txt, non-draft, non-prerelease). 2.0.0 STABLE EST SORTIE. Reste ouvert : runs hebdo CodeQL/gitleaks, overrides @opencode/plugin, fixture f1 sans outil + >= 3 paires pour un quality gate vert.
