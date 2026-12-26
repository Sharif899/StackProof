// Honest line counting. Production lines are source and web console files
// only. Tests, docs prose and generated files are reported separately.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export interface LineReport {
  production: number;
  tests: number;
  byFile: Record<string, number>;
}

function walk(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      found.push(...walk(path));
    } else {
      found.push(path);
    }
  }
  return found;
}

function countLines(path: string): number {
  const text = readFileSync(path, "utf8");
  if (text.length === 0) return 0;
  return text.split("\n").filter((line) => line.trim().length > 0).length;
}

export function countProjectLines(root: string): LineReport {
  const byFile: Record<string, number> = {};
  let production = 0;
  let tests = 0;
  const sourceFiles = walk(join(root, "src")).filter((path) => path.endsWith(".ts"));
  const webFiles = walk(join(root, "docs")).filter((path) =>
    /\.(html|css|js)$/.test(path),
  );
  for (const path of [...sourceFiles, ...webFiles]) {
    const lines = countLines(path);
    byFile[path.slice(root.length + 1)] = lines;
    production += lines;
  }
  for (const path of walk(join(root, "tests")).filter((p) => p.endsWith(".ts"))) {
    const lines = countLines(path);
    byFile[path.slice(root.length + 1)] = lines;
    tests += lines;
  }
  return { production, tests, byFile };
}
