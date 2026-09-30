# Functional programming guidance

Use functional techniques where they improve clarity/testability; do not force a functional rewrite.
- Prefer pure transformations, explicit inputs/outputs, immutability and small composable functions for policy/calculation code.
- Isolate side effects at boundaries when compatible with repository style.
- Avoid clever chains/monads/recursion when the local language/style favors straightforward imperative code.
- Keep error handling and state transitions explicit.
