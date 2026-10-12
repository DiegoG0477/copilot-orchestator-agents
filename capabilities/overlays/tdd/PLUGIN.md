Attribution: rules extended from the tdd skill in mattpocock/skills (MIT), commit 49dd158, written in this repository's own terms.

Use one failing behavioral regression, apply the smallest fix, then rerun it. Activate only for an explicit TDD request when tests are permitted and a harness exists. Do not invent a test prerequisite for documentation, migrations or prototypes.

- Put each test at a seam declared in the PLAN. If no seam exists and the choice is material, emit NEEDS_DECISION instead of guessing.
- Red before green: see the test fail for the stated reason before writing the fix.
- Avoid three anti-patterns: tests coupled to implementation details; tautological tests whose expected value comes from the code under test (take it from an independent source); horizontal slicing (all tests first, then all code). Work one cycle at a time.
- Refactoring is not part of the loop. Refactor only after the suite is green, and keep behavior unchanged.
