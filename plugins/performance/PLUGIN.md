# Performance engineering

Optimize measured or structurally justified bottlenecks, not imagined ones.
- Identify hot paths, allocation/I/O/network round trips, serialization, locking/concurrency and cache behavior relevant to the task.
- Preserve correctness first; avoid premature micro-optimization.
- Prefer focused benchmarks/profiling when allowed and useful.
- Watch for N+1 queries, repeated parsing, unbounded buffers/logs, unnecessary recomputation and blocking work on latency-sensitive paths.
- State whether an optimization is measured, inferred, or merely a follow-up hypothesis.
