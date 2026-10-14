Attribution: baseline adapted from the code-review skill in mattpocock/skills (MIT), commit 49dd158, which lists the twelve code smells from Fowler's Refactoring, chapter 3. Written in this repository's own terms.

Report two axes separately and never merge them into one ranking:
- Standards: does the change follow the documented repository standards and CODE_PROFILE?
- Spec: does it implement the acceptance criteria faithfully?

A documented repository standard always wins. When it covers a smell, suppress that smell.
Each smell is a labeled judgment (for example "possible Feature Envy"), never a hard violation. Skip anything a tool already enforces.

Smells to consider, each as "what it is -> how it is usually fixed":
- Mysterious Name -> rename so it says what it does.
- Duplicated Code -> extract the shared behavior.
- Feature Envy -> move the behavior next to the data it uses.
- Data Clumps -> group values that always travel together.
- Primitive Obsession -> introduce a small type for a domain value.
- Repeated Switches -> move the branching behind one polymorphic or table-driven point.
- Shotgun Surgery -> consolidate a change that touches many places.
- Divergent Change -> split a module that changes for unrelated reasons.
- Speculative Generality -> remove hooks nothing uses.
- Message Chains -> hide the chain behind one call.
- Middle Man -> remove a delegate that adds nothing.
- Refused Bequest -> stop inheriting behavior the subtype rejects.

Report findings only under a clearly labeled "Smell baseline" section. Do not alter VALIDATION_DECISION, VALIDATION_FAILURE_JSON, FINAL_COVERAGE_JSON or any other machine-readable marker.
