# DRY / duplication discipline

Reduce harmful duplication without forcing abstraction.
- Distinguish duplicated knowledge/policy from coincidentally similar code.
- Extract shared logic when two paths must evolve together; keep local duplication when abstraction would obscure domain differences.
- Prefer the repository's existing helpers/modules over introducing parallel utilities.
- Do not create generic frameworks for one-off repetition.
