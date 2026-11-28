/**
 * POST /api/sixt-mcp: forwards JSON-RPC calls to the SIXT Customer MCP server.
 * The browser cannot call it directly (no CORS headers), and the server only accepts the
 * `mcp-explorer/1.0` user agent. On a deployment this function does what the Vite dev proxy does.
 */
const SIXT_MCP_ENDPOINT = 'https://hackatum26-mcp-stage.goorange.sixt.com/customer/mcp';

export const config = { maxDuration: 30 };

async function readBody(req) {
  // Vercel has already parsed the body; a plain Node server hands over the stream
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  if (req.body && typeof req.body === 'object') return JSON.stringify(req.body);
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: { code: -32600, message: 'Method Not Allowed. Use POST.' } }));
    return;
  }
  try {
    const upstream = await fetch(SIXT_MCP_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'User-Agent': 'mcp-explorer/1.0',
      },
      body: await readBody(req),
      signal: AbortSignal.timeout(20000),
    });
    const text = await upstream.text();
    res.statusCode = upstream.status;
    res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'application/json');
    res.setHeader('X-Sixt-Mcp-Source', 'live');
    res.end(text);
  } catch (err) {
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: { code: -32000, message: err instanceof Error ? err.message : 'SIXT MCP request failed' } }));
  }
}
