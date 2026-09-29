# Repository style conformity

Use the persisted CODE_PROFILE as a strong local prior.
- Match naming, file placement, error handling, test style, dependency injection/state patterns, async/concurrency idioms, formatting and abstraction level already used nearby.
- Prefer representative local examples over generic framework conventions.
- If the profile conflicts with explicit task requirements or correctness/security, follow the explicit requirement and explain the deviation.
- Do not cargo-cult detected quirks that are clearly bugs/deprecated patterns.
