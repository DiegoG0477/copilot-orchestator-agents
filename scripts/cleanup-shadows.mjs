#!/usr/bin/env node
import {previewShadowCleanup,quarantineShadows,restoreShadow,purgeShadow} from '../dist/shadow-cleanup.js';
import {EXCLUSIVE_ATTESTATION} from '../dist/worker-maintenance.js';
const options={};
try{
 for(let i=2;i<process.argv.length;i++){
  const key=process.argv[i];
  if(['--apply','--dry-run','--exclusive-local-workspace'].includes(key)){options[key]=true;continue;}
  if(!['--workspace','--older-than-days','--expected-digest','--cutoff','--restore','--purge','--recovery-days'].includes(key)||!process.argv[i+1]||process.argv[i+1].startsWith('--'))throw Error('Unknown/incomplete option: '+key);
  options[key]=process.argv[++i];
 }
 if(!options['--workspace'])throw Error('Usage: cleanup-shadows --workspace PATH [--older-than-days 7] (preview); --apply --expected-digest SHA256 --cutoff ISO --exclusive-local-workspace; --restore ID or --purge ID --recovery-days 7 (both require exclusive control)');
 if(['--apply','--restore','--purge','--dry-run'].filter(k=>options[k]).length>1)throw Error('Choose exactly one mode');
 const input={workspace:options['--workspace'],attestation:options['--exclusive-local-workspace']?EXCLUSIVE_ATTESTATION:''};
 const retention={olderThanDays:Number(options['--older-than-days']??7),...(options['--cutoff']?{cutoff:options['--cutoff']}: {})};
 const result=options['--restore']?await restoreShadow({...input,id:options['--restore']}):options['--purge']?await purgeShadow({...input,id:options['--purge'],recoveryDays:Number(options['--recovery-days']??7)}):options['--apply']?await quarantineShadows({...input,...retention,cutoff:options['--cutoff']??'',planDigest:options['--expected-digest']??''}):await previewShadowCleanup(input.workspace,retention);
 console.log(JSON.stringify(result,null,2));
}catch(error){console.error(String(error.message??error));process.exitCode=1;}
