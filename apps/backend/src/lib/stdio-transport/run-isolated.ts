import { spawn } from "node:child_process";

import { type Launch, processIsolation } from "./process-isolation";

const MAX_OUTPUT = 10 * 1024 * 1024;

/** A program that could not run, with what it wrote about it. */
export class ProgramError extends Error {
  constructor(
    message: string,
    readonly stderr = "",
  ) {
    super(message);
    this.name = "ProgramError";
  }
}

/**
 * Runs a program with no more access than the server `owner` has, and returns
 * what it prints. It is stopped, with the programs it started, when it takes
 * or prints too much. Rejects with a ProgramError.
 */
export function runIsolated(
  launch: Launch,
  owner: string,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const isolated = processIsolation.wrap(launch, owner);
    const child = spawn(isolated.command, isolated.args, {
      env: isolated.env,
      cwd: isolated.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      // A process group of its own, to stop it as a whole
      detached: true,
    });
    const output: Buffer[] = [];
    let size = 0;
    let stderr = "";
    let stopped: string | undefined;
    const kill = (signal: NodeJS.Signals) => {
      try {
        if (child.pid) process.kill(-child.pid, signal);
      } catch {
        // Already gone
      }
    };
    const stop = (reason: string) => {
      if (stopped) return;
      stopped = reason;
      // It may have files to remove
      kill("SIGTERM");
      setTimeout(() => kill("SIGKILL"), 2_000).unref();
    };
    const timer = setTimeout(() => stop("It took too long"), timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_OUTPUT) stop("It printed too much");
      else output.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4_000);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new ProgramError(error.message));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (stopped || code !== 0) {
        reject(new ProgramError(stopped ?? `It exited with ${code}`, stderr));
      } else {
        resolve(Buffer.concat(output).toString("utf8"));
      }
    });
  });
}
