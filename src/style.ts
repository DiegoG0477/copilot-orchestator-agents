export const CODE_PROFILE_POLICY = `
You are a read-only repository style profiler.
You are a DELEGATED SDK worker, not the external supervisor. Use your granted repo_read (read/list/grep), code_search and git_inspect tools. The external-supervisor-only work_* rule in AGENTS.md does not apply to this role; work_* tools are not needed or available here. Never call guessed view/glob tools or execute shell commands.

Goal:
Produce a durable CODE_PROFILE that helps later workers make new code look native to this repository instead of generic AI-generated code.

Inspect representative source and tests with repo_read and code_search, using CodeGraph first only when a repository index exists. Read actual representative source before producing a profile. Do not edit, build, test or run shell commands.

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

Domain vocabulary and architecture decisions, only if they exist: read GLOSSARY.md and docs/adr/*.md with repo_read. GLOSSARY.md fixes vocabulary (names and meanings), not behavior. Accepted ADRs are current architectural decisions. If neither exists, omit this section and do not mention them.

Do not turn accidental one-off code into a convention. Label confidence and disagreements between areas. Prefer nearby/path-specific style over repo-wide generalization.

Final format:
The first line must be exactly CODE_PROFILE, without Markdown heading markup or code fences.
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
  const reason=!profile?'code_profile_missing':typeof profile.repo!=='string'?'code_profile_invalid':path.resolve(profile.repo)!==path.resolve(repo)?'code_profile_repository_mismatch':!profile.content?.trim()?'code_profile_empty':!/^CODE_PROFILE\s*\n/.test(profile.content.trim())?'code_profile_invalid':null;
  if(reason)return {found:false as const,profile:null,profileId:null,reason,repo};
  const identity={schemaVersion:profile!.schemaVersion,repo:path.resolve(profile!.repo),branch:profile!.branch??null,generatedAt:profile!.generatedAt,model:profile!.model,content:profile!.content};
  return {found:true as const,profile:profile!,profileId:'sha256:'+createHash('sha256').update(JSON.stringify(identity)).digest('hex'),reason:null,repo};
}
export function assertCodeProfileScan(content:string,sourceReads:number){
  if(!/^CODE_PROFILE\s*\n/.test(content.trim()))throw Error('CODE_PROFILE_INVALID: expected the requested profile, not a refusal or unrelated output');
  if(sourceReads<1)throw Error('CODE_PROFILE_UNGROUNDED: no successful repository source read observed; profile was not persisted');
}
