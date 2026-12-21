"""Private read-only MCP over stdio. Keep browser stdout off the wire."""
import json
import os
import sys

TOOLS = ("list_accounts", "list_works", "list_scheduled", "list_drafts",
         "list_inspirations", "check_account")


def tools():
    for name in TOOLS:
        required = [] if name == "list_accounts" else ["platform", "account"]
        properties = {key: {"type": "string"} for key in required}
        if name == "list_inspirations":
            properties.update(keyword={"type": "string"}, limit={"type": "integer", "minimum": 1, "maximum": 100})
        yield dict(name=name, inputSchema=dict(type="object", required=required,
                   properties=properties, additionalProperties=False))


def handle(method, params):
    if method == "initialize":
        return dict(protocolVersion="2025-03-26", capabilities={"tools": {}},
                    serverInfo=dict(name="sau", version="1.0"))
    if method == "tools/list":
        return dict(tools=list(tools()))
    if method == "ping":
        return {}
    if method != "tools/call" or params.get("name") not in TOOLS:
        raise ValueError()
    args = params.get("arguments", {})
    if not 1 <= args.get("limit", 20) <= 100:
        raise ValueError()
    data = run(params["name"], args)
    return dict(structuredContent=data, content=[dict(type="text", text=json.dumps(data))])


if __name__ == "__main__":
    output = os.fdopen(os.dup(1), "w")
    os.dup2(os.open(os.devnull, os.O_WRONLY), 1)
    from sau_mcp_backend import run
    for line in sys.stdin:
        reply = {"jsonrpc": "2.0", "id": None}
        try:
            request = json.loads(line)
            if "id" not in request:
                continue
            reply["id"] = request["id"]
            reply["result"] = handle(request["method"], request.get("params", {}))
        except (Exception, SystemExit):
            reply["error"] = {"code": -32603, "message": "Account service request failed"}
        print(json.dumps(reply), file=output, flush=True)
