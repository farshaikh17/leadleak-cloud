import { parseCSV, autoMap, auditCSV, auditDualCSV } from '../public/engine.mjs';

export const SERVER_INFO = {
  name: 'leadleak-mcp',
  version: '0.2.0',
  description: 'Read-only, deterministic GoHighLevel CRM hygiene and pipeline signal auditing MCP server.'
};

export const AUDIT_RULES = [
  {
    rule: 'unassigned-lead',
    name: 'Unassigned lead',
    severity: 'high',
    sourceFields: ['Assigned To'],
    description: 'Open record or opportunity has no assigned owner.'
  },
  {
    rule: 'no-activity-recorded',
    name: 'No activity recorded',
    severity: 'high',
    sourceFields: ['Created At', 'Last Activity'],
    description: 'Created 3+ days ago with blank activity field (only evaluated when an activity column is present).'
  },
  {
    rule: 'stale-followup',
    name: 'Stale follow-up',
    severity: 'medium',
    sourceFields: ['Last Activity'],
    description: 'Latest recorded activity is 14+ days old.'
  },
  {
    rule: 'missing-contact-method',
    name: 'Missing contact method',
    severity: 'high',
    sourceFields: ['Email', 'Phone'],
    description: 'Both email and phone columns are blank on an open record.'
  },
  {
    rule: 'long-open-opportunity',
    name: 'Long-open opportunity',
    severity: 'medium',
    sourceFields: ['Created At', 'Pipeline Stage'],
    description: 'Open opportunity in an active stage created 21+ days ago.'
  },
  {
    rule: 'missing-contact-identifier',
    name: 'Missing contact identifier',
    severity: 'high',
    sourceFields: ['Contact ID'],
    description: 'Opportunity in a dual export is missing a Contact ID foreign key.'
  },
  {
    rule: 'unlinked-opportunity',
    name: 'Unlinked opportunity (orphan)',
    severity: 'medium',
    sourceFields: ['Contact ID'],
    description: 'Opportunity references a Contact ID not found in the imported Contacts CSV.'
  },
  {
    rule: 'multiple-open-deals',
    name: 'Multiple open opportunities',
    severity: 'medium',
    sourceFields: ['Contact ID', 'Monetary Value'],
    description: 'Contact has multiple open opportunities; reconcile identifiers to avoid double counting.'
  },
  {
    rule: 'duplicate-email',
    name: 'Duplicate email',
    severity: 'medium',
    sourceFields: ['Email'],
    description: 'Normalized email matches another imported record.'
  },
  {
    rule: 'duplicate-phone',
    name: 'Duplicate phone',
    severity: 'medium',
    sourceFields: ['Phone'],
    description: 'Normalized phone number (7+ digits) matches another imported record.'
  }
];

export const MCP_TOOLS = [
  {
    name: 'leadleak_list_rules',
    description: 'List all deterministic CRM hygiene audit rules, their severities, and required source fields.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'leadleak_detect_mapping',
    description: 'Detect GoHighLevel CSV column mappings from a CSV string or header list, and report unmapped fields.',
    inputSchema: {
      type: 'object',
      properties: {
        csv: { type: 'string', description: 'Raw CSV text (at least header + 1 row) to parse and inspect.' },
        headers: { type: 'array', items: { type: 'string' }, description: 'Alternative: list of header names.' },
        type: { type: 'string', enum: ['combined', 'contact', 'opportunity'], default: 'combined' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'leadleak_audit_csv',
    description: 'Run a read-only deterministic LeadLeak audit on a single combined HighLevel CSV export. Returns summary metrics (never claiming verified lost revenue) and prioritized findings with rule provenance.',
    inputSchema: {
      type: 'object',
      properties: {
        csv: { type: 'string', description: 'Full CSV content to audit (max 25,000 rows).' },
        mapping: { type: 'object', description: 'Optional explicit column mapping override.' },
        limit: { type: 'number', description: 'Max findings to return in payload (default 100).' }
      },
      required: ['csv'],
      additionalProperties: false
    }
  },
  {
    name: 'leadleak_audit_dual_csv',
    description: 'Correlate separate HighLevel Contacts and Opportunities CSV exports on stable Contact IDs, flagging orphan deals, missing IDs, multi-deal contacts, and follow-up gaps.',
    inputSchema: {
      type: 'object',
      properties: {
        contacts_csv: { type: 'string', description: 'Contacts smart list CSV content.' },
        opportunities_csv: { type: 'string', description: 'Opportunities smart list CSV content.' },
        contacts_mapping: { type: 'object', description: 'Optional explicit Contacts column mapping.' },
        opportunities_mapping: { type: 'object', description: 'Optional explicit Opportunities column mapping.' },
        limit: { type: 'number', description: 'Max findings to return in payload (default 100).' }
      },
      required: ['contacts_csv', 'opportunities_csv'],
      additionalProperties: false
    }
  }
];

function toolResult(data) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    structuredContent: data
  };
}

function executeTool(name, args = {}) {
  if (name === 'leadleak_list_rules') {
    return toolResult({
      disclaimer: 'Signals are screening heuristics, not proof of workflow failure or verified lost revenue.',
      rules: AUDIT_RULES
    });
  }

  if (name === 'leadleak_detect_mapping') {
    let headers = args.headers;
    if (!headers && args.csv) {
      const parsed = parseCSV(args.csv);
      headers = parsed.headers;
    }
    if (!Array.isArray(headers) || headers.length === 0) {
      throw new Error('Provide either "csv" text or a non-empty "headers" array.');
    }
    const type = args.type || 'combined';
    const mapping = autoMap(headers, type);
    const warnings = [];
    if (!mapping.activity) {
      warnings.push('No Last Activity column detected; recency checks will be skipped without assuming inactivity.');
    }
    if (!mapping.value && type !== 'contact') {
      warnings.push('No Monetary Value column detected; associated pipeline value will be marked Not available.');
    }
    if ((type === 'contact' && !mapping.id) || (type === 'opportunity' && !mapping.contactId)) {
      warnings.push('Join key (Contact ID) was not detected; dual-file correlation requires Contact ID.');
    }
    return toolResult({ type, headers, mapping, warnings });
  }

  if (name === 'leadleak_audit_csv') {
    if (!args.csv || typeof args.csv !== 'string') {
      throw new Error('Missing required "csv" string.');
    }
    const parsed = parseCSV(args.csv);
    if (parsed.rows.length > 25000) {
      throw new Error('Maximum 25,000 rows per audit.');
    }
    const report = auditCSV(parsed, { mapping: args.mapping });
    const limit = Number.isFinite(args.limit) ? Math.max(1, Math.min(500, args.limit)) : 100;
    return toolResult({
      mode: report.mode,
      disclaimer: 'Reported value is associated flagged open-pipeline value, never verified lost revenue.',
      mapping: report.mapping,
      summary: report.summary,
      types: report.types,
      totalFindings: report.findings.length,
      findings: report.findings.slice(0, limit)
    });
  }

  if (name === 'leadleak_audit_dual_csv') {
    if (!args.contacts_csv || !args.opportunities_csv) {
      throw new Error('Both "contacts_csv" and "opportunities_csv" are required.');
    }
    const cParsed = parseCSV(args.contacts_csv);
    const oParsed = parseCSV(args.opportunities_csv);
    if (cParsed.rows.length + oParsed.rows.length > 25000) {
      throw new Error('Maximum 25,000 combined rows per audit.');
    }
    const report = auditDualCSV(cParsed, oParsed, {
      contactsMapping: args.contacts_mapping,
      oppsMapping: args.opportunities_mapping
    });
    const limit = Number.isFinite(args.limit) ? Math.max(1, Math.min(500, args.limit)) : 100;
    return toolResult({
      mode: report.mode,
      disclaimer: 'Reported value is associated flagged open-pipeline value, never verified lost revenue.',
      contactsMapping: report.contactsMapping,
      oppsMapping: report.oppsMapping,
      summary: report.summary,
      types: report.types,
      totalFindings: report.findings.length,
      findings: report.findings.slice(0, limit)
    });
  }

  throw new Error(`Unknown tool: ${name}`);
}

/**
 * Handle a single JSON-RPC 2.0 MCP request object.
 * Returns null for JSON-RPC notifications (requests without id).
 */
export function handleMcpRequest(msg) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || !msg.method) {
    return {
      jsonrpc: '2.0',
      id: msg?.id ?? null,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 Request' }
    };
  }

  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: SERVER_INFO.name, version: SERVER_INFO.version }
        }
      };
    }

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return isNotification ? null : { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS }
      };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      if (!toolName) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Missing tool name in params.name' }
        };
      }
      const res = executeTool(toolName, params?.arguments || {});
      return { jsonrpc: '2.0', id, result: res };
    }

    if (isNotification) return null;

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    };
  } catch (err) {
    if (method === 'tools/call') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err.message || 'Tool execution error' }]
        }
      };
    }
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32000, message: err.message || 'Server error' }
    };
  }
}
