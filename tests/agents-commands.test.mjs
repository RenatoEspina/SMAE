import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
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
      JAVA_HOME: process.env.JAVA_HOME ?? null,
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
  assert.equal(health.env.LLM_BASE_URL, "http://127.0.0.1:8000");
  assert.equal(health.env.LLM_MODEL, "Qwen/Qwen3.5-0.8B");
  assert.equal(health.env.SMAE_APP_TOKEN, "clave-del-gestor");
  assert.equal(health.env.SMAE_DATA_DIR, null);
  assert.equal(health.env.SMAE_TUTOR_IDENTIFICACION, null);
  assert.equal(health.env.SMAE_DECISION_AHA, null);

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

const FAKE_OLLAMA = `
import { unlinkSync, writeFileSync } from "node:fs";
const readyFile = process.env.FAKE_OLLAMA_READY_FILE;
if (readyFile) writeFileSync(readyFile, String(process.pid));
const shutdown = () => {
  if (readyFile) {
    try { unlinkSync(readyFile); } catch {}
  }
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
setInterval(() => {}, 1000);
`;

async function darwinSandbox() {
  const dir = await mkdtemp(path.join(tmpdir(), "smae-darwin-"));
  scratchDirs.push(dir);
  const bin = path.join(dir, "bin");
  const fakeJdk = path.join(dir, "fake-jdk");
  const fakeJdkBin = path.join(fakeJdk, "bin");
  const logFile = path.join(dir, "calls.log");
  const ollamaReadyFile = path.join(dir, "ollama.ready");
  const vllmReadyFile = path.join(dir, "vllm.ready");
  await mkdir(bin);
  await mkdir(fakeJdkBin, { recursive: true });
  await mkdir(path.join(dir, "agentes"));
  await mkdir(path.join(dir, "scripts"));
  await copyFile(script, path.join(dir, "comandos.fish"));
  await writeFile(path.join(dir, "agentes", "pom.xml"), "<project />\n");
  await writeFile(path.join(dir, "fake-agents.mjs"), FAKE_AGENTS);
  await writeFile(path.join(dir, "fake-ollama.mjs"), FAKE_OLLAMA);
  await writeFile(path.join(dir, "scripts", "load-course-material.mjs"), "console.log('material-loader-ok');\n");
  await writeFile(path.join(fakeJdkBin, "java"), "#!/bin/sh\nexit 0\n");
  await chmod(path.join(fakeJdkBin, "java"), 0o755);

  const forbidden = ["docker", "nvidia-smi", "systemctl", "ss"];
  for (const cmd of forbidden) {
    await writeFile(
      path.join(bin, cmd),
      `#!/bin/sh\necho "FORBIDDEN:${cmd} $*" >> "${logFile}"\nexit 99\n`,
    );
    await chmod(path.join(bin, cmd), 0o755);
  }

  const stubs = {
    uname: "#!/bin/sh\necho Darwin\n",
    nohup: `#!/bin/sh
echo "nohup $*" >> "${logFile}"
exec "$@"
`,
    vllm: `#!/bin/sh
echo "vllm $*" >> "${logFile}"
echo "VLLM_METAL_MULTIMODAL_MODE=\${VLLM_METAL_MULTIMODAL_MODE:-}" >> "${logFile}"
touch "${vllmReadyFile}"
exec "${process.execPath}" -e "process.on('SIGTERM', () => { try { require('node:fs').unlinkSync('${vllmReadyFile}'); } catch {} process.exit(0); }); setInterval(() => {}, 1000)" vllm serve
`,
    // BSD-faithful chmod: GNU --reference is unsupported and option parsing
    // stops at the first operand, so a "--" after the mode is a file name.
    chmod: `#!/bin/sh
while [ $# -gt 0 ]; do
  case "$1" in
    --reference*) exit 1 ;;
    --) shift; break ;;
    -*) shift ;;
    *) break ;;
  esac
done
mode="$1"
shift
for f in "$@"; do
  if [ "$f" = "--" ]; then
    echo "chmod: --: No such file or directory" >&2
    exit 1
  fi
done
exec /usr/bin/chmod "$mode" "$@"
`,
    // BSD stat -f '%Lp' prints the octal permission bits; GNU -f means filesystem status.
    stat: `#!/bin/sh
if [ "$1" = "-f" ] && [ "$2" = "%Lp" ]; then
  shift 2
  [ "$1" = "--" ] && shift
  exec /usr/bin/stat -c %a "$1"
fi
echo "stat: unsupported arguments: $*" >&2
exit 1
`,
    brew: `#!/bin/sh
echo "brew $*" >> "${logFile}"
if [ "$1" = "services" ]; then
  echo "Error: Invalid usage: \\\`brew services\\\` cannot run under tmux!" >&2
  exit 1
fi
if [ "$1" = "--prefix" ] && [ "$2" = "openjdk@25" ]; then
  echo "${fakeJdk}"
  exit 0
fi
exit 0
`,
    ollama: `#!/bin/sh
echo "ollama $*" >> "${logFile}"
if [ "$1" = "serve" ]; then
  FAKE_OLLAMA_READY_FILE="${ollamaReadyFile}" exec "${process.execPath}" "${path.join(dir, "fake-ollama.mjs")}" ollama serve
fi
if [ "$1" = "list" ]; then
  echo "NAME ID SIZE MODIFIED"
  exit 0
fi
exit 0
`,
    lsof: `#!/bin/sh
echo "lsof $*" >> "${logFile}"
for arg in "$@"; do
  case "$arg" in
    *8000*) [ -f "${vllmReadyFile}" ] && exit 0 || exit 1 ;;
    *11434*) [ -f "${ollamaReadyFile}" ] && exit 0 || exit 1 ;;
  esac
done
exit 1
`,
    pgrep: `#!/bin/sh
echo "pgrep $*" >> "${logFile}"
exec /usr/bin/pgrep "$@"
`,
    curl: `#!/bin/sh
echo "curl $*" >> "${logFile}"
for arg in "$@"; do
  case "$arg" in
    *8000/health*)
      [ -f "${vllmReadyFile}" ] && exit 0
      exit 7
      ;;
    *11434/api/tags*)
      [ -f "${ollamaReadyFile}" ] && echo '{"models":[]}' && exit 0
      exit 7
      ;;
    *11434/api/embed*)
      echo '{"embeddings":[[0.1]]}'
      exit 0
      ;;
    *127.0.0.1:*/health*)
      exec /usr/bin/curl "$@"
      ;;
  esac
done
exit 0
`,
    mvn: `#!/bin/sh
echo "mvn $*" >> "${logFile}"
for arg in "$@"; do
  if [ "$arg" = "exec:java" ]; then
    exec "${process.execPath}" "${path.join(dir, "fake-agents.mjs")}" agentes/pom.xml
  fi
done
exit 0
`,
  };
  for (const [name, body] of Object.entries(stubs)) {
    await writeFile(path.join(bin, name), body);
    await chmod(path.join(bin, name), 0o755);
  }

  const port = await freePort();
  const runDarwin = (args, extraEnv = {}) => spawnSync("fish", ["comandos.fish", ...args], {
    cwd: dir,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: dir,
      SMAE_AGENTS_PORT: String(port),
      LLM_BRIDGE_NONINTERACTIVE: "1",
      ...extraEnv,
    },
  });

  return { dir, fakeJdk, logFile, ollamaReadyFile, vllmReadyFile, port, runDarwin };
}

test("Darwin mode starts vllm-metal and ollama serve natively without brew services, rejects ollama generation, and avoids Linux-only tools", { skip: !hasFish }, async () => {
  const { dir, fakeJdk, logFile, vllmReadyFile, port, runDarwin } = await darwinSandbox();

  // 1. ollama generation subcommand fails non-zero and points to ./comandos.fish vllm.
  const ollamaGen = runDarwin(["ollama"]);
  assert.notEqual(ollamaGen.status, 0);
  assert.match(ollamaGen.stderr, /\.\/comandos\.fish vllm/);
  assert.equal(existsSync(path.join(dir, ".env.local")), false);

  // Fixture: a private .env.local with another key, to prove LLM_MODEL is merged and the mode kept.
  await writeFile(path.join(dir, ".env.local"), "APP_TOKEN=secret\n");
  await chmod(path.join(dir, ".env.local"), 0o640);

  // 2. Nothing answers on 11434: vllm launches nohup ollama serve, writes .smae/ollama.pid,
  // never calls brew, and launches vllm serve with MLX default and utilization 0.6.
  const vllmStart = runDarwin(["vllm"]);
  assert.equal(vllmStart.status, 0, vllmStart.stderr || vllmStart.stdout);

  // 3. help describes macOS vllm-metal mode without mentioning brew services.
  const help = runDarwin(["help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /macOS/);
  assert.match(help.stdout, /vllm-metal/);
  assert.doesNotMatch(help.stdout, /brew services/);
  const ollamaPidFile = path.join(dir, ".smae", "ollama.pid");
  const vllmPidFile = path.join(dir, ".smae", "vllm.pid");
  assert.equal(existsSync(ollamaPidFile), true);
  assert.equal(existsSync(vllmPidFile), true);
  const ollamaPid = Number((await readFile(ollamaPidFile, "utf8")).trim());
  const vllmPid = Number((await readFile(vllmPidFile, "utf8")).trim());
  assert.ok(alive(ollamaPid));
  assert.ok(alive(vllmPid));
  assert.ok(existsSync(path.join(dir, ".smae", "ollama.log")));
  assert.ok(existsSync(path.join(dir, ".smae", "vllm.log")));

  const logAfterVllm = await readFile(logFile, "utf8");
  assert.match(logAfterVllm, /^nohup ollama serve$/m);
  assert.doesNotMatch(logAfterVllm, /^brew\b/m, `vllm should never call brew:\n${logAfterVllm}`);

  const envContent = await readFile(path.join(dir, ".env.local"), "utf8");
  assert.match(envContent, /^LLM_MODEL=mlx-community\/Qwen3\.5-9B-MLX-4bit$/m);
  assert.doesNotMatch(envContent, /LLM_PROVIDER=ollama/);
  assert.match(envContent, /^APP_TOKEN=secret$/m);
  assert.equal(statSync(path.join(dir, ".env.local")).mode & 0o777, 0o640);
  assert.equal(existsSync(path.join(dir, ".env.local.tmp")), false);

  let agentsPid = null;
  const siblingOllama = spawn(
    process.execPath,
    ["-e", "setInterval(() => {}, 30000)", "ollama", "serve"],
    { stdio: "ignore" },
  );
  children.push(siblingOllama);

  try {
    // 4. agentes sets JAVA_HOME from brew --prefix openjdk@25 and receives persisted MLX LLM_MODEL.
    const started = runDarwin(["agentes"], { JAVA_HOME: "" });
    assert.equal(started.status, 0, started.stderr || started.stdout);
    agentsPid = Number((await readFile(path.join(dir, ".smae", "agentes.pid"), "utf8")).trim());
    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
    assert.equal(health.env.LLM_MODEL, "mlx-community/Qwen3.5-9B-MLX-4bit");
    assert.equal(health.env.JAVA_HOME, fakeJdk);

    // 5. status reports vLLM, SMAE-managed Ollama with PID, model list, and agents.
    const status = runDarwin(["status"]);
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stdout, /Modo macOS/);
    assert.match(status.stdout, new RegExp(`vLLM:.*PID ${vllmPid}`));
    assert.match(status.stdout, new RegExp(`Ollama:.*SMAE.*PID ${ollamaPid}`));
    assert.match(status.stdout, /NAME ID SIZE MODIFIED/);
    assert.match(status.stdout, new RegExp(`en ejecución \\(PID ${agentsPid}\\)`));

    // 6. material --gpu prints Metal notice and runs normal loader.
    const mat = runDarwin(["material", "--gpu"]);
    assert.equal(mat.status, 0, mat.stderr);
    assert.match(mat.stdout, /Metal/);
    assert.match(mat.stdout, /material-loader-ok/);

    // 7. stop kills only the pid-file PIDs (leaving siblingOllama untouched) and removes pid files.
    const stopped = runDarwin(["stop"]);
    assert.equal(stopped.status, 0, stopped.stderr);
    assert.ok(await waitForExit(agentsPid));
    assert.ok(await waitForExit(vllmPid));
    assert.ok(await waitForExit(ollamaPid));
    assert.equal(alive(siblingOllama.pid), true);
    assert.equal(existsSync(path.join(dir, ".smae", "agentes.pid")), false);
    assert.equal(existsSync(vllmPidFile), false);
    assert.equal(existsSync(ollamaPidFile), false);
  } finally {
    siblingOllama.kill("SIGKILL");
    if (agentsPid && alive(agentsPid)) process.kill(agentsPid, "SIGKILL");
    if (alive(vllmPid)) process.kill(vllmPid, "SIGKILL");
    if (alive(ollamaPid)) process.kill(ollamaPid, "SIGKILL");
  }

  const log = await readFile(logFile, "utf8");
  assert.doesNotMatch(log, /FORBIDDEN:/, `Linux-only tool invoked on Darwin:\n${log}`);
  assert.doesNotMatch(log, /brew services/, `brew services invoked on Darwin:\n${log}`);
  assert.match(log, /^nohup ollama serve$/m);
  assert.match(log, /^ollama serve$/m);
  assert.match(log, /ollama pull qwen3-embedding:4b/);
  assert.match(
    log,
    /nohup vllm serve mlx-community\/Qwen3\.5-9B-MLX-4bit --host 127\.0\.0\.1 --port 8000 --max-model-len 8192 --gpu-memory-utilization 0\.6 --max-num-batched-tokens 2048 --default-chat-template-kwargs \{"enable_thinking":false\}/,
  );
  assert.doesNotMatch(log, /--kv-cache-dtype/);
  assert.doesNotMatch(log, /--compilation-config/);
  assert.match(log, /^brew --prefix openjdk@25$/m);
  assert.match(log, /vllm serve mlx-community\/Qwen3\.5-9B-MLX-4bit --host 127\.0\.0\.1 --port 8000 --max-model-len 8192 --gpu-memory-utilization 0\.6 --max-num-batched-tokens 2048/);
  assert.match(log, /^VLLM_METAL_MULTIMODAL_MODE=text-only$/m);
  assert.match(log, /pgrep -f ollama serve/);
  assert.match(log, /pgrep -f vllm serve/);
  assert.match(log, /pgrep -f agentes\/pom\.xml/);

  // 8. Respect an explicit user override of VLLM_METAL_MULTIMODAL_MODE.
  await rm(vllmReadyFile, { force: true });
  const customStart = runDarwin(["vllm"], { VLLM_METAL_MULTIMODAL_MODE: "auto" });
  assert.equal(customStart.status, 0, customStart.stderr || customStart.stdout);
  const customPid = Number((await readFile(path.join(dir, ".smae", "vllm.pid"), "utf8")).trim());
  const customOllamaPid = Number((await readFile(path.join(dir, ".smae", "ollama.pid"), "utf8")).trim());
  try {
    const updatedLog = await readFile(logFile, "utf8");
    assert.match(updatedLog, /^VLLM_METAL_MULTIMODAL_MODE=auto$/m);
    assert.doesNotMatch(updatedLog, /brew services/);
  } finally {
    if (alive(customPid)) process.kill(customPid, "SIGKILL");
    if (alive(customOllamaPid)) process.kill(customOllamaPid, "SIGKILL");
  }
});

test("Darwin mode reuses an already-running external Ollama and leaves it running on stop and down", { skip: !hasFish }, async () => {
  const { dir, logFile, ollamaReadyFile, runDarwin } = await darwinSandbox();

  // Simulate an Ollama started outside SMAE (e.g. brew services start ollama outside tmux).
  const externalOllama = spawn(
    process.execPath,
    ["-e", "setInterval(() => {}, 30000)", "ollama", "serve"],
    { stdio: "ignore" },
  );
  children.push(externalOllama);
  await writeFile(ollamaReadyFile, `${externalOllama.pid}\n`);

  let vllmPid = null;
  const unrelatedProc = spawn(
    process.execPath,
    ["-e", "setInterval(() => {}, 30000)"],
    { stdio: "ignore" },
  );
  children.push(unrelatedProc);

  try {
    // 1. Ollama already answers: vllm does not launch ollama serve, prints reuse notice, and never calls brew.
    const vllmStart = runDarwin(["vllm"]);
    assert.equal(vllmStart.status, 0, vllmStart.stderr || vllmStart.stdout);
    assert.match(vllmStart.stdout, /Ollama ya está en ejecución.*se reutiliza/);
    assert.equal(existsSync(path.join(dir, ".smae", "ollama.pid")), false);
    vllmPid = Number((await readFile(path.join(dir, ".smae", "vllm.pid"), "utf8")).trim());
    assert.ok(alive(vllmPid));

    // 2. status marks Ollama as external and does not invoke brew services.
    const status = runDarwin(["status"]);
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stdout, /Ollama:.*externo/);
    assert.match(status.stdout, /NAME ID SIZE MODIFIED/);

    // 3. stop exits 0, stops vLLM, kills nothing on Ollama, and prints the left-running note.
    const stopped = runDarwin(["stop"]);
    assert.equal(stopped.status, 0, stopped.stderr);
    assert.ok(await waitForExit(vllmPid));
    assert.equal(existsSync(path.join(dir, ".smae", "vllm.pid")), false);
    assert.equal(alive(externalOllama.pid), true);
    assert.match(stopped.stdout, /no fue iniciado por SMAE/);
    assert.match(stopped.stdout, /brew services stop ollama/);
    assert.match(stopped.stdout, /tmux/);

    // 4. Even if .smae/ollama.pid holds a reused non-Ollama PID, down cleans it up, kills nothing, and exits 0.
    await mkdir(path.join(dir, ".smae"), { recursive: true });
    await writeFile(path.join(dir, ".smae", "ollama.pid"), `${unrelatedProc.pid}\n`);
    const downed = runDarwin(["down"]);
    assert.equal(downed.status, 0, downed.stderr);
    assert.equal(alive(unrelatedProc.pid), true);
    assert.equal(alive(externalOllama.pid), true);
    assert.equal(existsSync(path.join(dir, ".smae", "ollama.pid")), false);
    assert.match(downed.stdout, /no fue iniciado por SMAE/);
  } finally {
    externalOllama.kill("SIGKILL");
    unrelatedProc.kill("SIGKILL");
    if (vllmPid && alive(vllmPid)) process.kill(vllmPid, "SIGKILL");
  }

  const log = await readFile(logFile, "utf8");
  assert.doesNotMatch(log, /FORBIDDEN:/);
  assert.doesNotMatch(log, /brew services/);
  assert.doesNotMatch(log, /^brew\b/m);
  assert.doesNotMatch(log, /^(nohup )?ollama serve$/m);
  assert.match(log, /^pgrep -f ollama serve$/m);
  assert.match(log, /lsof -iTCP:11434/);
});

test("Darwin vllm prints brew tap/install hint when vllm command is missing", { skip: !hasFish }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "smae-darwin-novllm-"));
  scratchDirs.push(dir);
  const bin = path.join(dir, "bin");
  await mkdir(bin);
  await copyFile(script, path.join(dir, "comandos.fish"));
  await writeFile(path.join(bin, "uname"), "#!/bin/sh\necho Darwin\n");
  await chmod(path.join(bin, "uname"), 0o755);

  const res = spawnSync("fish", ["comandos.fish", "vllm"], {
    cwd: dir,
    encoding: "utf8",
    timeout: 30_000,
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: dir,
    },
  });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /brew tap vllm-project\/vllm-metal https:\/\/github\.com\/vllm-project\/vllm-metal/);
  assert.match(res.stderr, /brew install vllm-project\/vllm-metal\/vllm-metal/);
});
