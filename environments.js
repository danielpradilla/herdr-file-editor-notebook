import { exec } from "herdr";

// Inspect files only: discovering an environment must never execute its Python.
const FIND = `d=$1; home=$2; i=0
while [ $i -lt 12 ]; do
  base=\${d%/}
  localcfg="$base/.venv/pyvenv.cfg"
  for cfg in "$localcfg" "$base"/*/pyvenv.cfg "$base"/.[!.]*/pyvenv.cfg "$base"/..?*/pyvenv.cfg; do
    envdir=\${cfg%/pyvenv.cfg}
    if [ -f "$cfg" ] && [ -f "$envdir/bin/python" ] && [ -x "$envdir/bin/python" ]; then
      printf 'venv\t%s\\000' "$envdir"
    fi
  done
  if [ -f "$d/uv.lock" ] && [ -f "$d/pyproject.toml" ]; then
    printf 'uv\t%s\\000' "$d"
  fi
  [ "$d" = "$home" ] && break
  [ "$d" = / ] && break
  d=$(dirname "$d"); i=$((i+1))
done`;

/** @typedef {{id:string, root:string, kind:'venv'|'python'|'uv'|'bare', python?:string, label:string, detail:string}} Environment */

/** @param {string} dir @param {string} home @returns {Promise<Environment[]>} */
export async function environmentsFor(dir, home) {
  const found = await exec("sh", ["-c", FIND, "sh", dir, home]).catch(() => null);
  /** @type {Environment[]} */
  const venvs = [];
  const discovered = new Set();
  let uv = null;
  for (const line of (found?.stdout ?? "").split("\0")) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const kind = line.slice(0, tab), path = line.slice(tab + 1);
    if (kind === "venv") {
      const python = `${path}/bin/python`;
      if (discovered.has(python)) continue;
      discovered.add(python);
      const slash = path.lastIndexOf("/");
      const root = path.slice(0, slash) || "/";
      const label = `${path.slice(slash + 1)} · ${root === dir ? "Notebook folder" : "Parent folder"}`;
      venvs.push({ id: `venv:${python}`, root, kind, python, label, detail: python });
    } else if (kind === "uv" && !uv) {
      uv = { id: `uv:${path}`, root: path, kind, label: "uv project", detail: `${path} (uv syncs this project)` };
    }
  }

  const installed = await exec("uv", ["python", "list", "--only-installed", "--offline", "--no-python-downloads", "--output-format", "json"]).catch(() => null);
  let entries = [];
  try {
    const parsed = JSON.parse(installed?.stdout ?? "[]");
    if (Array.isArray(parsed)) entries = parsed.filter((p) => p && ["cpython", "pypy"].includes(p.implementation) && typeof p.path === "string" && p.path.startsWith("/"));
  } catch { /* uv may be unavailable or too old */ }
  const paths = [...new Set(entries.map((p) => p.path))];
  const checked = paths.length ? await exec("sh", ["-c", 'for p do [ -f "$p" ] && [ -x "$p" ] && printf "%s\\000" "$p"; done; true', "sh", ...paths]).catch(() => null) : null;
  const valid = new Set((checked?.stdout ?? "").split("\0"));
  /** @type {Environment[]} */
  const pythons = [];
  for (const p of entries) {
    if (!valid.delete(p.path) || discovered.has(p.path)) continue;
    pythons.push({
      id: `python:${JSON.stringify([dir, p.path])}`, root: dir, kind: "python", python: p.path,
      label: `${p.implementation} ${p.version ?? ""}`.trim(), detail: p.path,
    });
  }
  const bare = { id: `bare:${dir}`, root: dir, kind: /** @type {const} */ ("bare"), label: "Temporary Python", detail: "Non-project environment managed by uv" };
  return [...venvs, ...(uv ? [uv] : []), bare, ...pythons];
}
