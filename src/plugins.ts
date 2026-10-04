import { capabilityRegistry, canonicalCapabilityIds, capabilityBody } from './capability-registry.js';

export const BUILTIN_PLUGIN_IDS = [
  "ui",
  "security-owasp",
  "performance",
  "dry",
  "functional",
  "solid",
  "repo-style",
] as const;

export type PluginId = string;

const ALLOWED = new Set<string>(BUILTIN_PLUGIN_IDS);

export function normalizePluginIds(input: string[] | undefined | null): PluginId[] {
  const out: PluginId[] = [];
  for (const raw of input || []) {
    const rawId=String(raw).trim().toLowerCase();
    const id=rawId=== "ui" ? "ui" : canonicalCapabilityIds([rawId])[0];
    if (!ALLOWED.has(id) && !capabilityRegistry().some(c => c.id === id && ["overlay", "workflow"].includes(c.kind))) {
      throw new Error(`Unknown orchestrator plugin '${raw}'. Available: ${BUILTIN_PLUGIN_IDS.join(", ")}`);
    }
    if (!out.includes(id as PluginId)) out.push(id as PluginId);
  }
  return out.sort((a,b) => (capabilityRegistry().find(c=>c.id===canonicalCapabilityIds([a])[0])?.priority??0)-(capabilityRegistry().find(c=>c.id===canonicalCapabilityIds([b])[0])?.priority??0)||a.localeCompare(b));
}

export async function loadPluginOverlay(ids: string[] | undefined | null, codeProfile?: string | null) {
  const normalized = normalizePluginIds(ids);
  if (!normalized.length) return { ids: normalized, text: "" };

  const sections: string[] = [];
  for (const id of normalized) {
    if (id === "repo-style" && !codeProfile?.trim()) {
      throw new Error("Plugin 'repo-style' requires a persisted CODE_PROFILE. Run scan_code_profile first.");
    }
    sections.push(capabilityBody(canonicalCapabilityIds([id])[0]).trim());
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
    ...capabilityRegistry().filter(c => ["overlay","workflow"].includes(c.kind) && c.id !== "ui-core" && !ALLOWED.has(c.id)).map(c=>({id:c.id,purpose:c.description})),
  ];
}
