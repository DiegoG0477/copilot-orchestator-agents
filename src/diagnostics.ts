import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

type DiagnosticData = Record<string, unknown>;

export interface OrchestratorIncident {
  timestamp: string;
  source: "mcp_internal" | "supervisor" | string;
  category: string;
  tool?: string;
  severity?: "info" | "warning" | "error" | string;
  message: string;
  taskId?: string | null;
  requestId?: string | null;
  objectiveKey?: string | null;
  sessionId?: string | null;
  details?: Record<string, unknown>;
  supervisorThought?: string | null;
}

function diagnosticsDir() {
  return path.resolve(
    process.env.ORCHESTRATOR_DIAGNOSTICS_DIR ||
    path.join(os.homedir(), ".local", "state", "copilot-orchestrator", "logs")
  );
}

function ensureDir() {
  const dir = diagnosticsDir();
  mkdirSync(dir, { recursive: true });
  return dir;
}


function sanitizeDiagnosticValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  const tokenLikePattern = /(ghp_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|sk-[A-Za-z0-9]+|xox[baprs]-[A-Za-z0-9-]+|AIza[0-9A-Za-z\-._~+/]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|Bearer\s+[A-Za-z0-9._~+/=-]+|token[:=]\s*['"]?[A-Za-z0-9._~+/=-]+|secret[:=]\s*['"]?[A-Za-z0-9._~+/=-]+|password[:=]\s*['"]?[A-Za-z0-9._~+/=-]+|authorization[:=]\s*['"]?[A-Za-z0-9._~+/=-]+|api[_-]?key[:=]\s*['"]?[A-Za-z0-9._~+/=-]+)/gi;
  if (typeof value === 'string') {
    const redacted = value.replace(tokenLikePattern, '[REDACTED]');
    if (redacted !== value) return redacted;
    return value.length > 4000 ? value.slice(0, 4000) : value;
  }
  if (Array.isArray(value)) return value.map((entry) => sanitizeDiagnosticValue(entry));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (/(token|secret|password|passwd|authorization|api.?key|credential|cookie|bearer|ghp_|github_pat_|sk-|jwt)/i.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeDiagnosticValue(entry);
      }
    }
    return out;
  }
  return value;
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

export function recordDiagnosticIncident(incident: OrchestratorIncident): void {
  try {
    const dir = ensureDir();
    const file = path.join(dir, "mcp-incidents.jsonl");
    rotateIfNeeded(file);
    const sanitizedMessage = String(sanitizeDiagnosticValue(incident.message) ?? "").replace(/\[REDACTED\]/g, "[REDACTED]");
    const sanitizedDetails = sanitizeDiagnosticValue(incident.details ?? {}) as Record<string, unknown>;
    const sanitizedSupervisorThought = sanitizeDiagnosticValue(incident.supervisorThought ?? null);
    appendFileSync(file, JSON.stringify({
      timestamp: incident.timestamp || new Date().toISOString(),
      source: incident.source,
      category: incident.category,
      tool: sanitizeDiagnosticValue(incident.tool ?? null) ?? null,
      severity: incident.severity ?? "info",
      message: sanitizedMessage,
      taskId: incident.taskId ?? null,
      requestId: incident.requestId ?? null,
      objectiveKey: incident.objectiveKey ?? null,
      sessionId: incident.sessionId ?? null,
      details: sanitizedDetails,
      supervisorThought: sanitizedSupervisorThought ?? null,
    }) + "\n", "utf8");
  } catch {
    // Fail-safe: never allow incident logging to crash the process.
  }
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
