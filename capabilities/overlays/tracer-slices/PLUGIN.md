Attribution: inspired by the to-tickets rules in mattpocock/skills (MIT), commit 49dd158. Written in this repository's own terms.

Slice rules for the plan:
- Each slice is a thin but complete cut through every layer it touches, and it is verifiable on its own.
- Each slice must fit one fresh worker context window (one worker lane). If it does not, split it.
- Preparatory refactors come first: make the change easy, then make the easy change.
- Declare each slice's dependencies on other slices. A slice with no unmet dependency can start now.
- A wide mechanical refactor is sequenced as expand-contract: add the new shape beside the old one, migrate callers in batches sized by blast radius (each batch blocked by the first step), and delete the old shape only when nothing uses it.
- Put the test seam in the slice's acceptance criteria: prefer an existing seam, as high as possible. If the seam choice is material and unresolved, raise it as an openDecision.
- Keep allowedPaths and ownedPaths on every slice: write scope is enforced from them.
