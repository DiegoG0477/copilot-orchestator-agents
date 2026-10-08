import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {PACKAGE_VERSION} from './version.js';
// Capture once, from this module's installation root, never the caller's Git cwd.
const capturedAt=new Date().toISOString();
const moduleRoot=fileURLToPath(new URL('../',import.meta.url));
const allowed=new Set(['version','source_git_sha','source_dirty_entries','source_content_sha256','installed_inputs_sha256','installed_at']);
const buildInfo:Record<string,string>={};
try {
  for(const line of readFileSync(new URL('../BUILD_INFO',import.meta.url),'utf8').split(/\r?\n/)) {
    const separator=line.indexOf('=');const key=line.slice(0,separator);
    if(separator>0&&allowed.has(key))buildInfo[key]=line.slice(separator+1,separator+513);
  }
} catch {}
export function runtimeIdentity(){return {pid:process.pid,packageVersion:PACKAGE_VERSION,moduleRoot,capturedAt,buildInfo:{...buildInfo},sourceMetadataOnly:true,loadedBytesAttested:false,guidance:'Startup-captured installation metadata, not Git HEAD of the user repository and not an attestation of loaded bytes. Missing BUILD_INFO means provenance is unknown. Dirty source entries mean the commit alone does not describe the installed source.'};}
