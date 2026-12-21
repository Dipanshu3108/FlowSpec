# ConfigBasedAgent

Describe a multi-agent workflow in a JSON file and run it as a [LangGraph](https://langchain-ai.github.io/langgraph/) graph. Each agent has its own model, instruction and MCP tools. The graph supports fan-out, merges, conditional routing, bounded loops and sub-agents.

## Demo

[demo-1.mp4](file:///d%3A/PROJECTS/CODE_PROJECTS/GenAI/FlowSpec/Demo/demo-1.mp4)

## Setup

Python 3.12 is required. Run the commands from the repository root.

### Linux / macOS

```sh
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

### Windows PowerShell

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

### Windows Command Prompt (`cmd.exe`)

```bat
py -3.12 -m venv .venv
.venv\Scripts\activate.bat
python -m pip install -r requirements.txt
copy .env.example .env
```

After creating `.env`, fill in your model endpoints and keys.

`.env` defines model slots `MODEL_A`, `MODEL_B`, `MODEL_C`. Each needs `_NAME`, `_BASE` and `_API` and must be an OpenAI-compatible chat endpoint. Configs reference them as `${MODEL_A_NAME}` and so on. For Azure OpenAI, the base URL must end in `/openai/v1/`.

## Usage

### Linux / macOS

```sh
.venv/bin/python master.py
.venv/bin/python model_test.py
```

### Windows PowerShell or Command Prompt

```powershell
.venv\Scripts\python.exe master.py
.venv\Scripts\python.exe model_test.py
```

`master.py` runs the flow and writes a transcript to `agent_run_v3.txt`. `model_test.py` checks that each configured model endpoint answers using real API calls.

Edit `master.py` to pick the config and the user input. It calls `libs.run(config_path, user_input, output_path)`.

### MCP servers

Configs with `mcp` entries (`SampleFlows\agent_v1.json`, `SampleFlows\agent_v3.json`) need the servers running:

```text
Linux / macOS
uvx mcp-proxy --port 3001 --named-server-config ./servers.json

Windows PowerShell or Command Prompt
uvx mcp-proxy --port 3001 --named-server-config .\servers.json
```

`servers.json` includes a local `youtube-transcript` server at `LocalMCPs\yt_transcript\server.py`.
Install its requirements before starting the proxy:

```powershell
.\.venv\Scripts\python.exe -m pip install -r .\LocalMCPs\yt_transcript\requirements.txt
```

### Flow Studio (web UI)

A drag-and-drop builder and runner. See [UI/README.md](UI/README.md).

#### Linux / macOS

```sh
UI/start.sh
```

#### Windows PowerShell

```powershell
Set-Location UI\web
npm install
npm run build
Set-Location ..\..
.\.venv\Scripts\python.exe -m uvicorn UI.server.app:app --port 8000
```

#### Windows Command Prompt (`cmd.exe`)

```bat
cd UI\web
npm install
npm run build
cd ..\..
.venv\Scripts\python.exe -m uvicorn UI.server.app:app --port 8000
```

Open http://127.0.0.1:8000. Node.js/npm is required for the first frontend build.

## Project layout

| Path | Purpose |
|---|---|
| `master.py` | Entry point: loads `.env`, runs a flow |
| `libs/config.py` | Loads JSON, upgrades the old format, substitutes `${VAR}`, validates |
| `libs/models.py` | `FlowCfg` pydantic models and graph rules |
| `libs/graph.py` | Builds the LangGraph `StateGraph` from the config |
| `libs/skills.py` | Finds local and MCP skills, provides `load_skill` |
| `libs/flow.py` | Streams a run, writes the transcript, returns results |
| `SampleFlows\agent_v1.json` | Three-agent chain |
| `SampleFlows\agent_v2.json` | Legacy format (per-agent `next`) with fan-out and merge |
| `SampleFlows\agent_v3.json` | Current format: fan-out, merge, reviewer loop capped at 3, sub-agent |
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

## Skills

A skill is a `SKILL.md` of instructions that an agent loads only when it needs them. List skill names on an agent or sub-agent:

```json
{ "id": "writer", "mcp": ["youtube"], "skills": ["house-style", "video-summary"] }
```

The agent sees each skill's name and description, and calls the `load_skill` tool to read the rest. A name is looked up in two places:

- `LocalSkills/<name>/SKILL.md`, which starts with frontmatter that has a `description`:

  ```markdown
  ---
  name: house-style
  description: How to format and word a briefing.
  ---
  ...instructions...
  ```

- A resource `skill://<name>/SKILL.md` on one of the agent's `mcp` servers. In a FastMCP server:

  ```python
  @mcp.resource("skill://video-summary/SKILL.md", description="How to summarise a transcript.")
  def video_summary() -> str:
      return (Path(__file__).parent / "SKILL.md").read_text(encoding="utf-8")
  ```

Only `SKILL.md` is loaded; other files in a skill folder are not readable by the agent.

## Notes

- `SampleFlows\agent_v2.json` also needs `AGENT_A_API_KEY` to `AGENT_D_API_KEY` in `.env`.
- `libs/` does not load `.env` itself. Code that loads a config directly must call `load_dotenv` first.
- `*.txt` is git-ignored (run transcripts), except `requirements.txt`.
