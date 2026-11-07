import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const vite = await createServer({
  appType: "custom",
  configFile: false,
  root,
  resolve: { alias: { "@": root } },
  server: { middlewareMode: true },
});

after(async () => vite.close());

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const commands = await source("comandos.fish");
const compose = await source("docker-compose.yml");
const chatRoute = await source("app/api/chat/route.ts");
const adminPage = await source("app/admin/page.tsx");
const runtimeSource = await source("lib/llm/runtime.ts");
const llmTypes = await source("lib/llm/types.ts");
const llmIndex = await source("lib/llm/index.ts");
const openAiProvider = await source("lib/llm/openai-compatible.ts");
const ollamaProvider = await source("lib/llm/ollama.ts");

const BASE_MODEL = "Qwen/Qwen3.5-0.8B";

function restoreEnv(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function requestUrl(input) {
  return typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
}

test("vLLM inicia antes del smoke test pesado de embeddings", () => {
  const prepare = commands.indexOf('prepare_embeddings "$default_embedding_model"');
  const vllmUp = commands.indexOf("compose up -d vllm", prepare);
  const vllmReady = commands.indexOf("wait_for_url vllm", vllmUp);
  const verify = commands.indexOf('verify_embeddings "$default_embedding_model"', vllmReady);

  assert.ok(prepare >= 0);
  assert.ok(vllmUp > prepare);
  assert.ok(vllmReady > vllmUp);
  assert.ok(verify > vllmReady);
  assert.match(commands, /ollama show "\$model"/);
  assert.match(commands, /--max-time 180/);
});

test("Ollama queda aislado en CPU con runner AVX2", () => {
  assert.match(compose, /OLLAMA_LLM_LIBRARY: "cpu_avx2"/);
  assert.match(compose, /CUDA_VISIBLE_DEVICES: "-1"/);
});

test("el proyecto compose es smae y reutiliza los volúmenes de modelos existentes", () => {
  assert.match(commands, /set -g compose_project "smae"/);
  assert.match(compose, /hf-cache:\n\s+name: llm-bridge_hf-cache/);
  assert.match(compose, /ollama-data:\n\s+name: llm-bridge_ollama-data/);
});

test("los providers respetan overrides sin cambiar defaults globales", () => {
  assert.match(llmTypes, /interface CompletionOptions/);
  assert.match(llmIndex, /options\?: CompletionOptions/);
  assert.match(openAiProvider, /options\?\.temperature \?\? this\.config\.temperature/);
  assert.match(openAiProvider, /options\?\.maxTokens \?\? this\.config\.maxTokens/);
  assert.match(ollamaProvider, /options\?\.temperature \?\? this\.config\.temperature/);
  assert.match(ollamaProvider, /options\?\.maxTokens \?\? this\.config\.maxTokens/);
});

function runtimeFixture(t, entries) {
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: entries }));
  return { provider: "vllm", model: BASE_MODEL, baseUrl: "http://unused", apiKey: "" };
}

test("vLLM acepta el modelo base configurado cuando está servido", async (t) => {
  const { validateRuntimeModelSelection } = await vite.ssrLoadModule("/lib/llm/runtime.ts");
  const config = runtimeFixture(t, [{ id: BASE_MODEL, root: BASE_MODEL, parent: null }]);
  const selected = await validateRuntimeModelSelection(config, BASE_MODEL, AbortSignal.timeout(1000));
  assert.equal(selected.id, BASE_MODEL);
});

test("vLLM rechaza un modelo base configurado que no está servido", async (t) => {
  const { validateRuntimeModelSelection } = await vite.ssrLoadModule("/lib/llm/runtime.ts");
  const config = runtimeFixture(t, [{ id: "otro/modelo", root: "otro/modelo" }]);
  await assert.rejects(
    validateRuntimeModelSelection(config, BASE_MODEL, AbortSignal.timeout(1000)),
    (error) => error.status === 409 && /gateway espera/.test(error.message) && /otro\/modelo/.test(error.message),
  );
});

test("vLLM rechaza un modelo seleccionado que no está cargado", async (t) => {
  const { validateRuntimeModelSelection } = await vite.ssrLoadModule("/lib/llm/runtime.ts");
  const config = runtimeFixture(t, [{ id: BASE_MODEL, root: BASE_MODEL }]);
  await assert.rejects(
    validateRuntimeModelSelection(config, "modelo-ausente", AbortSignal.timeout(1000)),
    (error) => error.status === 409 && /no está cargado/.test(error.message),
  );
});

test("la validación runtime es segura para Workers y ocurre antes de generar", () => {
  assert.doesNotMatch(runtimeSource, /from ["']node:fs["']/);
  assert.doesNotMatch(runtimeSource, /process\.cwd\(\)|realpathSync|readFileSync/);
  assert.match(runtimeSource, /\/v1\/models/);

  const validation = chatRoute.indexOf("validateRuntimeModelSelection(");
  const generation = chatRoute.indexOf("const completion = await complete(");
  assert.ok(validation >= 0);
  assert.ok(generation > validation);
  assert.match(
    chatRoute,
    /AbortSignal\.timeout\(Math\.min\(config\.timeoutMs, RUNTIME_VALIDATION_TIMEOUT_MS\)\)/,
  );
});

test("el gateway conserva la telemetría de inferencia del chat", () => {
  assert.match(openAiProvider, /completion_tokens/);
  assert.match(openAiProvider, /finish_reason/);
  assert.match(openAiProvider, /tokensPerSecond/);
  assert.match(chatRoute, /inference:\s*\{/);
  assert.match(chatRoute, /completionTokens: completion\.usage\.completionTokens/);
  assert.match(chatRoute, /finishReason: completion\.finishReason/);
});

test("la prueba de modelo de /admin hace visibles tokens, latencia, throughput y motivo de fin", () => {
  assert.match(adminPage, /Métricas de inferencia/);
  assert.match(adminPage, /completionTokens/);
  assert.match(adminPage, /tokensPerSecond/);
  assert.match(adminPage, /finishReason/);
  assert.match(adminPage, /latencia/);
});

test("withMasterPrompt antepone el prompt de SMAE como mensaje system", async () => {
  const { MASTER_PROMPT, withMasterPrompt } = await vite.ssrLoadModule("/lib/llm/masterPrompt.ts");
  assert.match(MASTER_PROMPT, /SMAE/);
  assert.match(MASTER_PROMPT, /apoyo Estudiantil/);

  const messages = [{ role: "user", content: "¿Qué es una variable?" }];
  assert.deepEqual(withMasterPrompt(messages), [
    { role: "system", content: MASTER_PROMPT },
    { role: "user", content: "¿Qué es una variable?" },
  ]);
  assert.equal(messages.length, 1, "no modifica el arreglo recibido");
});

test("withMasterPrompt combina el prompt con un system documental existente", async () => {
  const { MASTER_PROMPT, withMasterPrompt } = await vite.ssrLoadModule("/lib/llm/masterPrompt.ts");
  const result = withMasterPrompt([
    { role: "system", content: "<documentos>contexto</documentos>" },
    { role: "user", content: "Pregunta" },
  ]);
  assert.equal(result.length, 2);
  assert.deepEqual(result[0], {
    role: "system",
    content: `${MASTER_PROMPT}\n\n<documentos>contexto</documentos>`,
  });
  assert.deepEqual(result[1], { role: "user", content: "Pregunta" });
});

async function withChatEnvironment(fn) {
  const previous = {
    provider: process.env.LLM_PROVIDER,
    baseUrl: process.env.LLM_BASE_URL,
    model: process.env.LLM_MODEL,
    token: process.env.APP_TOKEN,
  };
  const originalFetch = globalThis.fetch;
  const completions = [];
  process.env.LLM_PROVIDER = "vllm";
  process.env.LLM_BASE_URL = "http://127.0.0.1:8000";
  process.env.LLM_MODEL = BASE_MODEL;
  delete process.env.APP_TOKEN;
  globalThis.fetch = async (input, init) => {
    const url = requestUrl(input);
    if (url.endsWith("/v1/models")) {
      return Response.json({ data: [{ id: BASE_MODEL, root: BASE_MODEL, parent: null }] });
    }
    completions.push(JSON.parse(init.body));
    return Response.json({
      choices: [{ message: { content: "Una variable guarda un valor." }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 6, total_tokens: 16 },
    });
  };

  try {
    const { POST } = await vite.ssrLoadModule("/app/api/chat/route.ts");
    const post = (body) => POST(new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }));
    await fn({ post, completions });
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv("LLM_PROVIDER", previous.provider);
    restoreEnv("LLM_BASE_URL", previous.baseUrl);
    restoreEnv("LLM_MODEL", previous.model);
    restoreEnv("APP_TOKEN", previous.token);
  }
}

test("el chat directo envía el prompt de SMAE y responde sin campo scope", async () => {
  const { MASTER_PROMPT } = await vite.ssrLoadModule("/lib/llm/masterPrompt.ts");
  await withChatEnvironment(async ({ post, completions }) => {
    const response = await post({ message: "¿Qué es una variable?", mode: "none" });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.message, "Una variable guarda un valor.");
    assert.equal(body.model, BASE_MODEL);
    assert.equal(body.inference.completionTokens, 6);
    assert.equal(body.inference.finishReason, "stop");
    assert.equal(Object.hasOwn(body, "scope"), false);

    assert.equal(completions.length, 1, "una sola llamada de generación, sin clasificador previo");
    assert.deepEqual(completions[0].messages, [
      { role: "system", content: MASTER_PROMPT },
      { role: "user", content: "¿Qué es una variable?" },
    ]);
  });
});

test("el chat solo habilita el modelo base configurado", async () => {
  const { publicLlmConfig } = await vite.ssrLoadModule("/lib/llm/config.ts");
  // The removed allowlist variable must no longer enable extra models.
  const previousAllowlist = process.env.LLM_ADAPTER_MODELS;
  process.env.LLM_ADAPTER_MODELS = "qwen-dominio-v1,otro-modelo";
  try {
    await withChatEnvironment(async ({ post, completions }) => {
      assert.deepEqual(publicLlmConfig().models, [BASE_MODEL]);

      for (const model of ["qwen-dominio-v1", "otro-modelo"]) {
        const response = await post({ message: "Hola", mode: "none", model });
        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), { error: "El modelo solicitado no está habilitado." });
      }
      assert.equal(completions.length, 0);
    });
  } finally {
    restoreEnv("LLM_ADAPTER_MODELS", previousAllowlist);
  }
});

test("comandos.fish advierte sobre contenedores del proyecto compose anterior", () => {
  const detection = 'docker ps -q --filter "label=com.docker.compose.project=llm-bridge"';
  assert.ok(commands.includes(detection));
  assert.ok(commands.includes("docker compose -p llm-bridge down"));
  assert.match(commands, /Aviso: hay contenedores del proyecto anterior 'llm-bridge' en ejecución/);

  const warning = commands.indexOf("function warn_legacy_project");
  assert.ok(warning >= 0);
  assert.doesNotMatch(
    commands.slice(warning, commands.indexOf("\nend", warning)),
    /^\s*(docker compose -p llm-bridge|docker (stop|rm|kill))/m,
    "solo advierte; nunca detiene los contenedores anteriores",
  );
  for (const action of ["start_vllm", "start_ollama", "start_embeddings", "show_status"]) {
    const start = commands.indexOf(`function ${action}`);
    const body = commands.slice(start, commands.indexOf("\nend", start));
    assert.match(body, /warn_legacy_project/, `${action} debe advertir`);
  }
});
