// Supervisors under active performance evaluation. Copilot's SDK still runs workers.
export const benchmarkClients=['agy','codex'];
export const codexBenchmarkSupervisor={model:'gpt-6-luna',reasoningEffort:'high'};
export function benchmarkClientInvocation(client,repo,prompt,timeout){
 if(client==='codex')return {cli:'codex-orchestrator',argv:['exec','--json','--model',codexBenchmarkSupervisor.model,'--config','model_reasoning_effort="high"','--cd',repo,prompt],supervisor:codexBenchmarkSupervisor};
 if(client==='agy')return {cli:'agy-orchestrator',argv:['--print',prompt,'--output-format','stream-json','--print-timeout',timeout+'s'],supervisor:{model:'client-configured',reasoningEffort:'client-configured'}};
 throw Error('BENCHMARK_CLIENT_DEPRECATED: Copilot CLI supervisor performance benchmarks are retired; use agy or codex. Copilot SDK workers remain supported.');
}
