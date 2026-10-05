#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CopilotClient } from "@github/copilot-sdk";

const configPath = path.resolve(
  process.env.ORCHESTRATOR_MODELS_CONFIG ||
  path.join(os.homedir(), ".config", "copilot-orchestrator", "models.json")
);

const client = new CopilotClient();
await client.start();

function canon(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function unique(ids) {
  return [...new Set(ids.filter(Boolean))];
}

function exact(ids, wanted) {
  const cw = canon(wanted);
  return ids.find((id) => canon(id) === cw) || null;
}

function choose(ids, profile, candidates, overrideEnv) {
  const override = process.env[overrideEnv]?.trim();
  if (override) {
    const hit = exact(ids, override);
    if (!hit) {
      throw new Error(`${profile}: ${overrideEnv}=${override} is not available in the Copilot SDK catalog`);
    }
    return { model: hit, reason: `override ${overrideEnv}` };
  }

  for (const candidate of candidates) {
    const hit = exact(ids, candidate.id);
    if (hit) return { model: hit, reason: candidate.label };
  }

  throw new Error(
    `${profile}: none of the compatible candidates are available: ${candidates.map((x) => x.id).join(", ")}`
  );
}

const candidates = {
  validator: [
    { id: "gpt-6-luna", label: "preferred GPT-6 Luna for bounded validation" },
    { id: "mai-code-1.1-flash", label: "fallback MAI-Code-1.1-Flash" },
    { id: "gpt-5.6-luna", label: "fallback GPT-5.6 Luna" },
    { id: "claude-haiku-4.5", label: "fallback Claude Haiku 4.5" },
  ],
  writer: [
    { id: "gpt-6-luna", label: "preferred GPT-6 Luna for evidence-grounded writing" },
    { id: "mai-code-1.1-flash", label: "fallback MAI-Code-1.1-Flash" },
    { id: "gpt-5.6-luna", label: "fallback GPT-5.6 Luna" },
    { id: "claude-haiku-4.5", label: "fallback Claude Haiku 4.5" },
  ],
  scout: [
    { id: "gpt-6-luna", label: "preferred GPT-6 Luna for read-only scouting" },
    { id: "gpt-5.6-luna", label: "fallback GPT-5.6 Luna" },
    { id: "mai-code-1.1-flash", label: "fallback MAI-Code-1.1-Flash" },
    { id: "claude-haiku-4.5", label: "fallback Claude Haiku 4.5" },
  ],
  cheap: [
    { id: "gemini-3.8-flash", label: "preferred Gemini 3.8 Flash" },
    { id: "mai-code-1.1-flash", label: "fallback MAI-Code-1.1-Flash" },
    { id: "claude-haiku-4.5", label: "fallback Claude Haiku 4.5" },
    { id: "gpt-6-luna", label: "fallback GPT-6 Luna" },
    { id: "gpt-5.6-luna", label: "fallback GPT-5.6 Luna" },
  ],
  premium_probe: [
    { id: "claude-sonnet-5", label: "preferred Claude Sonnet 5 for bounded premium planning" },
    { id: "claude-sonnet-5.5", label: "fallback Claude Sonnet 5.5" },
    { id: "gpt-5.6-terra", label: "fallback GPT-5.6 Terra" },
    { id: "gpt-5.4", label: "fallback GPT-5.4" },
  ],
  default: [
    { id: "claude-sonnet-5", label: "preferred Claude Sonnet 5" },
    { id: "claude-sonnet-5.5", label: "fallback Claude Sonnet 5.5" },
    { id: "gpt-5.6-terra", label: "fallback GPT-5.6 Terra" },
    { id: "gpt-5.4", label: "fallback GPT-5.4" },
    { id: "gpt-5.3-codex", label: "fallback GPT-5.3-Codex" },
  ],
  deep: [
    { id: "claude-sonnet-5.5", label: "preferred Claude Sonnet 5.5" },
    { id: "claude-sonnet-5", label: "fallback Claude Sonnet 5" },
    { id: "gpt-5.6-terra", label: "fallback GPT-5.6 Terra" },
    { id: "gpt-5.4", label: "fallback GPT-5.4" },
  ],
  fallback: [
    { id: "gpt-5.6-terra", label: "preferred GPT-5.6 Terra" },
    { id: "gpt-5.4", label: "fallback GPT-5.4" },
    { id: "gpt-5.3-codex", label: "fallback GPT-5.3-Codex" },
    { id: "grok-4.7", label: "fallback Grok 4.7" },
    { id: "kimi-k3", label: "fallback Kimi K3" },
  ],
};

try {
  const live = await client.rpc.models.list({});
  const ids = unique(live.models.map((m) => m.id));

  const validator = choose(ids, "validator", candidates.validator, "ORCHESTRATOR_VALIDATOR_MODEL");
  const writer = choose(ids, "writer", candidates.writer, "ORCHESTRATOR_WRITER_MODEL");
  const scout = choose(ids, "scout", candidates.scout, "ORCHESTRATOR_SCOUT_MODEL");
  const cheap = choose(ids, "cheap", candidates.cheap, "ORCHESTRATOR_CHEAP_MODEL");
  const premiumProbe = choose(ids, "premium_probe", candidates.premium_probe, "ORCHESTRATOR_PREMIUM_PROBE_MODEL");
  const def = choose(ids, "default", candidates.default, "ORCHESTRATOR_DEFAULT_MODEL");
  const deep = choose(ids, "deep", candidates.deep, "ORCHESTRATOR_DEEP_MODEL");
  const fallback = choose(ids, "fallback", candidates.fallback, "ORCHESTRATOR_FALLBACK_MODEL");

  let previous = {};
  try { previous = JSON.parse(await readFile(configPath, "utf8")); } catch {}
  const oldProfiles = previous?.profiles || {};
  // Copilot SDK currently rejects sessionLimits.maxAiCredits < 30.
  // Keep scout cost control as an advisory target, separate from the hard SDK cap.
  const budget = (name) => Number(oldProfiles?.[name]?.maxAiCredits) >= 30
    ? Number(oldProfiles[name].maxAiCredits)
    : 30;
  const softTarget = (name, fallback) => {
    const explicitTarget = Number(oldProfiles?.[name]?.targetAiCredits);
    if (explicitTarget > 0) return explicitTarget;
    const legacyCap = Number(oldProfiles?.[name]?.maxAiCredits);
    if (legacyCap > 0 && legacyCap < 30) return legacyCap;
    return fallback;
  };
  const scoutTarget = (() => {
    const explicitTarget = Number(oldProfiles?.scout?.targetAiCredits);
    if (explicitTarget > 0) return explicitTarget;
    const legacyScoutCap = Number(oldProfiles?.scout?.maxAiCredits);
    if (legacyScoutCap > 0 && legacyScoutCap < 30) return legacyScoutCap;
    return 12;
  })();

  const out = {
    profiles: {
      auto_reviewer: {model:oldProfiles.auto_reviewer?.model || "gpt-6-luna",maxAiCredits:30,targetAiCredits:1},
      critic: { model: oldProfiles.critic?.model || validator.model, maxAiCredits: 30, targetAiCredits: softTarget("critic", 1.5) },
      advisor: { model: oldProfiles.advisor?.model || premiumProbe.model, maxAiCredits: 30, targetAiCredits: softTarget("advisor", 3) },
      validator: { model: validator.model, maxAiCredits: budget("validator"), targetAiCredits: softTarget("validator", 8) },
      writer: { model: writer.model, maxAiCredits: budget("writer"), targetAiCredits: softTarget("writer", 6) },
      scout: { model: scout.model, maxAiCredits: budget("scout"), targetAiCredits: scoutTarget },
      cheap: { model: cheap.model, maxAiCredits: budget("cheap"), targetAiCredits: softTarget("cheap", 12), extensionAiCredits: Number(oldProfiles?.cheap?.extensionAiCredits) || 40 },
      premium_probe: { model: premiumProbe.model, maxAiCredits: budget("premium_probe"), targetAiCredits: softTarget("premium_probe", 5) },
      default: { model: def.model, maxAiCredits: budget("default"), targetAiCredits: softTarget("default", 14), extensionAiCredits: Number(oldProfiles?.default?.extensionAiCredits) || 45 },
      deep: { model: deep.model, maxAiCredits: budget("deep"), targetAiCredits: softTarget("deep", 18), extensionAiCredits: Number(oldProfiles?.deep?.extensionAiCredits) || 50 },
      fallback: { model: fallback.model, maxAiCredits: budget("fallback"), extensionAiCredits: Number(oldProfiles?.fallback?.extensionAiCredits) || 45 },
    },
  };

  await mkdir(path.dirname(configPath), { recursive: true });
  await writeFile(configPath, JSON.stringify(out, null, 2) + "\n", "utf8");

  console.log(`Configured ${configPath}`);
  console.log(`  validator-> ${validator.model} (${validator.reason}); SDK cap=${out.profiles.validator.maxAiCredits}, soft target=${out.profiles.validator.targetAiCredits}`);
  console.log(`  writer   -> ${writer.model} (${writer.reason}); SDK cap=${out.profiles.writer.maxAiCredits}, soft target=${out.profiles.writer.targetAiCredits}`);
  console.log(`  scout    -> ${scout.model} (${scout.reason}); SDK cap=${out.profiles.scout.maxAiCredits}, soft target=${out.profiles.scout.targetAiCredits}`);
  console.log(`  cheap    -> ${cheap.model} (${cheap.reason}); SDK cap=${out.profiles.cheap.maxAiCredits}, soft target=${out.profiles.cheap.targetAiCredits}, approved extension=${out.profiles.cheap.extensionAiCredits}`);
  console.log(`  probe    -> ${premiumProbe.model} (${premiumProbe.reason}); SDK cap=${out.profiles.premium_probe.maxAiCredits}, soft target=${out.profiles.premium_probe.targetAiCredits}`);
  console.log(`  default  -> ${def.model} (${def.reason}); SDK cap=${out.profiles.default.maxAiCredits}, soft target=${out.profiles.default.targetAiCredits}, approved extension=${out.profiles.default.extensionAiCredits}`);
  console.log(`  deep     -> ${deep.model} (${deep.reason}); SDK cap=${out.profiles.deep.maxAiCredits}, soft target=${out.profiles.deep.targetAiCredits}, approved extension=${out.profiles.deep.extensionAiCredits}`);
  console.log(`  fallback -> ${fallback.model} (${fallback.reason})`);
  console.log(JSON.stringify(out, null, 2));

  if (!exact(ids, "gemini-3.8-flash")) {
    console.warn("[INFO] Gemini 3.8 Flash is not exposed by this Copilot SDK catalog, even if another Copilot surface may show it. The cheap profile used the first compatible SDK-visible fallback.");
  }
} catch (error) {
  console.error(`Could not auto-configure model profiles: ${error instanceof Error ? error.message : String(error)}`);
  try {
    const live = await client.rpc.models.list({});
    console.error("Available unique model IDs:");
    for (const id of unique(live.models.map((m) => m.id))) console.error(`  ${id}`);
  } catch {}
  process.exitCode = 2;
} finally {
  try { await client.stop?.(); } catch {}
}
