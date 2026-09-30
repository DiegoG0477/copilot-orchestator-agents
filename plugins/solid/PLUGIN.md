# SOLID / flexible design principles

Apply SOLID as heuristics, not a mandate for Clean Architecture.
- SRP: separate responsibilities when they change for different reasons.
- OCP: prefer extension points only when variation is real.
- LSP: preserve behavioral contracts.
- ISP: avoid forcing consumers to depend on unrelated capabilities.
- DIP: abstract volatile/external dependencies where it genuinely improves testing/evolution.
- Favor the repository's existing architecture. Do not introduce layers/interfaces solely to satisfy a pattern checklist.
