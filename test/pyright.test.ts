import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { CodeSymbol } from "@pal-lang/sdk/lang";
import pyright, { command } from "../src/index.js";
import { pyrightReferences } from "../src/references.js";

const TARGET: CodeSymbol = {
  id: "target", name: "target", kind: "function", parent: null, range: { start: { line: 1, col: 1 }, end: { line: 2, col: 13 } },
  params: [], returnType: null, awaitedType: null, returnsValue: true, bases: [], async: false, public: true, value: null,
};

test("the Pyright request deadline reaps a hung server", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "pal-pyright-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "x.py"), "def target():\n    return 1\n");
  const result = await pyrightReferences({ root, file: "x.py", symbol: TARGET,
    argv: [process.execPath, "-e", 'require("node:fs").writeFileSync("pid", String(process.pid)); setInterval(() => {}, 1000);'] }, 1000);
  assert.deepEqual(result, { outcome: "unavailable", reason: "Pyright request timed out." });
  const pid = Number(readFileSync(join(root, "pid"), "utf8"));
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});

test("the command is the project's own Pyright, most specific place first, and running nothing", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pal-pyright-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const place = (dir: string) => {
    mkdirSync(join(root, dir), { recursive: true });
    const file = join(root, dir, "pyright-langserver");
    writeFileSync(file, "#!/bin/sh\nexit 0\n");
    chmodSync(file, 0o755);
    return realpathSync(file);
  };
  const saved = process.env["PATH"];
  process.env["PATH"] = "";
  t.after(() => { process.env["PATH"] = saved; });
  assert.equal(command(root), null);
  const modules = place("node_modules/.bin");
  assert.deepEqual(command(root), { argv: [modules, "--stdio"], found: "node_modules/.bin/pyright-langserver" });
  const venv = place(".venv/bin");
  assert.deepEqual(command(root), { argv: [venv, "--stdio"], found: ".venv/bin/pyright-langserver" });
  assert.equal(typeof pyright.incomingReferences, "function");
  assert.match(pyright.topic!, /^# analyzer\/pyright: /);
});
