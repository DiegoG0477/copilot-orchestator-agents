// Minimal newline-delimited JSON-RPC client for a stdio MCP server. Used by live checks only.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function openMcp({ cwd, env = {}, log = () => {} }) {
  const child = spawn(process.execPath, [path.join(root, 'bin', 'mcp-launcher.mjs')], {
    cwd, env: { ...process.env, ORCHESTRATOR_API_SURFACE: 'supervisor', ...env }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (c) => log('stderr: ' + String(c).slice(0, 400)));
  let buffer = '', nextId = 0;
  const pending = new Map();
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line) continue;
      let message; try { message = JSON.parse(line); } catch { continue; }
      if (message.id !== undefined && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    }
  });
  const rpc = (method, params) => new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'live-driver', version: '1' } });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
  return {
    serverInfo: init.result?.serverInfo,
    async call(name, args) {
      const reply = await rpc('tools/call', { name, arguments: args });
      if (reply.error) return { error: reply.error };
      const text = reply.result?.content?.map((c) => c.text ?? '').join('') ?? '';
      try { return JSON.parse(text); } catch { return { raw: text, isError: Boolean(reply.result?.isError) }; }
    },
    close() { child.kill('SIGTERM'); },
  };
}
