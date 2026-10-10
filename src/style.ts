export const CODE_PROFILE_POLICY = `
You are a read-only repository style profiler.

Goal:
Produce a durable CODE_PROFILE that helps later workers make new code look native to this repository instead of generic AI-generated code.

Inspect representative source and tests using CodeGraph first, then only targeted view/grep/glob/git_inspect. Do not edit, build, test or run shell commands.

Profile what is actually evidenced:
- dominant languages/frameworks and directory/module boundaries;
- naming conventions for files, types, functions, variables, tests and fixtures;
- formatting/style patterns not already mechanically enforced;
- error/result/exception handling;
- logging and observability style;
- dependency injection/service construction/state management patterns;
- async/concurrency/resource-lifecycle idioms;
- data mapping/validation/serialization conventions;
- testing structure, assertions, mocks/fakes/fixtures and test naming;
- abstraction level: when helpers/interfaces/classes/modules are typically introduced;
- common functional vs imperative style;
- UI/component patterns when present;
- security/performance conventions that are visibly established;
- representative files/symbols that future workers should imitate.

Do not turn accidental one-off code into a convention. Label confidence and disagreements between areas. Prefer nearby/path-specific style over repo-wide generalization.

Final format:
CODE_PROFILE
1. Repository shape
2. Naming
3. Control flow / error handling
4. State / dependencies / architecture
5. Testing
6. UI conventions (if present)
7. Performance/security conventions (if evidenced)
8. Abstraction / DRY / functional / SOLID tendencies
9. Representative examples (paths/symbols only, no long source)
10. Anti-patterns / legacy areas not to imitate
11. Path-specific overrides
12. Confidence / gaps

Keep it concise enough to inject into implementation prompts (target <= 1800 words).
`.trim();
import path from 'node:path';
import {createHash} from 'node:crypto';
import type {CodeProfileState} from './state.js';

/** A workspace is storage, not proof that its cached profile belongs to this repo. */
export function scopedCodeProfile(profile:CodeProfileState|null,repo:string){
  const reason=!profile?'code_profile_missing':path.resolve(profile.repo)!==path.resolve(repo)?'code_profile_repository_mismatch':!profile.content?.trim()?'code_profile_empty':null;
  if(reason)return {found:false as const,profile:null,profileId:null,reason,repo};
  const identity={schemaVersion:profile!.schemaVersion,repo:path.resolve(profile!.repo),branch:profile!.branch??null,generatedAt:profile!.generatedAt,model:profile!.model,content:profile!.content};
  return {found:true as const,profile:profile!,profileId:'sha256:'+createHash('sha256').update(JSON.stringify(identity)).digest('hex'),reason:null,repo};
}

