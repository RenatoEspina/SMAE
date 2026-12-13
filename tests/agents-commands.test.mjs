import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

// Runs comandos.fish from a scratch copy with fake java, mvn and docker on
// PATH, so no real JVM, container or file of the worktree is touched.
const hasFish = spawnSync("fish", ["--version"]).status === 0;
const script = fileURLToPath(new URL("../comandos.fish", import.meta.url));
const scratchDirs = [];
const children = [];

after(async () => {
  for (const child of children) child.kill("SIGKILL");
  await Promise.all(scratchDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const FAKE_AGENTS = `
import { createServer } from "node:http";
const server = createServer((request, response) => {
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify({
    ok: true,
    port: process.env.SMAE_AGENTS_PORT ?? null,
    env: {
      LLM_BASE_URL: process.env.LLM_BASE_URL ?? null,
      LLM_MODEL: process.env.LLM_MODEL ?? null,
      SMAE_APP_TOKEN: process.env.SMAE_APP_TOKEN ?? null,
      SMAE_DATA_DIR: process.env.SMAE_DATA_DIR ?? null,
      SMAE_TUTOR_IDENTIFICACION: process.env.SMAE_TUTOR_IDENTIFICACION ?? null,
      SMAE_DECISION_AHA: process.env.SMAE_DECISION_AHA ?? null,
    },
  }));
});
server.listen(Number(process.env.SMAE_AGENTS_PORT || 8090), "127.0.0.1");
process.on("SIGTERM", () => server.close(() => process.exit(0)));
`;

async function sandbox() {
  const dir = await mkdtemp(path.join(tmpdir(), "smae-comandos-"));
  scratchDirs.push(dir);
  const bin = path.join(dir, "bin");
  await mkdir(bin);
  await mkdir(path.join(dir, "agentes"));
  await copyFile(script, path.join(dir, "comandos.fish"));
  await writeFile(path.join(dir, "agentes", "pom.xml"), "<project />\n");
  await writeFile(path.join(dir, "fake-agents.mjs"), FAKE_AGENTS);
  await writeFile(
    path.join(dir, ".env.local"),
    "LLM_MODEL=Qwen/Qwen3.5-0.8B\nAPP_TOKEN=\"clave-del-gestor\"\nLLM_BASE_URL=http://127.0.0.1:8000\n",
  );

  const fakes = {
    java: "#!/bin/sh\nexit 0\n",
    // `exec:java` becomes a process whose command line names agentes/pom.xml,
    // like the real Maven JVM; every other goal (package) succeeds at once.
    mvn: `#!/bin/sh\nfor arg in "$@"; do\n  if [ "$arg" = "exec:java" ]; then\n    exec "${process.execPath}" "${path.join(dir, "fake-agents.mjs")}" agentes/pom.xml\n  fi\ndone\nexit 0\n`,
    docker: `#!/bin/sh\ncase "$1" in\n  ps) [ -n "$FAKE_LEGACY" ] && echo legacy123; exit 0 ;;\n  *) exit 0 ;;\nesac\n`,
  };
  for (const [name, body] of Object.entries(fakes)) {
    await writeFile(path.join(bin, name), body);
    await chmod(path.join(bin, name), 0o755);
  }

  const port = await freePort();
  const run = (action, extraEnv = {}) => spawnSync("fish", ["comandos.fish", action], {
    cwd: dir,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: dir,
      SMAE_AGENTS_PORT: String(port),
      ...extraEnv,
    },
  });
  return { dir, port, run, pidFile: path.join(dir, ".smae", "agentes.pid") };
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForExit(pid) {
  for (let attempt = 0; attempt < 50 && alive(pid); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return !alive(pid);
}

test("agentes inicia en segundo plano, rechaza un segundo inicio y agentes-stop lo detiene", { skip: !hasFish }, async () => {
  const box = await sandbox();

  const started = box.run("agentes");
  assert.equal(started.status, 0, started.stderr);
  assert.match(started.stdout, new RegExp(`Agentes disponibles en http://127\\.0\\.0\\.1:${box.port}/health \\(PID \\d+\\)`));
  const pid = Number((await readFile(box.pidFile, "utf8")).trim());
  assert.ok(alive(pid));
  assert.ok(existsSync(path.join(box.dir, ".smae", "agentes.log")));

  // The agents receive the manager's vLLM settings and its APP_TOKEN.
  const health = await (await fetch(`http://127.0.0.1:${box.port}/health`)).json();
  assert.deepEqual(health.env, {
    LLM_BASE_URL: "http://127.0.0.1:8000",
    LLM_MODEL: "Qwen/Qwen3.5-0.8B",
    SMAE_APP_TOKEN: "clave-del-gestor",
    SMAE_DATA_DIR: null,
    SMAE_TUTOR_IDENTIFICACION: null,
    SMAE_DECISION_AHA: null,
  });

  const again = box.run("agentes");
  assert.equal(again.status, 1);
  assert.match(again.stderr, new RegExp(`Los agentes ya están en ejecución \\(PID ${pid}\\)`));

  const status = box.run("agentes-status");
  assert.equal(status.status, 0);
  assert.match(status.stdout, new RegExp(`en ejecución \\(PID ${pid}\\)`));
  assert.match(status.stdout, /"ok":true/);

  const stopped = box.run("agentes-stop");
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.match(stopped.stdout, /Agentes detenidos\./);
  assert.ok(await waitForExit(pid));
  assert.equal(existsSync(box.pidFile), false);
});

test("agentes-stop no detiene un PID reutilizado por otro proceso", { skip: !hasFish }, async () => {
  const box = await sandbox();
  const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
  children.push(other);
  await mkdir(path.dirname(box.pidFile), { recursive: true });
  await writeFile(box.pidFile, `${other.pid}\n`);

  const stopped = box.run("agentes-stop");
  assert.equal(stopped.status, 0);
  assert.match(stopped.stdout, /Los agentes no están en ejecución\./);
  assert.ok(alive(other.pid));
  assert.equal(existsSync(box.pidFile), false);
});

test("agentes-status informa cuando los agentes no están en ejecución", { skip: !hasFish }, async () => {
  const box = await sandbox();
  const status = box.run("agentes-status");
  assert.equal(status.status, 1);
  assert.match(status.stdout, /Agentes:\s+no están en ejecución/);
  assert.match(status.stdout, new RegExp(`127\\.0\\.0\\.1:${box.port}/health no responde`));
});

test("status incluye a los agentes y advierte sobre el proyecto llm-bridge", { skip: !hasFish }, async () => {
  const box = await sandbox();

  const clean = box.run("status");
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /vLLM:\s+http:\/\/127\.0\.0\.1:8000\/health/);
  assert.match(clean.stdout, /Agentes:\s+no están en ejecución/);
  assert.doesNotMatch(clean.stderr, /llm-bridge/);

  const legacy = box.run("status", { FAKE_LEGACY: "1" });
  assert.equal(legacy.status, 0);
  assert.match(legacy.stderr, /Aviso: hay contenedores del proyecto anterior 'llm-bridge' en ejecución\./);
  assert.match(legacy.stderr, /Detenlos con: docker compose -p llm-bridge down/);
});

test("agentes exporta SMAE_AGENTS_PORT desde .env.local cuando no viene en el entorno", { skip: !hasFish }, async () => {
  const box = await sandbox();
  await writeFile(
    path.join(box.dir, ".env.local"),
    "LLM_MODEL=Qwen/Qwen3.5-0.8B\nAPP_TOKEN=\"clave-del-gestor\"\nLLM_BASE_URL=http://127.0.0.1:8000\nSMAE_AGENTS_PORT=9091\nSMAE_DATA_DIR=/tmp/smae-modelos\nSMAE_TUTOR_IDENTIFICACION=llm\nSMAE_DECISION_AHA=llm\n",
  );
  const bin = path.join(box.dir, "bin");
  const start = spawnSync("fish", ["comandos.fish", "agentes"], {
    cwd: box.dir,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: box.dir,
    },
  });
  try {
    assert.equal(start.status, 0, start.stderr || start.stdout);
    assert.match(start.stdout, /http:\/\/127\.0\.0\.1:9091\/health/);
    const health = await fetch("http://127.0.0.1:9091/health").then((r) => r.json());
    assert.equal(health.port, "9091");
    assert.equal(health.env.SMAE_DATA_DIR, "/tmp/smae-modelos");
    assert.equal(health.env.SMAE_TUTOR_IDENTIFICACION, "llm");
    assert.equal(health.env.SMAE_DECISION_AHA, "llm");
  } finally {
    if (existsSync(box.pidFile)) {
      const pid = Number(await readFile(box.pidFile, "utf8"));
      if (alive(pid)) process.kill(pid, "SIGTERM");
      await waitForExit(pid);
    }
  }
});

test("vllm, ollama y embeddings se detienen con error si el puerto 11434 está ocupado", { skip: !hasFish }, async () => {
  const box = await sandbox();
  let server;
  let listening = false;
  try {
    const s = createServer();
    await new Promise((resolve, reject) => {
      s.once("error", (err) => {
        if (err.code === "EADDRINUSE") {
          listening = true;
          resolve();
        } else {
          reject(err);
        }
      });
      s.listen(11434, "127.0.0.1", () => {
        server = s;
        listening = true;
        resolve();
      });
    });
  } catch {
    listening = true;
  }
  assert.equal(listening, true);

  try {
    for (const action of ["vllm", "ollama", "embeddings"]) {
      const run = box.run(action, { LLM_BRIDGE_NONINTERACTIVE: "1" });
      assert.equal(run.status, 1, `${action} debe salir con código 1 si el puerto 11434 está ocupado`);
      assert.match(run.stderr, /11434/);
      assert.match(run.stderr, /sudo systemctl stop ollama/);
    }
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  }
});

test("help lista las acciones de los agentes", { skip: !hasFish }, async () => {
  const box = await sandbox();
  const help = box.run("help");
  assert.equal(help.status, 0);
  for (const action of ["agentes ", "agentes-stop", "agentes-status"]) {
    assert.ok(help.stdout.includes(`  ${action}`), action);
  }
});
