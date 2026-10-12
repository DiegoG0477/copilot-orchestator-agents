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
