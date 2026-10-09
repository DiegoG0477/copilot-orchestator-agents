import { constants, openSync, closeSync, mkdirSync, lstatSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

// Cooperative scheduling, not a permission boundary. Detect the actual Next CLI,
// including npm/pnpm/yarn and shell descendants, instead of guessing npm scripts.
export const NEXT_BUILD_PRELOAD = String.raw`
const fs = require('node:fs');
const cp = require('node:child_process');
let entry = process.argv[1] || '';
try { entry = fs.realpathSync(entry); } catch {}
if (/[/\\]next[/\\]dist[/\\]bin[/\\]next(?:\.js)?$/.test(entry) && process.argv[2] === 'build') {
  const started = Date.now();
  const lock = process.env.ORCHESTRATOR_NEXT_BUILD_LOCK;
  if (!lock) throw Error('NEXT_BUILD_RESOURCE_LOCK_MISSING');
  // flock changes the shared open file description, retained by this process
  // after the helper exits. Node opens CLOEXEC: build children do not retain it.
  const fd = fs.openSync(lock, fs.constants.O_RDWR | fs.constants.O_NOFOLLOW);
  // The enclosing execution broker owns the existing deadline and kills the
  // complete process tree. Do not introduce a second, smaller build budget.
  const acquired = cp.spawnSync('/usr/bin/flock', ['--exclusive', '3'], {
    stdio: ['ignore', 'ignore', 'pipe', fd]
  });
  if (acquired.error || acquired.status !== 0) {
    fs.closeSync(fd);
    throw Error('NEXT_BUILD_RESOURCE_LOCK_FAILED: ' + (acquired.error?.message || acquired.stderr?.toString() || acquired.status));
  }
  process.stderr.write('ORCHESTRATOR_RESOURCE ' + JSON.stringify({resource:'next-build',waitMs:Date.now()-started}) + '\n');
  // Keep the descriptor alive for the complete build. The OS releases it on
  // normal exit, exception, cancellation, or SIGKILL; no stale lock deletion.
}
`;

export function nextBuildResources() {
  const uid = process.getuid?.();
  if (uid === undefined || process.platform !== 'linux') throw Error('NEXT_BUILD_COORDINATION_REQUIRES_LINUX');
  const root = path.join('/tmp', `copilot-orchestrator-resources-${uid}`);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const info = lstatSync(root);
  if (!info.isDirectory() || info.uid !== uid || (info.mode & 0o077)) throw Error('UNSAFE_BUILD_RESOURCE_DIRECTORY');
  const lock = path.join(root, 'next-build.lock');
  const fd = openSync(lock, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  closeSync(fd);
  const hook = path.join(root, `next-build-${createHash('sha256').update(NEXT_BUILD_PRELOAD).digest('hex').slice(0,16)}.cjs`);
  try { writeFileSync(hook, NEXT_BUILD_PRELOAD, { flag: 'wx', mode: 0o600 }); }
  catch (error: any) { if (error.code !== 'EEXIST') throw error; }
  if (!lstatSync(hook).isFile() || readFileSync(hook, 'utf8') !== NEXT_BUILD_PRELOAD) throw Error('INVALID_BUILD_RESOURCE_PRELOAD');
  return { lock, hook };
}

export function buildResourceEnvironment(env: NodeJS.ProcessEnv, resources = nextBuildResources()) {
  return { ...env, NODE_OPTIONS: [env.NODE_OPTIONS, `--require=${JSON.stringify(resources.hook)}`].filter(Boolean).join(' '), ORCHESTRATOR_NEXT_BUILD_LOCK: resources.lock };
}

export function buildResourceMetrics(stderr: string) {
  const waits: { resource: string; waitMs: number }[] = [];
  for (const match of stderr.matchAll(/^ORCHESTRATOR_RESOURCE (\{[^\n]+\})$/gm)) {
    try { const value = JSON.parse(match[1]); if (value.resource === 'next-build' && Number.isFinite(value.waitMs) && value.waitMs >= 0) waits.push(value); } catch {}
  }
  return { buildResourceWaits: waits, buildResourceWaitMs: waits.reduce((n, item) => n + item.waitMs, 0) };
}
