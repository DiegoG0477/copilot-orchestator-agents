import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Resolve the CLI's initial -C before checking workspace MCP overrides. The
// original argv is still passed unchanged to Copilot; it owns all other parsing.
export function copilotLaunchCwd(args, cwd=process.cwd()) {
  let selected;
  const values=new Set(['-p','--prompt','-i','--interactive','--agent','--model','--reasoning-effort','--context','--auto-tier','-n','--name','--session-id','--log-dir','--log-level','--output-format','--stream','--attachment','--add-dir','--plugin-dir','--additional-mcp-config','--mcp-github-auth','--disable-mcp-server','--enable-mcp-server','--max-ai-credits','--usage-output-file','--mode']);
  for(let i=0;i<args.length;i++){
    const arg=args[i];if(arg==='--')break;
    if(values.has(arg)){i++;continue;}
    if(arg==='-C'){
      if(!args[i+1]||args[i+1].startsWith('-'))throw Error('COPILOT_CWD_REQUIRED: -C requires a directory');
      if(selected!==undefined)throw Error('COPILOT_CWD_DUPLICATE: supply -C only once');
      selected=args[++i];
    }else if(arg.startsWith('-C')&&arg.length>2){
      if(selected!==undefined)throw Error('COPILOT_CWD_DUPLICATE: supply -C only once');
      selected=arg.slice(2).replace(/^=/,'');if(!selected)throw Error('COPILOT_CWD_REQUIRED');
    }
  }
  return path.resolve(cwd,selected??'.');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{console.log(copilotLaunchCwd(process.argv.slice(2)));}catch(error){console.error(error.message);process.exitCode=1;}
}
