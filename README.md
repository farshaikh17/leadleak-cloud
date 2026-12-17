# LeadLeak Cloud — Local-First CRM Signal Audit, Showcase & MCP Edge Server

A **standalone, commercial-ready GoHighLevel CRM hygiene audit product** with:
1. **Product Showcase ("Show-Off Screen")** — An executive-ready landing page with live sample metrics, before/after comparison, 8 deterministic rule cards, and a **60-Second Guided Pitch** mode for demos.
2. **Audit Workspace** — Local-first browser application with explicit CSV column mapping, separate **Contacts + Deals** relational correlation via `Contact ID`, progressive DOM rendering, and formula-safe CSV export.
3. **Cloudflare Worker + Streamable HTTP MCP (`/mcp`)** — Serves the web app at the edge and exposes 4 read-only **Model Context Protocol (MCP)** tools for Antigravity, Claude, and Cloud MCP clients.
4. **Local Stdio MCP Server (`mcp/server.mjs`)** — Connects directly to Antigravity or Claude Desktop over stdio.

**Live Deployed URL:** `https://leadleak.farshaikh17.workers.dev`  
**Live Cloud MCP Endpoint:** `https://leadleak.farshaikh17.workers.dev/mcp`

---

## Privacy & Read-Only Guarantees

- **100% In-Browser Audit:** Imported CSVs stay strictly in your browser tab's memory. Nothing is uploaded or persisted.
- **No Cloud Storage:** The Cloudflare Worker has zero databases, KV, or R2 storage for customer records.
- **Honest Valuation:** Pipeline totals are labeled strictly as **Associated Flagged Pipeline Value**, never verified lost revenue.
- **Formula Injection Defense:** Exported CSVs escape leading `=`, `+`, `-`, `@`, `\t`, and `\r` characters.

---

## Connect Antigravity or Cloud MCP

### Option A: Remote Cloud MCP (Streamable HTTP)
Add this to your Antigravity / Claude `mcp_config.json`:

```json
{
  "mcpServers": {
    "leadleak": {
      "serverUrl": "https://leadleak.farshaikh17.workers.dev/mcp"
    }
  }
}
```

### Option B: Local Stdio MCP
```json
{
  "mcpServers": {
    "leadleak-local": {
      "command": "node",
      "args": ["mcp/server.mjs"]
    }
  }
}
```

### Available MCP Tools
- `leadleak_list_rules` — List all deterministic audit rules, severities, and triggering fields.
- `leadleak_detect_mapping` — Auto-detect GoHighLevel CSV headers and surface missing fields.
- `leadleak_audit_csv` — Audit a single combined CSV string and return summary + findings with provenance.
- `leadleak_audit_dual_csv` — Correlate separate Contacts and Opportunities CSVs on `Contact ID`.

---

## Local Development & Cloudflare Worker Deployment

```sh
# Run unit & Worker/MCP tests
npm test

# Run 25,000-row stress tests
npm run test:stress

# Run Playwright browser smoke & 9-viewport QA suite
python tests/browser_smoke.py
python tests/qa_suite.py

# Run locally with Wrangler
npm run dev

# Deploy to Cloudflare Workers
npm run deploy
```

---

## License

MIT License. See [LICENSE](LICENSE).
