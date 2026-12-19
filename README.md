# ConfigBasedAgent

Describe a multi-agent workflow in a JSON file and run it as a [LangGraph](https://langchain-ai.github.io/langgraph/) graph. Each agent has its own model, instruction and MCP tools. The graph supports fan-out, merges, conditional routing, bounded loops and sub-agents.

## Setup

Python 3.12.

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env      # then fill in your model endpoints and keys
```

`.env` defines model slots `MODEL_A`, `MODEL_B`, `MODEL_C`. Each needs `_NAME`, `_BASE` and `_API` and must be an OpenAI-compatible chat endpoint. Configs reference them as `${MODEL_A_NAME}` and so on. For Azure OpenAI, the base URL must end in `/openai/v1/`.

## Usage

```bash
.venv/bin/python master.py        # runs the flow, writes a transcript to agent_run_v3.txt
.venv/bin/python model_test.py    # checks each model endpoint answers (real API calls)
```

Edit `master.py` to pick the config and the user input. It calls `libs.run(config_path, user_input, output_path)`.

### MCP servers

Configs with `mcp` entries (`agent_v1.json`, `agent_v3.json`) need the servers running:

```bash
uvx mcp-proxy --port 3001 --named-server-config ./servers.json
```

### Flow Studio (web UI)

A drag-and-drop builder and runner. See [UI/README.md](UI/README.md).

```bash
UI/start.sh     # serves http://127.0.0.1:8000 (needs Node/npm for the first build)
```

## Project layout

| Path | Purpose |
|---|---|
| `master.py` | Entry point: loads `.env`, runs a flow |
| `libs/config.py` | Loads JSON, upgrades the old format, substitutes `${VAR}`, validates |
| `libs/models.py` | `FlowCfg` pydantic models and graph rules |
| `libs/graph.py` | Builds the LangGraph `StateGraph` from the config |
| `libs/flow.py` | Streams a run, writes the transcript, returns results |
| `agent_v1.json` | Three-agent chain |
| `agent_v2.json` | Legacy format (per-agent `next`) with fan-out and merge |
| `agent_v3.json` | Current format: fan-out, merge, reviewer loop capped at 3, sub-agent |
| `flow_template.json` | Starting point for a new flow |
| `servers.json` | MCP servers for the proxy (not read by Python) |
| `UI/` | Flow Studio: FastAPI backend and web frontend |
| `PLAN.md` | Design notes for the v3 graph rules |

## Config concepts

- **Edges**: a top-level `edges` list connects agents. Several edges out of one agent fan out in parallel. Several into one agent make a merge that waits for all of them.
- **Routes**: an agent with `routes` must end its reply with `ROUTE: <label>`. Only the edge whose `when` matches is taken.
- **Loops**: a back edge needs `max_visits` and `on_limit`, so every loop is bounded.
- **Sub-agents**: nested under a master agent and called as tools. They are not graph nodes.
- **Flow**: `flow.entry` and `flow.output` can each be one agent id or a list. `flow.max_steps` caps total steps.

Read [PLAN.md](PLAN.md) before changing the graph rules.

## Notes

- `agent_v2.json` also needs `AGENT_A_API_KEY` to `AGENT_D_API_KEY` in `.env`.
- `libs/` does not load `.env` itself. Code that loads a config directly must call `load_dotenv` first.
- `*.txt` is git-ignored (run transcripts), except `requirements.txt`.
