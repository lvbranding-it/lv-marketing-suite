import { readFileSync } from "node:fs";
import ts from "typescript";

/**
 * Runs a server file in a test as it is written, with `modules` standing in for
 * what it imports (found by a part of the import's name). Returns its exports.
 */
export function loadSource(path: string, modules: Record<string, unknown>, fetch: unknown = undefined): Record<string, unknown> {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exported = {};
  new Function("require", "exports", "Deno", "fetch", outputText)((id: string) => {
    const name = Object.keys(modules).find((part) => id.includes(part));
    if (!name) throw new Error(`The test has nothing for ${id}`);
    return modules[name];
  }, exported, { env: { get: () => "configured" } }, fetch);
  return exported;
}
