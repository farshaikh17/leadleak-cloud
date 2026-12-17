#!/usr/bin/env node
/**
 * Local stdio MCP server for Antigravity, Claude Desktop, and local AI agents.
 * Reads newline-delimited JSON-RPC 2.0 messages from stdin and writes to stdout.
 */
import readline from 'node:readline';
import { handleMcpRequest } from '../src/mcp-handler.mjs';

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity
});

rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error' }
    }) + '\n');
    return;
  }

  const response = handleMcpRequest(msg);
  if (response !== null) {
    process.stdout.write(JSON.stringify(response) + '\n');
  }
});
