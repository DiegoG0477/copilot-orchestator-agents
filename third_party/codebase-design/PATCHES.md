Upstream document preserved byte for byte (UPSTREAM.md, sha256 in SOURCE.json). Only SKILL.md is vendored; the upstream DEEPENING.md and DESIGN-IT-TWICE.md are not part of this snapshot and are not listed in the manifest.

Adapter for worker runtime (the upstream text is never edited):

- "Going deeper" links to DEEPENING.md and DESIGN-IT-TWICE.md: workers cannot open sibling files of a capability body. Treat those links as unavailable; work from this document alone.
- DESIGN-IT-TWICE.md asks for parallel sub-agents. Workers have no sub-agent fan-out (one task = one worker lane). Design alternative interfaces sequentially inside the worker's own result, and label them as alternatives.
- Interface language and principles apply to planning and review only. They do not authorize changes beyond the task's WRITE_SCOPE, the acceptance criteria, or the approved scope.
- Current user and task authority takes precedence over every principle here.
- Only the selected role (planner, scout, reviewer) loads this snapshot. Large sections use artifact handles.

License: upstream ships a LICENSE file (MIT, Copyright (c) 2026 Matt Pocock), copied here unchanged.
