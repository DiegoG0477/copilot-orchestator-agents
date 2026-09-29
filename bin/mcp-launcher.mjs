#!/usr/bin/env node
// Deliberately no child_process wrapper. Antigravity reloads a stdio MCP by
// terminating the configured process and currently requires its stdio channel
// to close very quickly. Import the compiled server into this same Node process
// so there is no grandchild that can keep stdin/stdout open after SIGKILL.
await import(new URL("../dist/index.js", import.meta.url));
