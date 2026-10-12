import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { selectCheapVariant, type CheapVariant, type CheapRoutingDecision } from './cheap-routing.js';

export type ModelProfile = {
  model: string;
  providerId?: 'github' | 'openadapter';
  candidates?: import('./balancer/types.js').Candidate[];
  pinned?: boolean;
  /** SDK-enforced session ceiling. Copilot currently requires >=30. */
  maxAiCredits?: number;
  /** Advisory orchestrator target; may be lower than the SDK hard minimum. */
  targetAiCredits?: number;
  /** User-approval extension ceiling for a healthy existing session. */
  extensionAiCredits?: number;
};

export type ModelProfilesFile = {
  modelPreset?: string;
  profiles: Record<string, ModelProfile>;
  cheapVariants?: Partial<Record<'bounded' | 'coupled', { model: string; source?: 'preset' | 'user'; candidates?: Array<{providerId:'github'|'openadapter';modelId:string;certificationStatus:string;activation?:string;capabilities?:unknown;billing?:unknown}> }>>;
  excludedModels?: string[];
  discovery?: { catalog?: Array<{ id: string; availabilitySource?: string }> };
};

export function modelProfilesPath() {
  return path.resolve(
    process.env.ORCHESTRATOR_MODELS_CONFIG ||
      path.join(os.homedir(), ".config", "copilot-orchestrator", "models.json"),
  );
}

export async function loadModelProfiles(): Promise<ModelProfilesFile> {
  const file = modelProfilesPath();
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    throw new Error(
      `Model profile config not found at ${file}. Create it before using profile-based routing. ` +
        `You can still pass an explicit model to spawn_worker.`,
      { cause: error },
    );
  }
  const parsed = JSON.parse(raw) as ModelProfilesFile;
  if (!parsed || typeof parsed !== "object" || !parsed.profiles || typeof parsed.profiles !== "object") {
    throw new Error(`Invalid model profile config at ${file}: expected {"profiles": {...}}`);
  }
  return parsed;
}

export async function resolveModelProfile(profile: string, selection: { cheapVariant?: CheapVariant; cheapVariantReason?: string; explicitModel?: string } = {}): Promise<{ profile: string; model: string; maxAiCredits?: number; targetAiCredits?: number; extensionAiCredits?: number; cheapRouting?: CheapRoutingDecision }> {
  const config = await loadModelProfiles();
  const value = config.profiles[profile];
  if (!value) {
    throw new Error(`Unknown model profile '${profile}' in ${modelProfilesPath()}. Available: ${Object.keys(config.profiles).join(", ") || "none"}`);
  }
  if (profile === 'advisor' && (value.model !== 'claude-sonnet-5.5' || value.providerId === 'openadapter')) throw Error('ADVISOR_MODEL_POLICY: Sonnet 5.5 via Copilot required');
  if (!value.model || typeof value.model !== "string") {
    throw new Error(`Profile '${profile}' has no valid model id in ${modelProfilesPath()}`);
  }
  if (selection.cheapVariant !== undefined && profile !== 'cheap') throw Error('CHEAP_VARIANT_PROFILE_REQUIRED: variants apply only to profile=cheap; mechanical and expensive routing are unchanged');
  const selected = profile === 'cheap' ? selectCheapVariant(config, selection) : null;
  return { profile, model: selected?.model ?? value.model, maxAiCredits: value.maxAiCredits, targetAiCredits: value.targetAiCredits, extensionAiCredits: value.extensionAiCredits, ...(selected ? {cheapRouting:selected.cheapRouting} : {}) };
}
