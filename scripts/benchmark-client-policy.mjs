// Supervisors under active performance evaluation. Copilot's SDK still runs workers.
export const benchmarkClients=['agy','codex'];
export const codexBenchmarkSupervisor={model:'gpt-6-luna',reasoningEffort:'high'};
export function assertBenchmarkCheapVariant(config,variant){
 if(!variant)return;
 if(!['bounded','coupled'].includes(variant)||!config.cheapVariants?.[variant]?.model)throw Error('BENCHMARK_MODEL_MAPPING_REQUIRED: explicit '+variant+' mapping missing; no supervisor or worker may start');
}
export const benchmarkAgentInstructions='This is an isolated benchmark. External supervisor ONLY: use copilot-workers work_*; never native shell/read/edit or other MCP servers. Delegated SDK workers use their granted role-local tools (repo_read, source_edit, worker_exec or validator_exec); work_* are supervisor tools, not worker tools. Workers may run the exact explicitly requested local tests/checks through granted execution tools. The supervisor restriction does not prohibit those worker checks. All roles: obey exact source scope, no production, secrets, deployment, network, installation or builds unless explicitly authorized by this benchmark; stop on structured stop/noAutomaticRetry and report limitations honestly.\n';
export function benchmarkClientInvocation(client,repo,prompt,timeout){
 if(client==='codex')return {cli:'codex-orchestrator',argv:['exec','--json','--model',codexBenchmarkSupervisor.model,'--config','model_reasoning_effort="high"','--cd',repo,prompt],supervisor:codexBenchmarkSupervisor};
 if(client==='agy')return {cli:'agy-orchestrator',argv:['--print',prompt,'--output-format','stream-json','--print-timeout',timeout+'s'],supervisor:{model:'client-configured',reasoningEffort:'client-configured'}};
 throw Error('BENCHMARK_CLIENT_DEPRECATED: Copilot CLI supervisor performance benchmarks are retired; use agy or codex. Copilot SDK workers remain supported.');
}
