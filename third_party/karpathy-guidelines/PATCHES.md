Upstream document preserved byte for byte (UPSTREAM.md, sha256 in SOURCE.json). Runtime adapter: no live-fetch, no implicit dependency installation, no native edit/shell bypass. Current user/task authority takes precedence over every guideline in this snapshot.

Adapter for worker runtime (the upstream text is never edited):

- "If something is unclear, stop. Name what's confusing. Ask." → an implementation worker cannot ask the user. It stops with `NEEDS_DECISION` on its own line, as defined by the Requirement ambiguity gate in WORKER_POLICY (src/index.ts). Scope expansion stays `NEEDS_APPROVAL`.
- "State your assumptions explicitly. If uncertain, ask." → minor assumptions go into the worker result. Only material ambiguity with two or more readings uses `NEEDS_DECISION`.
- "Define success criteria" / "state a brief plan" → the plan's verify checks must map to acceptance criteria already in the task; they do not replace them.
- Only the selected role loads this snapshot (implementation, reviewer). Large sections use artifact handles.

License evidence (no LICENSE file upstream; do not invent one):

- The upstream repository has no root LICENSE file. The MIT license is declared in three places: the SKILL.md frontmatter (`license: MIT`), `.claude-plugin/plugin.json`, and the README "## License" section ("MIT").
- LICENSE-EVIDENCE.txt is a copy of the upstream README.md, which carries the MIT declaration.
- Risk accepted by the repository owner: the absence of a formal LICENSE file is a documented, minor risk and is not claimed to be resolved.
