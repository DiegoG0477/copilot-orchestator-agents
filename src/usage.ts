import { readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

type AnyRecord = Record<string, any>;

function n(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

async function exists(file: string) {
  try { await stat(file); return true; } catch { return false; }
}

async function readJson(file: string) {
  return JSON.parse(await readFile(file, "utf8")) as AnyRecord;
}

function dateParts(value: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { year: Number(map.year), month: Number(map.month), day: Number(map.day) };
}

function ymd(year: number, month: number, day: number) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function calendarShift(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days, 12, 0, 0));
  return ymd(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

function localDate(value: unknown, timeZone: string) {
  const date = new Date(String(value || ""));
  if (!Number.isFinite(date.getTime())) return null;
  const p = dateParts(date, timeZone);
  return ymd(p.year, p.month, p.day);
}

function monthEnd(month: string) {
  const [year, mon] = month.split("-").map(Number);
  const end = new Date(Date.UTC(year, mon, 0, 12, 0, 0));
  return ymd(end.getUTCFullYear(), end.getUTCMonth() + 1, end.getUTCDate());
}

function enumerateDates(from: string, to: string) {
  const out: string[] = [];
  for (let current = from; current <= to; current = calendarShift(current, 1)) out.push(current);
  return out;
}

function add(target: Record<string, number>, key: string, value: number) {
  target[key] = (target[key] || 0) + value;
}

function workerRun(run: AnyRecord) {
  return String(run.kind || "").startsWith("worker.");
}

function runCredits(run: AnyRecord) {
  return n(run.telemetry?.usage?.aiCredits ?? run.aiCredits);
}

function modelCreditEntries(run: AnyRecord) {
  const metrics = run.telemetry?.usage?.modelMetrics || {};
  const entries = Object.entries(metrics)
    .map(([model, metric]) => [model, n((metric as AnyRecord)?.aiCredits)] as const)
    .filter(([, credits]) => credits > 0);
  const credits = runCredits(run);
  if (entries.length) {
    const attributed = entries.reduce((sum, [, value]) => sum + value, 0);
    const remainder = Math.max(0, credits - attributed);
    return remainder > 0.000001 ? [...entries, ["(unattributed)", remainder] as const] : entries;
  }
  return credits > 0 ? [[String(run.model || "unknown"), credits] as const] : [];
}

function roleFor(run: AnyRecord) {
  if (run.role) return String(run.role);
  if (run.profile === "scout") return "scout";
  if (run.profile === "validator") return "validator";
  if (run.profile === "writer") return "writer";
  return "implementation";
}

async function findWorkspaces(sprintsRoot: string) {
  const root = path.resolve(sprintsRoot);
  const found: string[] = [];
  if (!(await exists(root))) return found;

  const visit = async (dir: string, depth: number) => {
    if (depth > 3) return;
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }

    if (entries.some((entry) => entry.isDirectory() && entry.name === ".orchestrator")) {
      const runs = path.join(dir, ".orchestrator", "runs");
      if (await exists(runs)) found.push(dir);
      return;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith(".") || ["node_modules", "dist", "build"].includes(entry.name)) continue;
      await visit(path.join(dir, entry.name), depth + 1);
    }
  };

  await visit(root, 0);
  return [...new Set(found)].sort();
}

async function workspaceData(workspace: string) {
  const stateRoot = path.join(workspace, ".orchestrator");
  const runsDir = path.join(stateRoot, "runs");
  const tasksDir = path.join(stateRoot, "tasks");
  const sprintFile = path.join(stateRoot, "sprint.json");

  const runs: AnyRecord[] = [];
  try {
    for (const file of (await readdir(runsDir)).filter((name) => name.endsWith(".json")).sort()) {
      try { runs.push(await readJson(path.join(runsDir, file))); } catch {}
    }
  } catch {}

  const tasks: Record<string, AnyRecord> = {};
  try {
    for (const file of (await readdir(tasksDir)).filter((name) => name.endsWith(".json"))) {
      try {
        const task = await readJson(path.join(tasksDir, file));
        if (task.id) tasks[String(task.id)] = task;
      } catch {}
    }
  } catch {}

  let sprint: AnyRecord | null = null;
  try { sprint = await readJson(sprintFile); } catch {}

  return {
    workspace,
    workspaceKey: path.basename(workspace),
    sprint,
    tasks,
    runs,
  };
}

export type GlobalUsagePeriod = "day" | "7d" | "30d" | "month";
export type GlobalUsageDetail = "auto" | "summary" | "full";

export async function buildGlobalUsageReport(options: {
  period: GlobalUsagePeriod;
  date?: string | null;
  month?: string | null;
  timeZone?: string | null;
  detail?: GlobalUsageDetail;
  sprintsRoot?: string | null;
}) {
  const timeZone = options.timeZone?.trim() || process.env.ORCHESTRATOR_USAGE_TIME_ZONE || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const todayParts = dateParts(new Date(), timeZone);
  const today = ymd(todayParts.year, todayParts.month, todayParts.day);

  let from: string;
  let to: string;
  if (options.period === "day") {
    from = to = options.date?.trim() || today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error("day report date must be YYYY-MM-DD.");
  } else if (options.period === "7d") {
    to = options.date?.trim() || today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error("7d report end date must be YYYY-MM-DD.");
    from = calendarShift(to, -6);
  } else if (options.period === "30d") {
    to = options.date?.trim() || today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error("30d report end date must be YYYY-MM-DD.");
    from = calendarShift(to, -29);
  } else {
    const month = options.month?.trim() || today.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("month report must be YYYY-MM.");
    from = `${month}-01`;
    to = monthEnd(month);
  }

  const detail: GlobalUsageDetail = options.detail === "auto" || !options.detail
    ? (options.period === "day" ? "full" : "summary")
    : options.detail;

  const sprintsRoot = path.resolve(options.sprintsRoot || process.env.ORCHESTRATOR_SPRINTS_ROOT || path.join(os.homedir(), "ai-sprints"));
  const workspaces = await findWorkspaces(sprintsRoot);
  const loaded = await Promise.all(workspaces.map(workspaceData));
  const dates = enumerateDates(from, to);

  const dayMap = new Map<string, {
    date: string;
    aiCredits: number;
    runs: number;
    modelCalls: number;
    toolCalls: number;
    durationMs: number;
    models: Record<string, number>;
    workspaces: Record<string, number>;
  }>();
  for (const date of dates) {
    dayMap.set(date, { date, aiCredits: 0, runs: 0, modelCalls: 0, toolCalls: 0, durationMs: 0, models: {}, workspaces: {} });
  }

  const totals = { aiCredits: 0, runs: 0, modelCalls: 0, toolCalls: 0, durationMs: 0, sessions: 0, tasks: 0, workspaces: 0, sprints: 0, supervisorTurns: 0, activeDays: 0, averageCreditsPerActiveDay: 0, averageCreditsPerCalendarDay: 0 };
  const models: Record<string, number> = {};
  const roles: Record<string, number> = {};
  const profiles: Record<string, number> = {};
  const workspaceTotals: Record<string, number> = {};
  const taskAgg = new Map<string, AnyRecord>();
  const sessionAgg = new Map<string, AnyRecord>();
  const workspaceDetails: AnyRecord[] = [];

  for (const workspace of loaded) {
    let workspaceCredits = 0;
    let workspaceRuns = 0;
    let workspaceTurns = 0;

    for (const run of workspace.runs) {
      const date = localDate(run.finishedAt || run.createdAt, timeZone);
      if (!date || date < from || date > to) continue;

      if (run.kind === "supervisor.turn") {
        workspaceTurns += 1;
        totals.supervisorTurns += 1;
        continue;
      }
      if (!workerRun(run)) continue;

      const credits = runCredits(run);
      const day = dayMap.get(date)!;
      workspaceCredits += credits;
      workspaceRuns += 1;
      totals.aiCredits += credits;
      totals.runs += 1;
      totals.modelCalls += n(run.telemetry?.usage?.modelCalls);
      totals.toolCalls += n(run.telemetry?.tools?.total);
      totals.durationMs += n(run.telemetry?.durationMs);
      day.aiCredits += credits;
      day.runs += 1;
      day.modelCalls += n(run.telemetry?.usage?.modelCalls);
      day.toolCalls += n(run.telemetry?.tools?.total);
      day.durationMs += n(run.telemetry?.durationMs);
      add(day.workspaces, workspace.workspaceKey, credits);
      add(workspaceTotals, workspace.workspaceKey, credits);
      add(roles, roleFor(run), credits);
      add(profiles, String(run.profile || "unknown"), credits);

      for (const [model, modelCredits] of modelCreditEntries(run)) {
        add(models, model, modelCredits);
        add(day.models, model, modelCredits);
      }

      const taskId = String(run.taskId || "(no-task)");
      const taskKey = `${workspace.workspaceKey}::${taskId}`;
      const task = workspace.tasks[taskId] || {};
      const t = taskAgg.get(taskKey) || {
        workspaceKey: workspace.workspaceKey,
        sprintId: workspace.sprint?.id || null,
        taskId: run.taskId || null,
        title: task.title || null,
        objectiveKey: task.objectiveKey || null,
        workKind: task.workKind || null,
        aiCredits: 0,
        runs: 0,
        sessions: new Set<string>(),
      };
      t.aiCredits += credits;
      t.runs += 1;
      if (run.sessionId) t.sessions.add(String(run.sessionId));
      taskAgg.set(taskKey, t);

      const sessionId = String(run.sessionId || `(no-session:${run.runId || totals.runs})`);
      const sessionKey = `${workspace.workspaceKey}::${sessionId}`;
      const session = sessionAgg.get(sessionKey) || {
        workspaceKey: workspace.workspaceKey,
        sprintId: workspace.sprint?.id || null,
        sessionId: run.sessionId || null,
        taskId: run.taskId || null,
        taskTitle: task.title || null,
        role: roleFor(run),
        profile: run.profile || null,
        model: run.model || null,
        startedAt: run.createdAt || null,
        finishedAt: run.finishedAt || null,
        aiCredits: 0,
        runs: 0,
        durationMs: 0,
        modelCalls: 0,
        toolCalls: 0,
        toolFailures: 0,
        outcomes: [] as string[],
      };
      session.aiCredits += credits;
      session.runs += 1;
      session.durationMs += n(run.telemetry?.durationMs);
      session.modelCalls += n(run.telemetry?.usage?.modelCalls);
      session.toolCalls += n(run.telemetry?.tools?.total);
      session.toolFailures += n(run.telemetry?.tools?.failures);
      if (run.createdAt && (!session.startedAt || String(run.createdAt) < String(session.startedAt))) session.startedAt = run.createdAt;
      if (run.finishedAt && (!session.finishedAt || String(run.finishedAt) > String(session.finishedAt))) session.finishedAt = run.finishedAt;
      if (run.error) session.outcomes.push("error");
      else if (run.cheapGovernorTriggered) session.outcomes.push("cheap_governor");
      else if (/rollover/.test(String(run.kind || ""))) session.outcomes.push("rollover");
      sessionAgg.set(sessionKey, session);
    }

    if (workspaceCredits > 0 || workspaceTurns > 0) {
      workspaceDetails.push({
        workspaceKey: workspace.workspaceKey,
        sprintId: workspace.sprint?.id || null,
        sprintTitle: workspace.sprint?.title || null,
        projectKey: workspace.sprint?.projectKey || null,
        goal: workspace.sprint?.goal || null,
        aiCredits: workspaceCredits,
        runs: workspaceRuns,
        supervisorTurns: workspaceTurns,
      });
    }
  }

  const tasks: AnyRecord[] = [...taskAgg.values()]
    .map((task: AnyRecord) => ({ ...task, sessions: task.sessions instanceof Set ? task.sessions.size : 0 }))
    .sort((a: AnyRecord, b: AnyRecord) => n(b.aiCredits) - n(a.aiCredits));
  const sessions: AnyRecord[] = [...sessionAgg.values()]
    .sort((a: AnyRecord, b: AnyRecord) => n(b.aiCredits) - n(a.aiCredits));
  workspaceDetails.sort((a, b) => b.aiCredits - a.aiCredits);

  totals.sessions = sessions.length;
  totals.tasks = tasks.length;
  totals.workspaces = workspaceDetails.filter((w) => w.aiCredits > 0).length;
  totals.sprints = new Set(workspaceDetails.filter((w) => w.aiCredits > 0).map((w) => w.sprintId).filter(Boolean)).size;

  const days = dates.map((date) => {
    const day = dayMap.get(date)!;
    return {
      ...day,
      models: Object.fromEntries(Object.entries(day.models).sort((a, b) => b[1] - a[1])),
      workspaces: Object.fromEntries(Object.entries(day.workspaces).sort((a, b) => b[1] - a[1])),
    };
  });

  totals.activeDays = days.filter((day) => day.aiCredits > 0).length;
  totals.averageCreditsPerActiveDay = totals.activeDays > 0 ? totals.aiCredits / totals.activeDays : 0;
  totals.averageCreditsPerCalendarDay = dates.length > 0 ? totals.aiCredits / dates.length : 0;
  const peakDay = [...days].sort((a, b) => b.aiCredits - a.aiCredits)[0] || null;

  const report: AnyRecord = {
    formatVersion: 1,
    scope: "all Copilot Orchestrator workspaces under ORCHESTRATOR_SPRINTS_ROOT",
    excludes: "Copilot AI credits consumed outside this MCP/orchestrator are not present in local run telemetry.",
    sprintsRoot,
    timeZone,
    period: options.period,
    range: { from, to, days: dates.length },
    totals,
    peakDay: peakDay ? { date: peakDay.date, aiCredits: peakDay.aiCredits, models: peakDay.models } : null,
    models: Object.fromEntries(Object.entries(models).sort((a, b) => b[1] - a[1])),
    roles: Object.fromEntries(Object.entries(roles).sort((a, b) => b[1] - a[1])),
    profiles: Object.fromEntries(Object.entries(profiles).sort((a, b) => b[1] - a[1])),
    workspaces: workspaceDetails,
    days,
  };

  if (detail === "full") {
    report.tasks = tasks;
    report.sessions = sessions;
    report.supervisorTurns = loaded.flatMap((workspace) => workspace.runs
      .filter((run) => run.kind === "supervisor.turn")
      .filter((run) => {
        const date = localDate(run.createdAt, timeZone);
        return date && date >= from && date <= to;
      })
      .map((run) => ({
        workspaceKey: workspace.workspaceKey,
        sprintId: workspace.sprint?.id || null,
        markerId: run.runId || null,
        client: run.client || null,
        label: run.label || null,
        createdAt: run.createdAt || null,
      }))
    );
  } else {
    report.topTasks = tasks.slice(0, 12);
    report.topSessions = options.period === "day" ? sessions.slice(0, 30) : sessions.slice(0, 10);
  }

  return report;
}
