import fs from "node:fs";
import path from "node:path";

/** An executable named like a shell would find it. */
export function resolveExecutable(
  command: string,
  pathVariable: string | undefined,
  cwd: string,
): string | undefined {
  const isFile = (candidate: string) => {
    try {
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  };
  if (command.includes("/")) {
    const candidate = path.resolve(cwd, command);
    return isFile(candidate) ? candidate : undefined;
  }
  for (const dir of (pathVariable ?? "").split(":")) {
    if (!dir) continue;
    const candidate = path.resolve(cwd, dir, command);
    if (isFile(candidate)) return candidate;
  }
  return undefined;
}
