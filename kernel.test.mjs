// node --experimental-vm-modules --test kernel.test.mjs
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as crypto from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { createContext, SourceTextModule, SyntheticModule } from "node:vm";

const run = promisify(execFile);
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const cx = { timer: { after: (_, callback) => queueMicrotask(callback) } };
const plain = (value) => JSON.parse(JSON.stringify(value));

async function backend({ exec, hc, fetch, shared = () => undefined, setShared = () => {}, terminals = () => [] }) {
  const context = createContext({ fetch });
  const stub = (bindings) => new SyntheticModule(Object.keys(bindings), function () {
    for (const [name, value] of Object.entries(bindings)) this.setExport(name, value);
  }, { context });
  const moduleFor = async (file) => new SourceTextModule(await readFile(new URL(file, import.meta.url), "utf8"), { context });
  const kernel = await moduleFor("./kernel.js");
  const deps = {
    "./environments.js": await moduleFor("./environments.js"),
    herdr: stub({ exec, hc, shared, setShared, terminals }),
    crypto: stub(crypto),
    websocket: stub({ WebSocket: { connect: async () => ({}) } }),
  };
  await kernel.link((name) => deps[name]);
  await kernel.evaluate();
  return kernel.namespace;
}

async function venv(root, { name = ".venv", config = true, executable = true } = {}) {
  const bin = join(root, name, "bin");
  await mkdir(bin, { recursive: true });
  if (config) await writeFile(join(root, name, "pyvenv.cfg"), "home = /usr/bin\n");
  const python = join(bin, "python");
  await writeFile(python, "#!/bin/sh\nexit 73\n");
  if (executable) await chmod(python, 0o700);
  return python;
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "herdr-env-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("discovery prefers local venv over uv, includes home and filters invalid interpreter paths", async (t) => {
  const root = await fixture(t);
  const home = join(root, "home");
  const ancestor = join(home, "parent");
  const dir = join(ancestor, "notebook\nfolder");
  const python = await venv(dir);
  const alternate = await venv(dir, { name: "analysis env" });
  const hidden = await venv(dir, { name: ".gpu" });
  await venv(ancestor, { executable: false });
  const parentPython = await venv(ancestor, { name: "venv" });
  const homePython = await venv(home);
  await venv(root);
  await writeFile(join(dir, "uv.lock"), "");
  await writeFile(join(dir, "pyproject.toml"), "");
  const installed = join(root, "python3.12");
  await writeFile(installed, "#!/bin/sh\nexit 74\n", { mode: 0o700 });
  const { environmentsFor } = await backend({ exec: async (command, args) => {
    if (command === "sh") return ok((await run(command, args)).stdout);
    assert.equal(command, "uv");
    assert.deepEqual(Array.from(args), ["python", "list", "--only-installed", "--offline", "--no-python-downloads", "--output-format", "json"]);
    const entry = { implementation: "cpython", version: "3.12.5" };
    return ok(JSON.stringify([
      { ...entry, path: installed }, { ...entry, path: installed }, { ...entry, path: join(root, "missing") },
      { ...entry, path: alternate },
      { ...entry, path: join(ancestor, ".venv/bin/python") }, { ...entry, path: "python3" },
      { ...entry, implementation: "other", path: python },
    ]));
  } });
  const envs = plain(await environmentsFor(dir, home));
  assert.deepEqual(envs.map((e) => [e.kind, e.root, e.python]), [
    ["venv", dir, python], ["venv", dir, alternate], ["venv", dir, hidden],
    ["venv", ancestor, parentPython], ["venv", home, homePython], ["uv", dir, undefined],
    ["bare", dir, undefined], ["python", dir, installed],
  ]);
  assert.match(envs[0].label, /Notebook folder/);
  assert.match(envs[3].label, /Parent folder/);
  assert.equal(envs[3].detail, parentPython);
  assert.match(envs[5].detail, /sync/);
  assert.equal((await environmentsFor(home, home))[0].python, homePython);
  const deep = join(home, ...Array(12).fill("sub"));
  await mkdir(deep, { recursive: true });
  assert.equal((await environmentsFor(deep, home))[0].kind, "bare");
});

test("a missing config or pyproject does not qualify and absent uv does not remove the bare choice", async (t) => {
  const home = await fixture(t);
  const dir = join(home, "notebook");
  await venv(dir, { config: false });
  await writeFile(join(dir, "uv.lock"), "");
  const { environmentsFor } = await backend({ exec: async (command, args) => {
    if (command !== "sh") throw new Error("uv unavailable");
    return ok((await run(command, args)).stdout);
  } });
  assert.deepEqual(plain(await environmentsFor(dir, home)).map((e) => e.kind), ["bare"]);
  await writeFile(join(dir, "pyproject.toml"), "");
  assert.deepEqual(plain(await environmentsFor(dir, home)).map((e) => e.kind), ["uv", "bare"]);
  const local = await venv(dir, { name: "venv" });
  await venv(home);
  assert.equal((await environmentsFor(dir, home))[0].python, local);
});

const exact = (python) => ({ id: `exact:${python}`, root: "/project", kind: "python", python });

test("server shares only a descriptor ID and starts python3 with the pinned interpreter", async () => {
  const a = exact("/bin/python3.11"), b = exact("/opt/Python path/bin/python3.12");
  const launches = [], checks = [], killed = [], posts = [];
  let registry = { "/project": { terminal: "legacy", port: 8888, token: "unused" } };
  const { serverFor, serverTerminal, release, sweep, Kernel } = await backend({
    exec: async (cmd, args) => {
      if (cmd === "hc") killed.push(args[1]);
      else checks.push([cmd, ...args]);
      return ok();
    },
    hc: async (args) => {
      launches.push(Array.from(args));
      return ok(JSON.stringify({ address: `terminal-${launches.length}` }));
    },
    fetch: async (url, opts) => {
      if (opts.body) posts.push(JSON.parse(opts.body));
      return { ok: true, text: async () => '{"id":"kernel-id"}' };
    },
    shared: () => registry,
    setShared: (_, value) => { registry = value; },
    terminals: () => Object.values(registry).map(({ terminal }) => ({ address: terminal })),
  });
  sweep();
  const starting = serverFor(a, "notebook-a", cx);
  assert.equal(starting, serverFor(a, "second-notebook", cx));
  const [first, second] = await Promise.all([starting, serverFor(b, "notebook-b", cx)]);
  assert.notEqual(first.terminal, second.terminal);
  assert.deepEqual(checks, [a, b].map(({ python }) => [python, "-I", "-c", "import ipykernel"]));
  for (const [i, { python }] of [a, b].entries()) {
    const argv = launches[i];
    assert.equal(argv[argv.indexOf("-c") + 2], python);
    assert.match(argv[argv.indexOf("-c") + 1], /"argv": \[python, "-m", "ipykernel_launcher"/);
    assert.ok(argv.includes("--no-project"));
    assert.ok(argv.includes("--isolated"));
  }
  assert.equal(serverTerminal(a), first.terminal);
  assert.equal(serverTerminal(b), second.terminal);
  await Kernel.start(first, "subfolder", "notebook-metadata");
  assert.deepEqual(posts, [{ name: "python3", path: "subfolder" }]);
  assert.equal(release(a, "notebook-a"), false);
  await release(a, "second-notebook");
  assert.equal(serverTerminal(a), null);
  assert.equal(serverTerminal(b), second.terminal);
  assert.deepEqual(killed, ["legacy", first.terminal]);
});

test("missing ipykernel stops before server launch, with a selected-interpreter remedy", async () => {
  const env = exact("/env with spaces/bin/python");
  const { serverFor } = await backend({
    exec: async () => ({ code: 1, stderr: "No module named ipykernel" }),
    hc: async () => assert.fail("should not launch another environment"),
  });
  await assert.rejects(serverFor(env, "nb", cx), /'\/env with spaces\/bin\/python' -m pip install ipykernel/);
});

test("last user can release while the terminal is still starting", async () => {
  const env = exact("/bin/python");
  const launch = Promise.withResolvers(), terminal = Promise.withResolvers();
  const killed = [];
  const { serverFor, release } = await backend({
    exec: async (command, args) => {
      if (command === "hc") killed.push(args[1]);
      return ok();
    },
    hc: async () => { launch.resolve(); return terminal.promise; },
  });
  const starting = serverFor(env, "nb", cx);
  await launch.promise;
  assert.equal(release(env, "nb"), true);
  terminal.resolve(ok('{"address":"orphan"}'));
  await assert.rejects(starting, /no longer needs this server/);
  assert.deepEqual(killed, ["orphan"]);
});
