# Synapse communication guide

## About

**Short description (GitHub):** Collaborative agent runtime for OpenCode. Independent agents, explicit contracts, reviewed results, local control.

**One sentence:** Synapse turns a plan into a dependency graph of cooperating agents, with explicit handoffs, independent reviews and project-local execution history.

**Elevator pitch:** More agents are not automatically better. Synapse helps OpenCode users decide when collaboration is useful, coordinate dependent and independent tasks, and inspect what happened. It makes contracts, review evidence and resource usage visible while keeping important decisions with the operator.

**Creator statement (suggested, first person):** I built Synapse because I wanted AI agents to work together in a way that feels like engineering: clear responsibilities, explicit handoffs, measurable outcomes and control over the infrastructure. The point isn't to run more agents. It's to use the right intelligence for the right task.

## Tone

Write like an engineer talking to another engineer. Clear, direct and curious. Start with the problem, explain the decision, then show the result and limitations. Prefer an actual run trace or a reproducible example to an adjective. Use short paragraphs. Admit uncertainty. Do not claim breakthroughs, universal compatibility, zero cost, guaranteed correctness or autonomous self-improvement.

Say **project-local history**, not "fully local AI": providers may still be remote. Say **reviewed results**, not "proven correct": review is not a formal proof. Say **read-only by default**, not "sandboxed": Synapse depends on OpenCode permissions and OS privileges. Say **opt-in** for candidate policies, model routing and debate. Report usage estimates as estimates and benchmark results with their protocol, configuration and limitations.

## Example launch post (draft)

I built Synapse around a simple idea: multiple AI agents are useful only when their collaboration actually improves the work.

Synapse is an open-source runtime for OpenCode. It turns a plan into a task graph, runs independent work in parallel, and brings it back through explicit contracts and independent reviews.

What interests me most isn't how many agents we can launch. It's how we control the execution, track its cost, verify its handoffs and keep the final decision with the person using it.

The project is independent, MIT licensed, and stores its run history locally by project.

https://github.com/Twyx22/synapse

## Release and experiment communication

1. Name the exact version, commit and host configuration.
2. State what changed and what is opt-in.
3. Link the tests and evidence. Separate mock coverage from real-provider qualification.
4. State what remains unmeasured, unsupported or unresolved.
5. Link installation / rollback and security documentation.

For 2.1.0, describe bounded disagreement as opt-in and functionally qualified on the host documented in [the release notes](../release/v2.1.0.md). Do not claim universal provider compatibility or measured quality or cost improvements.

## Boilerplate

Synapse is an independent MIT-licensed project by Twyx22 for the OpenCode ecosystem. Neither OpenCode nor any model provider endorses the project unless explicitly documented. Contributions and reproducible bug reports are welcome.

The suggested GitHub description and launch post are drafts, not published statements.
