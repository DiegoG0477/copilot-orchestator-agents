import {secretPath} from './shadow.js';
import {createRequire} from 'node:module';
import {constants} from 'node:fs';
import {open,readdir,lstat,realpath,mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import java from '@ast-grep/lang-java';
import {parse,Lang,registerDynamicLanguage} from '@ast-grep/napi';
import {defineTool} from '@github/copilot-sdk';
import * as z from 'zod/v4';
import {safeRepoPath,resolveCapabilities,type CapabilitySource} from './capabilities.js';
import {trustedProgram} from './commandpolicy.js';
import {makeCodegraphTool} from './codegraph.js';
import {saveArtifact} from './artifacts.js';
import {saveRun} from './state.js';
import type {ReadRootSpec} from './readroots.js';
const run=promisify(execFile);
const packageRequire=createRequire(import.meta.url);
function searchProgram(repo:string){try{return trustedProgram('rg',repo);}catch{return packageRequire.resolve(`@vscode/ripgrep-${process.platform}-${process.arch}/bin/${process.platform==='win32'?'rg.exe':'rg'}`);}}
export const codeSearchSchema=z.object({query:z.string().min(1).max(2000),fixedStrings:z.boolean().default(false).describe('Text mode: treat the query literally, including parentheses and brackets. Default false preserves regular expressions.'),mode:z.string().default('auto'),root:z.string().default('repo').describe('repo or an explicitly attached read-root ID, never a service directory. Search a nested service with root=repo and paths=[service/path].'),paths:z.array(z.string()).max(32).default(['.']),language:z.string().optional(),maxResults:z.number().int().min(1).default(25).describe('Requested results; runtime caps this to 100 and returns bounded inline results plus artifact handles'),contextLines:z.number().int().min(0).default(0).describe('Requested context lines; runtime caps this to 8')});
export function searchEngine(query:string,mode:string='auto'){if(!['auto','text','ast','graph'].includes(mode))mode='auto';if(mode!=='auto')return mode;if(/who calls|callers|affected|dependency flow|blast radius|qui[eé]n llama/i.test(query))return 'graph';if(/\$[A-Z]|catch\s*\(|empty catch|catch vac[ií]os|syntax shape/i.test(query))return 'ast';return 'text';}
export async function boundedFile(root:string,file:string){if(secretPath(file))throw new Error('READ_SCOPE_DENIED: credentials require broker');const target=safeRepoPath(root,file),fd=await open(target,constants.O_RDONLY|constants.O_NOFOLLOW);try{const st=await fd.stat();if(!st.isFile()||st.nlink!==1||st.size>2*1024*1024)throw new Error('SEARCH_SCOPE_DENIED: bounded unaliased file required');const buf=Buffer.alloc(2*1024*1024+1);let length=0;while(length<buf.length){const r=await fd.read(buf,length,buf.length-length,length);if(!r.bytesRead)break;length+=r.bytesRead;}if(length>2*1024*1024)throw new Error('SEARCH_SCOPE_DENIED: file grew');return buf.subarray(0,length);}finally{await fd.close();}}
async function scopedFiles(root:string,paths:string[]){const files:string[]=[];const missingPaths:string[]=[];let truncated=false;
  async function walk(rel:string){if(files.length>=2000){truncated=true;return;}const target=path.resolve(root,rel);if((target!==root&&!target.startsWith(root+path.sep))||/(?:^|\/)(?:\.git|\.orchestrator|\.codegraph|\.codegraph-cache)(?:\/|$)/.test(rel))throw new Error('SEARCH_SCOPE_DENIED: protected/escaping path');const st=await lstat(target);if(st.isSymbolicLink()||await realpath(target)!==target)throw new Error('SEARCH_SCOPE_DENIED: symlink path');if(st.isFile()){if(st.nlink===1&&st.size<=2*1024*1024)files.push(rel);return;}if(!st.isDirectory())return;
    for(const e of await readdir(target,{withFileTypes:true})){if(e.isSymbolicLink()||['.git','.orchestrator','node_modules','dist','target','.codegraph'].includes(e.name)||e.name.startsWith('.'))continue;await walk(path.posix.join(rel,e.name));if(files.length>=2000){truncated=true;break;}}
  }for(const rel of paths){if(path.isAbsolute(rel)||rel.split('/').includes('..'))throw new Error('SEARCH_SCOPE_DENIED: relative paths required');try{await walk(rel);}catch(error:any){if(error.code!=='ENOENT')throw error;missingPaths.push(rel);}}return {files:[...new Set(files)],truncated,missingPaths};
}
registerDynamicLanguage({java});
const languages:Record<string,Lang|string>={ts:Lang.TypeScript,typescript:Lang.TypeScript,tsx:Lang.Tsx,js:Lang.JavaScript,javascript:Lang.JavaScript,jsx:Lang.JavaScript,html:Lang.Html,css:Lang.Css,java:'java'};
export async function codeSearch(repo:string,workspace:string|undefined,input:z.infer<typeof codeSearchSchema>,source?:CapabilitySource,roots:ReadRootSpec[]=[]){
  const requestedMaxResults=input.maxResults;
  input={...input,maxResults:Math.min(input.maxResults,100),contextLines:Math.min(input.contextLines,8)};
  const started=Date.now(),caps=await resolveCapabilities(source),engine=input.fixedStrings&&input.mode==='auto'?'text':searchEngine(input.query,input.mode),root=input.root==='repo'?repo:roots.find(r=>r.id===input.root&&r.kind==='directory')?.path;if(!root)throw new Error('SEARCH_SCOPE_DENIED: unknown root. Use root="repo" and paths=["service/path"] for nested services. Attached directory root IDs: '+roots.filter(r=>r.kind==='directory').map(r=>r.id).slice(0,16).join(', ').slice(0,500));
  if(engine==='graph'){if(input.root!=='repo'||input.paths.some(p=>p!=='.'))throw new Error('SEARCH_SCOPE_DENIED: graph accepts only primary repo scope');const result=await(makeCodegraphTool(repo,workspace,source) as any).handler({query:input.query,detail:'concise'},{});const text=JSON.stringify(result);const artifact=text.length>3500?await saveArtifact(workspace,'SEARCH_RESULT',{engine,result,query:input.query},{taskId:caps.taskId,requirementVersion:caps.requirementVersion}):null;await saveRun(workspace,{kind:'search',engine,taskId:caps.taskId,searchCharactersReturned:Math.min(text.length,3500),searchArtifactizedBytes:artifact?text.length:0,timeToFirstRelevantSymbol:Date.now()-started});return artifact?{engine,modeUsed:engine,summary:text.slice(0,3000),artifactId:artifact.artifactId,truncated:true}:{engine,modeUsed:engine,...result};}
  const {files,truncated:filesTruncated,missingPaths}=await scopedFiles(root,input.paths),matches:any[]=[];let bounded=filesTruncated||missingPaths.length>0,totalBytes=0,outputTruncated=false;
  if(engine==='text'&&files.length){
    const staging=await mkdtemp(path.join(os.tmpdir(),'orch-search-'));const staged:string[]=[];
    try{for(const f of files){const b=await boundedFile(root,f);totalBytes+=b.length;if(totalBytes>32*1024*1024){bounded=true;break;}await mkdir(path.dirname(path.join(staging,f)),{recursive:true});await writeFile(path.join(staging,f),b);staged.push(f);}if(staged.length){let stdout:string;try{({stdout}=await run(searchProgram(repo),['--no-config','--json','--color','never',...(input.fixedStrings?['--fixed-strings']:[]),'-e',input.query,'--',...staged],{cwd:staging,encoding:'utf8',timeout:10000,maxBuffer:4*1024*1024,env:{PATH:'/usr/bin:/bin',HOME:'/nonexistent',LANG:'C.UTF-8'}}));}catch(error:any){if(error.code!=='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')throw error;stdout=String(error.stdout??'');outputTruncated=true;bounded=true;}
      for(const line of stdout.split('\n')){if(!line)continue;let e;try{e=JSON.parse(line);}catch(error){if(outputTruncated)break;throw error;}if(e.type==='match'){matches.push({path:e.data.path.text,line:e.data.line_number,excerpt:String(e.data.lines.text).slice(0,1200)});if(matches.length>=5000){bounded=true;break;}}}
    }}catch(error:any){if(error.code===2&&/regex parse error/.test(String(error.stderr??'')))throw new Error('TOOL_ARGUMENT_INVALID: invalid text-search regular expression. Supply fixedStrings=true for literal source text, or escape regex metacharacters. '+String(error.stderr).slice(0,700));if(error.code!==1)throw error;}finally{await rm(staging,{recursive:true,force:true});}
  }else if(engine==='ast'){
    if(input.language&&!languages[input.language.toLowerCase()])return {engine,modeUsed:engine,status:'CAPABILITY_UNAVAILABLE',reason:'No pinned AST adapter for '+input.language,matches:[],returned:0};
    const emptyCatch=/empty catch|catch vac[ií]os/i.test(input.query);const pattern=input.query;
    for(const file of files){const lang=languages[path.extname(file).slice(1).toLowerCase()];if(!lang||(input.language&&lang!==languages[input.language.toLowerCase()])||(emptyCatch&&[Lang.Html,Lang.Css].includes(lang as Lang)))continue;const b=await boundedFile(root,file);totalBytes+=b.length;if(totalBytes>32*1024*1024||Date.now()-started>10000){bounded=true;break;}
      const tree=parse(lang,b.toString('utf8')).root();const found=emptyCatch?tree.findAll({rule:{kind:'catch_clause'}}).filter(n=>n.children().some(c=>['block','statement_block'].includes(String(c.kind()))&&c.text().replace(/\s/g,'')==='{}')):tree.findAll(pattern);
      for(const n of found){const range=n.range();matches.push({path:file,line:range.start.line+1,symbol:n.kind(),excerpt:n.text().slice(0,1200)});if(matches.length>=5000){bounded=true;break;}}if(matches.length>=5000)break;
    }
  }
  if(input.contextLines>0)for(const match of matches.slice(0,Math.min(input.maxResults,25))){const lines=(await boundedFile(root,match.path)).toString('utf8').split(/\r?\n/);const first=Math.max(0,match.line-1-input.contextLines);match.context={startLine:first+1,content:lines.slice(first,match.line+input.contextLines).join('\n').slice(0,1600)};}
  let shown=matches.slice(0,Math.min(input.maxResults,25));while(JSON.stringify(shown).length>3500)shown.pop();const truncated=bounded||shown.length<matches.length;
  const artifact=truncated?await saveArtifact(workspace,'SEARCH_RESULT',{engine,matches,query:input.query,bounded},{taskId:caps.taskId,requirementVersion:caps.requirementVersion}):null;
  await saveRun(workspace,{runId:'search-'+randomUUID(),kind:'search',taskId:caps.taskId,engine,searchResultCount:matches.length,searchCharactersReturned:JSON.stringify(shown).length,searchArtifactizedBytes:artifact?JSON.stringify(matches).length:0,timeToFirstRelevantSymbol:matches.length?Date.now()-started:null,createdAt:new Date().toISOString()});
  return {engine,modeUsed:engine,...(engine==='text'?{queryInterpretation:input.fixedStrings?'literal':'regex'}:{}),maxResults:input.maxResults,...(requestedMaxResults>100?{clampedTo:100}:{}),matches:shown,totalMatches:matches.length,returned:shown.length,truncated,artifactId:artifact?.artifactId??null,scopeBounded:bounded,...(outputTruncated?{outputTruncated:true,matchCountIsLowerBound:true,guidance:'Search reached its existing output limit. These are partial results, not a complete count or proof of absence. Narrow paths to the relevant service/file and read located bodies; do not repeat the same broad query.'}:{}),contextLines:input.contextLines,...(missingPaths.length?{missingPaths,guidance:'These requested paths do not exist. Results cover only existing paths; list their parent with repo_read(operation="list") instead of guessing directories.'}:{})};
}
export function makeCodeSearchTool(repo:string,workspace?:string,source?:CapabilitySource,roots:ReadRootSpec[]=[]){return defineTool('code_search',{description:'Read-only scoped text/AST/graph search with deterministic routing. No shell, no index creation. Large results return artifact handles.',parameters:codeSearchSchema,handler:input=>codeSearch(repo,workspace,input,source,roots)});}
