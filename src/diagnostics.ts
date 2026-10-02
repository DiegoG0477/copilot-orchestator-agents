import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

type DiagnosticData = Record<string, unknown>;

function diagnosticsDir() {
  return path.resolve(
    process.env.ORCHESTRATOR_DIAGNOSTICS_DIR ||
    path.join(os.homedir(), ".local", "state", "copilot-orchestrator")
  );
}

function ensureDir() {
  const dir = diagnosticsDir();
  mkdirSync(dir, { recursive: true });
  return dir;
}

function serializeError(error: unknown) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message.slice(0, 4000),
      stack: String(error.stack || "").slice(0, 12000),
    };
  }
  return { message: String(error ?? "unknown").slice(0, 4000) };
}

function rotateIfNeeded(file: string) {
  try {
    if (existsSync(file) && statSync(file).size > 2 * 1024 * 1024) {
      const previous = file + ".1";
      try { renameSync(file, previous); } catch {}
    }
  } catch {}
}

export function recordDiagnosticEvent(type: string, data: DiagnosticData = {}) {
  try {
    const dir = ensureDir();
    const file = path.join(dir, "mcp-events.jsonl");
    rotateIfNeeded(file);
    appendFileSync(file, JSON.stringify({
      at: new Date().toISOString(),
      pid: process.pid,
      type,
      ...data,
    }) + "\n", "utf8");
  } catch {
    // Diagnostics must never crash the MCP.
  }
}

export function recordDiagnosticCrash(type: string, error: unknown, data: DiagnosticData = {}) {
  const payload = {
    at: new Date().toISOString(),
    pid: process.pid,
    type,
    error: serializeError(error),
    ...data,
  };
  try {
    const dir = ensureDir();
    writeFileSync(path.join(dir, "last-crash.json"), JSON.stringify(payload, null, 2) + "\n", "utf8");
  } catch {}
  recordDiagnosticEvent(type, { ...data, error: payload.error });
}

export function readMcpDiagnostics(limit = 80) {
  const dir = ensureDir();
  const eventsFile = path.join(dir, "mcp-events.jsonl");
  const crashFile = path.join(dir, "last-crash.json");
  let events: any[] = [];
  let lastCrash: any = null;
  try {
    const lines = readFileSync(eventsFile, "utf8").split(/\r?\n/).filter(Boolean);
    events = lines.slice(-Math.max(1, Math.min(500, limit))).map((line) => {
      try { return JSON.parse(line); } catch { return { raw: line }; }
    });
  } catch {}
  try {
    lastCrash = JSON.parse(readFileSync(crashFile, "utf8"));
  } catch {}
  return {
    diagnosticsDir: dir,
    eventsFile,
    crashFile,
    lastCrash,
    events,
  };
}
