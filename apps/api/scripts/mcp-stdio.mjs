#!/usr/bin/env node
// M17-04: the WHIN-MKT MCP server over stdio, for assistants that start a local command (Claude
// Desktop, Claude Code and others). It only forwards each JSON-RPC line to the API's MCP endpoint
// with your assistant token and writes the answer back; it has no keys or data of its own.
//
//   WHINMKT_ASSISTANT_TOKEN=<your token>  (from Settings → Assistants; never put it in git)
//   WHINMKT_MCP_URL=http://localhost:4200/v1/mcp  (the default)
//   node apps/api/scripts/mcp-stdio.mjs
import { createInterface } from 'node:readline';

const url = process.env.WHINMKT_MCP_URL ?? 'http://localhost:4200/v1/mcp';
const token = process.env.WHINMKT_ASSISTANT_TOKEN ?? '';
if (!token) {
  process.stderr.write('Set WHINMKT_ASSISTANT_TOKEN to a token from WHIN-MKT Settings → Assistants.\n');
  process.exit(1);
}
const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

let queue = Promise.resolve();
createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  // One message at a time, in order.
  queue = queue.then(() => forward(line)).catch((error) => process.stderr.write(`${error.message}\n`));
});

async function forward(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  const id = message && typeof message === 'object' && 'id' in message ? message.id : undefined;
  let response;
  try {
    response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` }, body: line });
  } catch (error) {
    if (id !== undefined) write({ jsonrpc: '2.0', id, error: { code: -32000, message: `WHIN-MKT is not reachable at ${url}: ${error.message}` } });
    return;
  }
  if (response.status === 202) return;
  const text = await response.text();
  if (response.ok) {
    process.stdout.write(`${text.trim()}\n`);
    return;
  }
  if (id === undefined) return;
  let reason = `HTTP ${response.status}`;
  try {
    reason = JSON.parse(text).error?.message ?? reason;
  } catch {}
  write({ jsonrpc: '2.0', id, error: { code: -32001, message: reason } });
}
