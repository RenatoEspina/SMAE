# smae-ici2241-domain
Objective: replace the placeholder course "Fundamentos de Programación" with the user's real course, ICI 2241 Programación Avanzada, built from the user's material and mapped in `odd/research/ici2241-course-map.md`.
Branch: feat/smae-ici2241-domain, stacked on feat/smae-persistence-login-chat at 6e0a61f. Delivery: two work-unit commits (T1 agents, T2 manager and docs); push and pull requests are the user's decision. Test runners: JUnit 5 (`mvn -q -f agentes/pom.xml test`) and node:test (`npm run test:node`).

## Specs

S1. The course domain is ICI 2241. User: "que recuerde no estaba orientado al curso en el que queria en especifico, aqui /home/toge/Descargas/ hay una carpeta llamada contexto curso donde deje clasificado todo el material del curso".
- A new domain file, `agentes/src/main/resources/dominio/programacion-avanzada-ici2241.json`, replaces `fundamentos-programacion.json` as the shipped default. The old file leaves `src/main`; tests that need a small, stable fixture may keep a copy under `agentes/src/test/resources/`.
- `curso`: "ICI 2241 Programación Avanzada".
- `partes`: the six units of the program, in program order:
  - `unidad-1` "Unidad 1: Introducción"
  - `unidad-2` "Unidad 2: Clases"
  - `unidad-3` "Unidad 3: Relaciones"
  - `unidad-4` "Unidad 4: Interfaces gráficas"
  - `unidad-5` "Unidad 5: Principios de diseño OO"
  - `unidad-6` "Unidad 6: Patrones de diseño"
- `conceptos`: the 22 concepts of section 3 of the course map. Each concept keeps exactly the id, name, unit and prerequisites listed there:
  - concept names may be adjusted as S3 allows;
  - `requiere` is the listed prerequisites joined with `and`;
  - `genera` is `[id]`, the same pattern as the old domain.
- `guia` is based on section 4 of the course map: definition, Java example idea, common mistake. It is written for the tutor in neutral Spanish.
  - Every concept with prerequisites has one conditional fragment `<!-- if <prerequisite> -->…<!-- else -->…<!-- endif -->` over its main prerequisite. The `if` branch connects the topic to the known prerequisite; the `else` branch suggests reviewing it first, as the old `variables` guide did.
  - Guides stay under 900 characters.
- The domain loads with the existing `ModeloDominio` validation: no unknown ids, no cycles, every concept in exactly one part.

S2. Decisions accepted by the user on 2026-12-10 ("dale nomas"), as proposed by the coordinator:
- D1. Parts follow the six units of the program. Prerequisites follow the weekly planning, so GRASP does not require the SOLID principles.
- D2. `excepciones-java` and `uml-clases-asociaciones` belong to `unidad-3`.
- D3. Topics without material in the folder are left out for now: Ley de Demeter, LibGDX, persistence, Git, GoF structural patterns and the Joyanes chapters.
- D4. "Bases Proyectos S1-2026" is treated as valid for this semester.

S3. Concept identification works with the new ids.
- With `SMAE_TUTOR_IDENTIFICACION=lexica-primero` (the default), `AlineacionBdis.identificarLexico` over the new domain must return the expected concept for each question below. Add them as one parameterized test:
  - "¿Qué es el bytecode y cómo compilo con javac?" → `plataforma-java-compilacion`
  - "¿Cómo recorro una matriz?" → `arreglos-matrices`
  - "¿Para qué sirve this en un constructor?" → `constructores-metodos-this`
  - "¿Qué diferencia hay entre un ArrayList y un HashMap?" → `colecciones-jcf`
  - "¿Cómo funciona super en la herencia?" → `herencia-super`
  - "¿Cuándo uso una interfaz en vez de una clase abstracta?" → `clases-abstractas-interfaces`
  - "¿Cómo creo mi propia excepción?" → `excepciones-java`
  - "¿Cómo manejo el evento de un botón en Swing?" → `swing-ventanas-eventos`
  - "¿Qué dice el principio abierto-cerrado?" → `principio-abierto-cerrado`
  - "¿Qué es el patrón Information Expert de GRASP?" → `grasp-basicos`
  - "¿Cómo separo la vista del modelo con MVC?" → `patron-mvc`
  - "¿Cómo implemento un Singleton?" → `patrones-gof-creacionales`
  - "¿Para qué sirve el patrón Strategy?" → `patrones-gof-comportamiento`
- If a question fails, fix it by adjusting concept names, never by changing the expected id. The lexical algorithm is unchanged except one rule: a top-score tie returns `null` (ambiguous, deferred to the LLM). If a question cannot pass that way, report it to the coordinator.
- A question about a topic outside the course, "¿Cómo se hace una regresión lineal?", returns no concept.

S4. Every reference to the old course follows the new domain.
- The default domain path in `Entorno` and in `comandos.fish`.
- The manager fallback in `lib/course/progress.ts` (`DEFAULT_PART_NAMES`, the fallback course name).
- Tests that use the shipped domain, or that assert ids or names of it, use ICI 2241 ids. Tests of the generic engine (`AnalizadorExpresiones`, `PlantillaGuia`, `ModeloDominio` validation) may keep their own fixtures.
- Documentation examples in `README.md`, `agentes/README.md`, `docs/operacion.md`, `docs/dominios/agentes.md`, `docs/arquitectura/aha.md` and `docs/arquitectura/bdis-mapek.md`.
- Final check: `grep -rIn --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist --exclude-dir=target --exclude-dir=odd --exclude-dir=.wrangler --exclude-dir=.smae -E "Fundamentos de Programación|fundamentos-programacion" .` finds nothing outside `agentes/src/test/resources/`.
- Saved student models that refer to old concept ids are pruned at load by the existing S2 rule of `smae-persistence-login-chat`; nothing else migrates them.

S5. Loading the material is documented. `docs/operacion.md` gets a section "Cargar el material del curso". It lists, per unit, the PDFs from `/home/toge/Descargas/Contexto curso/` to upload in `/admin/estudiantes`, following section 5 of the course map:
- `Ventanas en swing y MVC.pdf` goes to both `unidad-4` and `unidad-6`.
- The four files in "Informacion del curso" are not uploaded.
- The section also lists the topics left out by D3.
- The complete course upload needs 16 slots in the single course workspace; `RAG_MAX_DOCUMENTS` defaults to 30 (max 50) so all 16 uploads fit by default.

S6. Checks.
- `mvn -q -f agentes/pom.xml test`, `npm run lint`, `npm run typecheck`, `npm run build` and `npm run test:node` pass.
- The S4 grep and the forbidden grep of earlier features both find nothing: `grep -rIn -i -E "fine-?tun|lora|axolotl|terraria|trainer/" --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=odd --exclude-dir=dist --exclude-dir=target --exclude-dir=.sites-runtime .`
- Test first: S1's domain-load test and S3's question table fail before the new domain exists.

## Tasks

| ID | Specs | Route | Status | Commit |
|----|-------|-------|--------|--------|
| T1 | S1, S2, S3, S4 (agents side), S6 | Orca antigravity `gemini-4-neon-high` (writer; rerouted, see L4) | done | 7915485 |
| T2 | S4 (manager side and docs), S5, S6 | same writer, after T1 | done | 50756c2 |
| T3 | all | Claude Code subagent, model opus (independent auditor; rerouted, see L4) | corrections applied | fbc927d |

Route evidence: complex work under the user's routing rule (2026-12-10): one writer and one auditor from different model families. Opus runs through Antigravity to spare the Claude usage limit. One writer runs T1 and T2 in sequence because T2 depends on T1's ids.
Risk: item 1, because persisted student progress on old concept ids is discarded at load; item 6 for the guides, because no test can judge whether a guide's text is correct, so the T3 audit checks them against the course map.

## Log

L1. 2026-12-10, user: "hace rato no trabajo en este proyecto asique estoy algo perdido, primero esta indexado? si no indexalo, segundo que recuerde no estaba orientado al curso en el que queria en especifico, aqui /home/toge/Descargas/ hay una carpeta llamada contexto curso donde deje clasificado todo el material del curso, tambien para las adaptaciones y trabajos establezcamos ciertas cosas, tu eres solo el orquestador, para trabajo simple puedes sonnet, para carga mediana usa un agente de gemini o antigravity carbon y para trabajo mas complejo puedes usar oh un agente opus o uno antigravity neon usando al otro modelo para auditarlo ahi ya es tu decision como orquestador"
L2. 2026-12-10, parent: a read-only gemini-4-carbon-high worker mapped the 19 PDFs, saved as `odd/research/ici2241-course-map.md`. The coordinator proposed D1-D4, a writer (Opus via Antigravity) and an auditor (Neon).
L3. 2026-12-10, user: "dale nomas". This accepts D1-D4 and the routing.
L4. 2026-12-10, parent: the Opus writer on Antigravity stopped mid-T1 on "5-hour third-party usage limit reached" (reset 2026-12-11 06:24 UTC). It left uncommitted partial work: the new domain JSON, the old domain moved to test resources, 5 Java files changed. Under the user's routing rule the roles swap: Neon writes and continues from that partial work, and Opus audits as a Claude Code subagent.
L5. 2026-12-10, writer (T1, commit 7915485): completed ICI 2241 domain (`programacion-avanzada-ici2241.json`), renamed test fixture to `agentes/src/test/resources/dominio/curso-prueba.json`, updated remaining Java tests (`EntornoE2ETest`, `HistorialConversacionTutorTest`, `PersistenciaModeloEstudianteTest`, `TutorIdentificacionTest`, `ModeloDominioTest`, `AlineacionBdisTest`), and verified: `mvn -f agentes/pom.xml clean test -Dtest=ModeloDominioTest,AlineacionBdisTest,EntornoE2ETest,HistorialConversacionTutorTest,PersistenciaModeloEstudianteTest,TutorIdentificacionTest` (60/60 pass) and `mvn -q -f agentes/pom.xml test` (exit 0, all 108 tests pass).
L6. 2026-12-10, writer (T2, commit 50756c2): updated manager fallback (`lib/course/progress.ts`), 7 node test suites (including unit test for `fallbackDomainFromConcepts`), all 6 documentation files, and added section "Cargar el material del curso" in `docs/operacion.md`. Final checks: changed node tests (67/67 pass), `npm run lint` (exit 0), `npm run typecheck` (exit 0), `npm run build` (exit 0), `npm run test:node` (179/179 pass), `mvn -q -f agentes/pom.xml test` (exit 0), S4 grep (0 matches outside `agentes/src/test/resources/`), S6 forbidden grep (0 matches).
L7. 2026-12-10, writer (T3 corrections, commit fbc927d): applied coordinator decisions for B1 and A1–A7. Decisions: (1) B1: raise `RAG_MAX_DOCUMENTS` default from 10 to 30 (keep max 50) so all 16 course uploads fit in `smae-curso-principal` (`lib/documents/config.ts`, `.env.example`, `README.md`, `docs/dominios/gestor.md`, `docs/operacion.md`); (2) A4 tie rule: in `AlineacionBdis.identificarLexico`, a top-score tie returns `null` so ambiguous questions defer to the LLM instead of going to domain order (no stemming/prefix matching, no other algorithm changes; updated Javadoc, `docs/arquitectura/bdis-mapek.md`, `docs/dominios/agentes.md`, `agentes/README.md`). All concept renames vs section 3 of the course map: `arreglos-matrices` ("Arreglos, matrices y arreglos de objetos" → "Arreglos, matriz y arreglos de objetos" in T1 → "Arreglos, matrices (matriz) y arreglos de objetos" in A2); `colecciones-jcf` ("Colecciones JCF (List, Set, Map)" → "Colecciones JCF (List, Set, Map; ArrayList, HashMap)" in T1); `uml-clases-asociaciones` ("UML de clases, objetos, composición y agregación" → "Diagrama UML de clases, objetos, composición y agregación" in A4); `sobreescritura-polimorfismo` ("Sobreescritura, polimorfismo, instanceof y casting" → "Sobreescritura de métodos heredados, polimorfismo, instanceof y casting" in A4); `clases-abstractas-interfaces` ("Clases abstractas e interfaces" → "Clases abstractas e interfaces (interfaz)" in A3). Also applied A1 (moved Java examples outside `if` branch in `excepciones-java`, `principio-abierto-cerrado`, `patron-mvc`), A5 (fixed `tests/agents-ui.test.mjs` prerequisite fixture), A6 (`~/Descargas/Contexto curso/` in `docs/operacion.md`), and A7 (`static` attribute note in `clases-atributos-visibilidad` guide). Checks (test-first failures observed first, then all pass): `mvn -f agentes/pom.xml test -Dtest=AlineacionBdisTest,ModeloDominioTest` (46/46 pass), `node --test tests/documents.test.mjs` (7/7 pass), `mvn -q -f agentes/pom.xml test` (exit 0, 111 tests pass), `npm run lint` (exit 0), `npm run typecheck` (exit 0), `npm run build` (exit 0), `npm run test:node` (180/180 pass), S4 grep (0 matches outside `agentes/src/test/resources/`), S6 forbidden grep (0 matches).
