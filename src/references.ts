import { spawn } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baseId, type CodeSymbol } from "@pal-lang/sdk/lang";
import type { IncomingReferenceQuery, IncomingReferenceResult } from "@pal-lang/sdk/analyzer";
import { createProtocolConnection, DocumentSymbol, Location, StreamMessageReader, StreamMessageWriter, type ProtocolConnection } from "vscode-languageserver-protocol/node";

function declarationNames(value: unknown, target: CodeSymbol, parent = ""): DocumentSymbol[] {
  if (!Array.isArray(value) || !value.every(DocumentSymbol.is)) throw new Error("Pyright returned invalid document symbols.");
  return value.flatMap((entry) => {
    const id = parent ? `${parent}.${entry.name}` : entry.name;
    const line = entry.selectionRange.start.line + 1;
    const matches = id === baseId(target.id) && line >= target.range.start.line && line <= target.range.end.line;
    return [...(matches ? [entry] : []), ...declarationNames(entry.children ?? [], target, id)];
  });
}

async function references(connection: ProtocolConnection, root: string, file: string, symbol: CodeSymbol): Promise<IncomingReferenceResult> {
  const rootUri = pathToFileURL(root).href;
  const uri = pathToFileURL(join(root, file)).href;
  const text = readFileSync(join(root, file), "utf8");
  const init = await connection.sendRequest<{ capabilities?: { referencesProvider?: unknown; positionEncoding?: string } }>("initialize", {
    processId: process.pid, rootUri, workspaceFolders: [{ uri: rootUri, name: "PAL workspace" }],
    capabilities: { general: { positionEncodings: ["utf-16"] }, workspace: { configuration: true }, textDocument: { documentSymbol: { hierarchicalDocumentSymbolSupport: true } } },
  });
  if (!init?.capabilities?.referencesProvider || (init.capabilities.positionEncoding ?? "utf-16") !== "utf-16") {
    return { outcome: "unavailable", reason: "Pyright did not offer UTF-16 incoming references." };
  }
  await connection.sendNotification("initialized", {});
  await connection.sendNotification("textDocument/didOpen", { textDocument: { uri, languageId: "python", version: 1, text } });
  const matches = declarationNames(await connection.sendRequest("textDocument/documentSymbol", { textDocument: { uri } }), symbol);
  const position = matches[0]?.selectionRange.start;
  if (matches.length !== 1 || !position || text.split(/\r?\n/)[position.line]?.slice(position.character, position.character + symbol.name.length) !== symbol.name) {
    return { outcome: "unavailable", reason: "Pyright could not locate the selected Python declaration uniquely." };
  }
  const result: unknown = await connection.sendRequest("textDocument/references", { textDocument: { uri }, position, context: { includeDeclaration: false } });
  if (result === null) return { outcome: "ok", sites: [] };
  if (!Array.isArray(result) || !result.every(Location.is)) throw new Error("Pyright returned invalid reference locations.");
  const sites = result.flatMap(({ uri: location, range: { start } }) => {
    const url = new URL(location);
    if (url.protocol !== "file:") return [];
    const path = relative(root, realpathSync(fileURLToPath(url)));
    if (path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) return [];
    return [{ file: path.split(sep).join("/"), line: start.line + 1, col: start.character + 1 }];
  });
  return { outcome: "ok", sites };
}

export async function pyrightReferences({ root, file, symbol, argv }: IncomingReferenceQuery, timeoutMs = 10_000): Promise<IncomingReferenceResult> {
  if (symbol.kind !== "function" && symbol.kind !== "method") return { outcome: "unavailable", reason: "Pyright incoming references support Python functions and methods." };
  const detached = process.platform !== "win32";
  const child = spawn(argv[0], argv.slice(1), { cwd: root, detached, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  const exited = new Promise<void>((done) => {
    child.once("exit", () => done());
    child.once("error", () => done());
  });
  const connection = createProtocolConnection(new StreamMessageReader(child.stdout), new StreamMessageWriter(child.stdin));
  connection.onRequest("workspace/configuration", ({ items }: { items: unknown[] }) => items.map(() => ({})));
  connection.onRequest("client/registerCapability", () => null);
  connection.onRequest("window/workDoneProgress/create", () => null);
  connection.listen();
  let timer: NodeJS.Timeout | undefined;
  try {
    const deadline = new Promise<IncomingReferenceResult>((done) => {
      timer = setTimeout(() => done({ outcome: "unavailable", reason: "Pyright request timed out." }), timeoutMs);
    });
    const stopped = exited.then(() => ({ outcome: "unavailable" as const, reason: "The Pyright process stopped before responding. Check the approved local command." }));
    const result = await Promise.race([references(connection, realpathSync(root), file, symbol), deadline, stopped]);
    if (result.outcome === "ok") {
      clearTimeout(timer);
      const shutdown = async () => {
        await connection.sendRequest("shutdown");
        await connection.sendNotification("exit");
        await exited;
      };
      await Promise.race([shutdown().catch(() => {}), exited, new Promise<void>((done) => { timer = setTimeout(done, 500); })]);
    }
    return result;
  } catch {
    return { outcome: "unavailable", reason: "Pyright failed to complete the reference query or returned an invalid response." };
  } finally {
    clearTimeout(timer);
    connection.dispose();
    if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
      if (detached) {
        try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
      } else child.kill("SIGKILL");
    }
    await exited;
  }
}
