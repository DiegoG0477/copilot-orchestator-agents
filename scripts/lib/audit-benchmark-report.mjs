// Separate machine-format compliance from semantic evaluation. Preserve raw output in the caller.
export function auditBenchmarkReport(raw){
 const marker='AUDIT_BENCH_JSON:';const at=raw.indexOf(marker);
 if(at>=0&&raw.indexOf(marker,at+marker.length)>=0)throw Error('AUDIT_BENCH_MARKER_INVALID');
 const prefix=at>=0?raw.slice(0,at).trim():'';
 const body=(at>=0?raw.slice(at+marker.length):raw).trim().replace(/^```(?:json)?\s*\n/,'');
 if(!body.startsWith('{'))throw Error('AUDIT_BENCH_OBJECT_REQUIRED');
 let depth=0,string=false,escaped=false;
 for(let i=0;i<body.length;i++){const c=body[i];if(string){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')string=false;}else if(c==='"')string=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0){return {report:JSON.parse(body.slice(0,i+1)),formatConformant:at>=0&&!prefix&&!body.slice(i+1).trim(),trailingNote:body.slice(i+1).trim()};}}
 throw Error('AUDIT_BENCH_INCOMPLETE_JSON');
}

// A negative bound for a fixed-size cohort, never a positive certification.
// It assumes every unrun case succeeds instantly and conforms to the contract.
export function fixedCohortRejection(rows,planned,policy,incumbentP95Ms){
 if(!Number.isInteger(planned)||planned<1||rows.length>planned||!Number.isFinite(incumbentP95Ms)||incumbentP95Ms<0)throw Error('INVALID_COHORT_BOUND');
 const reasons=[];
 if(rows.filter(r=>r.accepted).length+planned-rows.length<policy.minAcceptances)reasons.push('FIXED_COHORT_CANNOT_REACH_MIN_ACCEPTANCES');
 if(rows.filter(r=>r.formatConformant===false||r.error).length/planned>policy.contractFailureMax)reasons.push('FIXED_COHORT_CONTRACT_RATE');
 if(rows.filter(r=>r.elapsedMs>incumbentP95Ms*policy.p95RatioMax).length>planned-Math.ceil(planned*.95))reasons.push('FIXED_COHORT_P95_LIMIT');
 return reasons;
}
