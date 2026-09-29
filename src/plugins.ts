import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BUILTIN_PLUGIN_IDS = [
  "ui",
  "security-owasp",
  "performance",
  "dry",
  "functional",
  "solid",
  "repo-style",
] as const;

export type PluginId = typeof BUILTIN_PLUGIN_IDS[number];

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "..");
const ALLOWED = new Set<string>(BUILTIN_PLUGIN_IDS);

export function normalizePluginIds(input: string[] | undefined | null): PluginId[] {
  const out: PluginId[] = [];
  for (const raw of input || []) {
    const id = String(raw).trim().toLowerCase();
    if (!ALLOWED.has(id)) {
      throw new Error(`Unknown orchestrator plugin '${raw}'. Available: ${BUILTIN_PLUGIN_IDS.join(", ")}`);
    }
    if (!out.includes(id as PluginId)) out.push(id as PluginId);
  }
  return out;
}

export async function loadPluginOverlay(ids: string[] | undefined | null, codeProfile?: string | null) {
  const normalized = normalizePluginIds(ids);
  if (!normalized.length) return { ids: normalized, text: "" };

  const sections: string[] = [];
  for (const id of normalized) {
    if (id === "repo-style" && !codeProfile?.trim()) {
      throw new Error("Plugin 'repo-style' requires a persisted CODE_PROFILE. Run scan_code_profile first.");
    }
    const p = path.join(ROOT, "plugins", id, "PLUGIN.md");
    sections.push((await readFile(p, "utf8")).trim());
  }
  if (normalized.includes("repo-style") && codeProfile?.trim()) {
    sections.push(`# Persisted CODE_PROFILE\n\n${codeProfile.trim()}`);
  }
  return {
    ids: normalized,
    text: `ENGINEERING PLUGINS\n${sections.join("\n\n---\n\n")}`,
  };
}

export function pluginCatalog() {
  return [
    { id: "ui", purpose: "UI/UX, accessibility, focus/remote interaction and design-system consistency" },
    { id: "security-owasp", purpose: "OWASP-oriented security review and secure implementation where relevant" },
    { id: "performance", purpose: "Measured/structurally justified performance work" },
    { id: "dry", purpose: "Reduce harmful duplication without abstraction-for-abstraction's-sake" },
    { id: "functional", purpose: "Use pure/composable functional techniques where they fit local style" },
    { id: "solid", purpose: "Flexible SOLID heuristics without forcing Clean Architecture" },
    { id: "repo-style", purpose: "Conform new code to the persisted repository CODE_PROFILE" },
  ];
}
