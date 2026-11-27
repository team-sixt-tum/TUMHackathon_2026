#!/usr/bin/env python3
"""usage: call.py <out_file> <tool_name> '<json args>'  -- calls an MCP tool, saves + prints the JSON-RPC response."""
import json, sys, urllib.request
URL = "https://hackatum26-mcp-stage.goorange.sixt.com/customer/mcp"
out, name, args = sys.argv[1], sys.argv[2], json.loads(sys.argv[3] if len(sys.argv) > 3 else "{}")
body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}} if name != "tools/list" \
    else {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
req = urllib.request.Request(URL, json.dumps(body).encode(), {"Content-Type": "application/json", "Accept": "application/json, text/event-stream", "User-Agent": "mcp-explorer/1.0"})
try:
    raw = urllib.request.urlopen(req).read().decode()
except urllib.error.HTTPError as e:
    raw = e.read().decode()
data = json.loads(raw)
# tool results carry JSON as text; decode it so the saved file is readable
for c in ([] if "structuredContent" in data.get("result", {}) else data.get("result", {}).get("content", [])):
    if c.get("type") == "text":
        try: c["text_parsed"] = json.loads(c["text"])
        except Exception: pass
json.dump(data, open(out, "w"), indent=2, ensure_ascii=False)
r = data.get("result", data)
print(json.dumps(r.get("structuredContent") or r, ensure_ascii=False)[:6000])
