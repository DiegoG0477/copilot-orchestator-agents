import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Kernel-owned lock: EOF on parent death releases it; never steal by timestamp.
// Python is already required by the Linux worker namespace launcher.
const LOCK = `import fcntl, os, sys
fd = os.open(sys.argv[1], os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
try: fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError: sys.exit(73)
print('locked', flush=True)
sys.stdin.buffer.read()
`;
export async function withStateLock<T>(workspace: string, key: string, action: () => Promise<T>, waitMs = 5000): Promise<T> {
  const dir = path.join(workspace, '.orchestrator', 'locks');
  await mkdir(dir, {recursive:true});
  const file = path.join(dir, createHash('sha256').update(key).digest('hex') + '.lock');
  const until = Date.now() + waitMs;
  for (;;) {
    const child = spawn('/usr/bin/python3', ['-I','-S','-c',LOCK,file], {stdio:['pipe','pipe','pipe']});
    let failure = '';
    child.stderr.on('data', data => {failure += data.toString().slice(0,1000);});
    child.stdin.on('error', () => {});
    const closed = new Promise<number | null>(resolve => child.once('close', resolve));
    const acquired = await new Promise<boolean>((resolve,reject) => {
      child.once('error', reject);
      child.stdout.once('data', data => resolve(data.toString().trim() === 'locked'));
      child.once('close', code => code === 73 ? resolve(false) : code !== 0 ? reject(new Error('STATE_LOCK_UNAVAILABLE: '+failure)) : resolve(false));
    });
    if (acquired) {
      try { return await action(); }
      finally { child.stdin.end(); await closed; }
    }
    if (Date.now() >= until) throw new Error('TASK_OPERATION_IN_PROGRESS: another process owns '+key);
    await new Promise(resolve => setTimeout(resolve,25));
  }
}
