import { handleMcpRequest, SERVER_INFO, MCP_TOOLS } from './mcp-handler.mjs';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id'
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS
    }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === '/api/health') {
      return jsonResponse({
        ok: true,
        service: SERVER_INFO.name,
        version: SERVER_INFO.version,
        mode: 'local-first-edge',
        persistence: 'none',
        mcpEndpoint: `${url.origin}/mcp`,
        tools: MCP_TOOLS.map(t => t.name)
      });
    }

    if (url.pathname === '/mcp') {
      if (request.method === 'GET') {
        return jsonResponse({
          protocol: 'MCP Streamable HTTP (JSON-RPC 2.0)',
          server: SERVER_INFO,
          endpoint: `${url.origin}/mcp`,
          tools: MCP_TOOLS.map(t => ({ name: t.name, description: t.description }))
        });
      }

      if (request.method === 'POST') {
        let payload;
        try {
          payload = await request.json();
        } catch {
          return jsonResponse({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error: invalid JSON body' }
          }, 400);
        }

        if (Array.isArray(payload)) {
          const results = payload.map(handleMcpRequest).filter(Boolean);
          return results.length ? jsonResponse(results) : new Response(null, { status: 202, headers: CORS_HEADERS });
        }

        const result = handleMcpRequest(payload);
        if (result === null) {
          return new Response(null, { status: 202, headers: CORS_HEADERS });
        }
        return jsonResponse(result);
      }

      return jsonResponse({ error: 'Method not allowed' }, 405);
    }

    if (env?.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('LeadLeak static assets binding not configured.', { status: 404 });
  }
};
