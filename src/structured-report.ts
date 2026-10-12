/** Parse one tagged structured report, including pretty-printed model output. */
export function parseTaggedReport(content:string,tag:string):unknown {
 const lines=content.split(/\r?\n/),indexes=lines.flatMap((line,index)=>line.trimStart().startsWith(tag)?[index]:[]);
 if(indexes.length!==1)throw Error('STRUCTURED_REPORT_MARKER_INVALID');
 const at=indexes[0];
 let json=[lines[at].trimStart().slice(tag.length),...lines.slice(at+1)].join('\n').trim();
 if(json.startsWith('```json\n')||json.startsWith('```\n'))json=json.replace(/^```(?:json)?\r?\n/,'').replace(/\r?\n```$/,'').trim();
 return JSON.parse(json);
}
