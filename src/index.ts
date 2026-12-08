/** The Pyright analyzer (analyzer contract 1): callers of Python functions and methods, from the project's own Pyright. */
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import type { AnalyzerCommand, AnalyzerSpec } from "@pal-lang/sdk/analyzer";
import { pyrightReferences } from "./references.js";

const PROGRAM = process.platform === "win32" ? "pyright-langserver.cmd" : "pyright-langserver";

/** The places a project installs Pyright, most specific first. */
const LOCAL = [join(".venv", "bin", PROGRAM), join("venv", "bin", PROGRAM), join("node_modules", ".bin", PROGRAM)];

function executable(path: string): string | null {
  try {
    const real = realpathSync(path);
    if (!statSync(real).isFile()) return null;
    accessSync(real, constants.X_OK);
    return real;
  } catch {
    return null;
  }
}

/** The project's Pyright language server, else one on PATH; nothing is run. */
export function command(root: string): AnalyzerCommand | null {
  for (const relative of LOCAL) {
    const found = executable(join(root, relative));
    if (found) return { argv: [found, "--stdio"], found: relative.split("\\").join("/") };
  }
  for (const dir of (process.env["PATH"] ?? "").split(delimiter).filter(Boolean)) {
    const found = executable(join(dir, PROGRAM));
    if (found) return { argv: [found, "--stdio"], found: "PATH" };
  }
  return null;
}

const topic = `# analyzer/pyright: callers of Python code, from Pyright

Pyright finds callers PAL's own references cannot see, such as a call through a
variable or a re-export. Use it on a Python source with analyzers = ["pyright"].

RIGHT   analyzers = ["pyright"], then pal-cli plugin trust analyzer pyright
WRONG   reading its callers as certain: they are advisory, shown apart from PAL's

It runs the project's Pyright language server, found in .venv/bin, venv/bin or
node_modules/.bin, else on PATH (install it with pip install pyright or npm i -D pyright).
pal-cli plugin trust analyzer pyright shows that program and approves it; a
different program later needs the approval again. pal-cli refs <symbol> then
lists its callers under a separate heading. Functions and methods only.
`;

const pyright: AnalyzerSpec = { command, incomingReferences: (query) => pyrightReferences(query), topic };

export default pyright;
