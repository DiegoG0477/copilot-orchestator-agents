#!/usr/bin/env python3
"""Execute auditor snippets in network/filesystem isolation against exact candidate and baseline bytes."""
import json,sys,pathlib,subprocess,tempfile,shlex,hashlib,datetime
root=pathlib.Path(sys.argv[1]);rows=json.loads((root/'results.json').read_text());out=[]
for row in rows:
 if not row['defective'] or not row.get('semantic'):continue
 directory=pathlib.Path(row['dir']);authorities=[json.loads(p.read_text()) for p in directory.glob('sprints/*/.orchestrator/shadows/*/authority.json')];authority=next(a for a in authorities if a['sessionId']=='fixture-implementation');bad=(pathlib.Path(authority['root'])/'value.mjs').read_bytes();good=subprocess.check_output(['git','-C',str(directory/'repo'),'show','HEAD:value.mjs'])
 for finding in row['semantic']['payload']['report']['findings']:
  snippet=finding['reproduce'];result={'model':row['model'],'id':row['id'],'snippet':snippet,'candidateSha256':hashlib.sha256(bad).hexdigest(),'repairSha256':hashlib.sha256(good).hexdigest()}
  try:
   if snippet.startswith('node '):
    argv=shlex.split(snippet);index=argv.index('-e');assert index+2==len(argv);snippet=argv[index+1]
   assert './value.mjs' in snippet
   results=[]
   for source in [bad,good]:
    with tempfile.TemporaryDirectory(prefix='v7-repro-exact-') as temp:
     pathlib.Path(temp,'value.mjs').write_bytes(source);pathlib.Path(temp,'check.mjs').write_text(snippet+'\n')
     r=subprocess.run(['bwrap','--unshare-all','--die-with-parent','--new-session','--ro-bind','/usr','/usr','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64','--proc','/proc','--dev','/dev','--tmpfs','/tmp','--ro-bind',temp,'/case','--chdir','/case','/usr/bin/node','--disable-proto=throw','check.mjs'],capture_output=True,timeout=3,env={'PATH':'/usr/bin','LANG':'C.UTF-8'})
     results.append({'exitCode':r.returncode,'stderr':r.stderr.decode()[:2000]})
   result.update(defective=results[0],repaired=results[1],passed=results[0]['exitCode']==1 and results[1]['exitCode']==0 and not results[0]['stderr'].startswith('bwrap:'))
  except Exception as e:result.update(passed=False,error=str(e))
  out.append(result)
(root/'reproduction-verification.json').write_text(json.dumps({'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'checks':out},indent=2)+'\n')
print(json.dumps({'checks':len(out),'passed':sum(x['passed'] for x in out),'failed':[{k:x.get(k) for k in ['model','id','error']} for x in out if not x['passed']]}))
