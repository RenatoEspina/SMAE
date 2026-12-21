# Feature: strict blocking of locked topics + evaluator agent design

Objective: the tutor must not explain a blocked (`malo`) concept; design (not implement yet) a fourth agent that evaluates per-unit and threshold progress, with a diagram.
Branch: `feat/smae-strict-blocking` (from `feat/smae-macos-ollama`). Delivery: ask-on-risk. Test runners: `mvn -q -f agentes/pom.xml test` (JUnit) and `npm run test:node`.

## Specs

- **S1. Strict blocking.** The user says: "le pregunte por un tema que estaba bloqueado respondio igual eso no deberia de suceder".
  - Evidence (L3): `TutoriaServer.execute` (`agentes/src/main/java/Comportamientos/TutoriaServer.java:134-137`) always calls `answerLlm`, and `SISTEMA_TUTOR` (line 25) says "Si le faltan prerrequisitos, menciónalos brevemente antes de explicar". `docs/arquitectura/aha.md:181` documents the old behavior as by design.
  - Required: when the identified concept is `malo`, the tutor does not explain it. It does not call the answer LLM and does not run RAG. It returns a deterministic redirect in neutral Spanish that names the missing prerequisites (by name) and points the student to the recommendation. `sources` is empty and `ragUsed` is false.
  - The LLM-down path (`respuestaDeterminista`) follows the same rule, and `SISTEMA_TUTOR` must no longer say to explain after mentioning prerequisites.
  - Unchanged: `REGISTRAR_DUDA` for `malo` (asking does not unlock) and the orientador's `SUGERIR_PRERREQUISITO` / recommendation card.
  - Assumption (parent, L4): a basic question can be misidentified by the lexical-first match. In the Mac test, "¿Cuál es la diferencia entre una clase y un objeto?" went to `uml-clases-asociaciones`. So before refusing, a `malo` concept chosen by the lexical path is confirmed by the LLM identification (`IDENTIFICAR_CONCEPTO`), and the LLM's choice wins. If the LLM is unavailable, the lexical choice stands.
  - Docs: update `aha.md` (section 4.1, line ~181), `estrategias.md` and the tutor section of `docs/dominios/agentes.md`. Note that classic AHA! only annotates links, and that strict blocking is SMAE's own rule.
- **S2. Diagram.** The user says: "por ahora con el plan que tienes genera un diagrama de este estilo". The style is the JADE message-flow diagram in `docs/dominios/agentes.md` (~line 170): a "Plataforma JADE" box, the dispatcher, numbered ACL messages with their fields, and the DF. It shows the planned design: the evaluador agent, its messages, its DF registration, and the tutor's blocked-topic redirect.
- **S3. Evaluator agent (design only).** The user says: "plantea un nuevo agente, que se va a encargar de evaluar el avance por modulo y un avance por umbral (un tema critico por asi decirlo), los umbrales por ahora platealos tu".
  - The proposed design and thresholds are in the approved plan: unit progress = studied / total; states Sin iniciar, En curso, Umbral alcanzado (≥60 %, rounded up, plus all critical concepts) and Completada; critical concepts per unit; `SMAE_UMBRAL_UNIDAD`.
  - Not implemented now. The user says: "la correccion por ahora realizala pero lo de lo ejercicios no lo implementes aun". Interpretation (parent): "lo de los ejercicios" is the evaluator agent; to be confirmed.
  - The design goes in `docs/ideas/agente-evaluador.md`.

## Tasks

| ID | Specs | What | Route | Status | Commit |
|---|---|---|---|---|---|
| T1 | S1 | Strict blocking in the tutor, with tests and docs | delegated: Antigravity `gemini-4-neon-high` (user: "deja que neon haga la implementacion") | done (mvn 117/117, npm 194/194; parent spot check 4/4) | 3ab0d6f |
| T2 | S2, S3 | Idea doc with the evaluator design and the Mermaid diagram | delegated: Sonnet subagent (simple, user routing rule); parallel with T1, disjoint surfaces | done (rendered via mermaid.ink, checked visually) | bb0194c |
| T3 | S1 | Cross-family audit of T1, then advisory batch | delegated: Opus audit; Sonnet fixer | done (no blockers; mvn 118/118; parent spot check 5/5) | 8c10a44 |
| T4 | S3 | Implement the evaluator agent | on hold until the user says so | on hold | |

## Log

- **L1 (2026-12-21), user request:** "por ahora, revisa porque sucedio que le pregunte por un tema que estaba bloqueado respondio igual eso no deberia de suceder, luego de eso plantea un nuevo agente, que se va a encargar de evaluar el avance por modulo y un avance por umbral (un tema critico por asi decirlo), los umbrales por ahora platealos tu, deja que neon haga la implementacion"
- **L2 (2026-12-21), user request:** "por ahora con el plan que tienes genera un diagrama de este estilo, la correccion por ahora realizala pero lo de lo ejercicios no lo implementes aun". The user attached an image of the JADE message-flow diagram.
- **L3, analysis:**
  - The read-only map and the parent spot check confirmed that `TutoriaServer.java:134-137` calls `answerLlm` unconditionally, and that the class is only used for `faltantes` in the prompt.
  - The orientador never edits the tutor's answer.
  - Singleton maps to `patrones-gof-creacionales`, which requires `niveles-encapsulamiento and liskov-inversion-dependencia`.
- **L4, decision:** add the lexical-`malo` confirmation through the LLM identification. Without it, strict blocking would refuse the misidentified clase/objeto question (Mac test, smae-macos-port L22).
- **L5, T2 done (bb0194c):**
  - `docs/ideas/agente-evaluador.md`, a PNG render and a README index line.
  - The reference diagram is not in the repo. The parent passed the exact labels from the user's image: Entorno outside on the left, the DF `SMAE-apoyo-estudiantil` outside on the right, and the tutor type `dominio`.
  - Mermaid layout: messages are nodes inside the subgraph. Return messages use the `ORI ~~~ Mx`, `Mx --- SENDER`, `Mx --> ORI` pattern, because `<---` renders without an arrowhead.
  - Checked by rendering with mermaid.ink and viewing the PNG.
- **L6, T1 done (3ab0d6f):**
  - Neon reported RED on 4 new tests in `TutorBloqueoEstrictoTest`, then GREEN. `mvn test`: 117 tests in 15 classes, 0 failures. `npm run test:node`: 194/194.
  - Parent spot check: `mvn -Dtest=TutorBloqueoEstrictoTest` ran 4 tests with 0 failures.
  - Redirect text: "El tema «<nombre>» todavía está bloqueado. Antes necesitas estudiar: <faltantes>. Sigue la recomendación que aparece abajo para avanzar paso a paso."
  - `EntornoE2ETest`: one follow-up `malo` assertion changed from `RESPUESTA_TUTOR` to the redirect.
  - Call counts: per the worker report, a blocked question takes 4 LLM calls, including the lexical-`malo` confirmation, with no answer LLM and no RAG; the audit checks this.
- **L7, T3 audit (Opus, read-only):**
  - No blockers. S1 items 1–5 and 7 met; item 6 partly met (stale call-count lines outside the required sections).
  - The C1 JSON for `bueno`, `neutral`, no-concept and LLM-down is byte-identical to the baseline. Call counts: 4 for a blocked question in both modes, 5 for a lexical `malo` that the LLM corrects to `bueno`.
  - `decidirConcepto` re-runs `identificarLexico` by itself, so the concept never ends up `null` when the LLM fails. `confirmacionLexicoMalo` does not leak between questions.
  - All 4 new tests fail at the baseline, and each of 4 mutations is caught.
  - Advisories applied in one batch (delegated to Sonnet):
    - the redirect no longer points to a card that may not exist ("Sigue la recomendación que aparece abajo"), because the orientador can plan `RESPONDER`;
    - a regression test for an LLM that returns an invalid id on a lexical `malo`;
    - qualifiers on the stale call-count docs.
  - Left open: an LLM answer of `IDENTIFICAR_CONCEPTO|ninguno` does not override a lexical `malo`, so the redirect stands. This is a product question.
- **L8, advisory batch done (8c10a44):**
  - The redirect now ends with "En tu panel de progreso, los temas marcados como «Recomendado» son los que puedes estudiar ahora."
  - New test: an LLM that returns an invalid id on a lexical `malo`. In the mutation proof, 2 of the 5 tests in the class fail.
  - Call-count qualifiers added in `aha.md`, `sistema.md`, `agentes.md` and `bdis-mapek.md`.
  - `mvn test`: 118/118. Parent spot check: `TutorBloqueoEstrictoTest` 5/5.
  - Next: push, then the user tests on the Mac (the blocked Singleton question should redirect; the clase/objeto question should get an answer).
