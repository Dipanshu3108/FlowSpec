# Flow Studio

Drag-and-drop builder and runner for the flows in `libs/`. `libs/` is not modified.

    UI/start.sh                      # builds the frontend if needed, serves http://127.0.0.1:8000
    uvicorn UI.server.app:app --reload --port 8000   # API only, for development
    cd UI/web && npm run dev         # frontend dev server on :5173 (proxies /api and /ws)

MCP servers still need the proxy (`uvx mcp-proxy --port 3001 --named-server-config ./servers.json`).
Model slots come from `MODEL_<X>_NAME/BASE/API` in `.env`; the UI only ever reads the names.

- `web/src/lib/model.js` is the translation layer: canvas <-> config JSON.
- `server/app.py` validates with `libs.models.FlowCfg` and runs with `libs.graph.build_graph`.
- Saved flows go to `UI/flows/`. Run logs go to `UI/runs/` (git-ignored).
