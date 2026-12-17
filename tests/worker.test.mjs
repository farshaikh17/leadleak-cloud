import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';

async function callWorker(path, method = 'GET', body = null) {
  const init = { method, headers: {} };
  if (body !== null) {
    init.body = JSON.stringify(body);
    init.headers['Content-Type'] = 'application/json';
  }
  const req = new Request(`https://leadleak.example.test${path}`, init);
  return worker.fetch(req, {});
}

// 1. Health endpoint
const healthRes = await callWorker('/api/health');
assert.equal(healthRes.status, 200);
const health = await healthRes.json();
assert.equal(health.ok, true);
assert.equal(health.persistence, 'none');
assert.ok(health.tools.includes('leadleak_audit_csv'));
assert.ok(health.tools.includes('leadleak_audit_dual_csv'));

// 2. MCP GET info
const infoRes = await callWorker('/mcp', 'GET');
assert.equal(infoRes.status, 200);
const info = await infoRes.json();
assert.equal(info.server.name, 'leadleak-mcp');

// 3. MCP initialize
const initRes = await callWorker('/mcp', 'POST', {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2024-11-05', clientInfo: { name: 'test', version: '1.0' } }
});
assert.equal(initRes.status, 200);
const initJson = await initRes.json();
assert.equal(initJson.id, 1);
assert.equal(initJson.result.serverInfo.name, 'leadleak-mcp');

// 4. MCP tools/list
const listRes = await callWorker('/mcp', 'POST', {
  jsonrpc: '2.0',
  id: 2,
  method: 'tools/list'
});
const listJson = await listRes.json();
assert.equal(listJson.result.tools.length, 4);

// 5. MCP tools/call -> leadleak_list_rules
const rulesRes = await callWorker('/mcp', 'POST', {
  jsonrpc: '2.0',
  id: 3,
  method: 'tools/call',
  params: { name: 'leadleak_list_rules', arguments: {} }
});
const rulesJson = await rulesRes.json();
assert.ok(rulesJson.result.structuredContent.rules.length >= 8);

// 6. MCP tools/call -> leadleak_audit_csv
const sampleCsv = 'Contact ID,Contact Name,Email,Phone,Assigned To,Opportunity Status,Pipeline Stage,Monetary Value,Created At,Last Activity\n' +
  '1,Jordan Lee,jordan@example.test,5551002001,,Open,Qualified,5400,2026-10-01,\n';
const auditRes = await callWorker('/mcp', 'POST', {
  jsonrpc: '2.0',
  id: 4,
  method: 'tools/call',
  params: { name: 'leadleak_audit_csv', arguments: { csv: sampleCsv } }
});
const auditJson = await auditRes.json();
assert.equal(auditJson.result.structuredContent.summary.records, 1);
assert.equal(auditJson.result.structuredContent.summary.unassigned, 1);
assert.ok(auditJson.result.structuredContent.disclaimer.includes('never verified lost revenue'));

// 7. MCP tools/call -> leadleak_audit_dual_csv
const cCsv = 'Contact ID,Contact Name,Email,Phone\nC1,Alice,alice@test.com,5550001111';
const oCsv = 'Opportunity ID,Contact ID,Opportunity Name,Stage,Status,Value\nO1,,Orphan Deal,Proposal,Open,3000';
const dualRes = await callWorker('/mcp', 'POST', {
  jsonrpc: '2.0',
  id: 5,
  method: 'tools/call',
  params: { name: 'leadleak_audit_dual_csv', arguments: { contacts_csv: cCsv, opportunities_csv: oCsv } }
});
const dualJson = await dualRes.json();
assert.ok(dualJson.result.structuredContent.findings.some(f => f.type === 'Missing contact identifier'));

console.log('LeadLeak Worker & MCP tests: PASS');
