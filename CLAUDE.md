# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

No build step, linter, or package file is configured. Dependencies are installed by hand into `.venv` (Python 3.12):

    uv pip install langgraph langchain langchain-openai langchain-mcp-adapters pydantic python-dotenv

Run the flow in `master.py` (loads `.env`, writes a transcript to `agent_run_v3.txt`):

    .venv/bin/python master.py

Start the MCP servers the configs point at (needed by `SampleFlows/agent_v1.json` and `SampleFlows/agent_v3.json`; not needed for flows with no `mcp` entries):

    uvx mcp-proxy --port 3001 --named-server-config ./servers.json

No test files requiered

Check that each model endpoint in the config answers (makes real API calls):

    .venv/bin/python model_test.py

## Architecture

The package is `libs/`. `master.py` is the only entry point, and it calls `libs.run(config_path, user_input, output_path)`.

**Config pipeline.** `libs/config.py:load_config` reads JSON, calls `upgrade()`, substitutes `${VAR}` from the environment, then validates with `FlowCfg` in `libs/models.py`.
- `upgrade()` turns files that use per-agent `next` lists (the old format) into a top-level `edges` list. A file that has both `next` and `edges` is rejected. There is no version field.
- `FlowCfg` holds the graph: `agents`, `edges`, `resources` (MCP server URLs), `defaults.model`, and `flow` (`entry`, `output`, `max_steps`). Each agent can have `routes` and nested `sub_agents`.
- The graph validator in `FlowCfg._validate_graph` is the main rulebook. It rejects loops without a bound (`max_visits` plus `on_limit`), conditional branches that feed a merge, and `{agent.output}` references that are neither upstream nor in a loop with the agent. It also requires that the output agents are exactly the agents with no outgoing edges. `flow.entry` and `flow.output` may each be one id or a list: all entry agents get the user input in parallel, and the result holds every output agent's reply (`final`, `finals`).
- Back edges are found by a depth-first walk from the entry (`back_edge_keys`). Merges are forward edges into a node with more than one forward predecessor.

**Runtime.** `libs/graph.py:build_graph` turns the config into a LangGraph `StateGraph`.
- Each agent becomes a node built with `create_agent`, using one `ChatOpenAI` model and the MCP tools it names. MCP tools come from `langchain-mcp-adapters` over streamable HTTP.
- Unrouted agents use plain edges. A merge uses the list form of `add_edge`, which waits for all its predecessors. Routed agents use conditional edges.
- A routed agent must end its reply with a line `ROUTE: <label>`. `parse_route` reads that line, and the node enforces `max_visits`. When the cap is reached, the node sends the flow to `on_limit` instead.
- `skills` on an agent or sub-agent names `SKILL.md` files from `LocalSkills/<name>/` or from `skill://<name>/SKILL.md` resources on its MCP servers (`libs/skills.py`). The agent reads them through a `load_skill` tool.
- A sub-agent is a `StructuredTool` given to its master agent. It is not a graph node, and its calls are logged into the same transcript.
- Shared state is `FlowState` in `libs/graph.py`. The reducers are `outputs`, `trace`, `history`, `visits`, and `routes`.
- `max_steps` is checked in each node before the agent runs. `recursion_limit` is set to `max_steps + 10`.

**Run and transcript.** `libs/flow.py:run` streams the graph, writes each step to the transcript, and returns `final` (the output agent's last output), `outputs`, `trace`, and `history`. `render_flow` draws the graph as ASCII boxes into the transcript, with the active agent's name wrapped in `|| ... ||`.

**Model creation is one seam.** `libs/graph.py:_llm` is the only place that creates a chat model. The tests replace it with a scripted fake, so new model code should go through it too.

## Config files

- `SampleFlows/agent_v1.json`: a three-agent chain.
- `SampleFlows/agent_v2.json`: legacy format with a fan-out and a merge into the Writer.
- `SampleFlows/agent_v3.json`: the current format, with a fan-out, a merge, a reviewer loop capped at 3, and a sub-agent.
- `servers.json`: MCP servers for the proxy. It is not read by the Python code.
- `PLAN.md` explains why the v3 design is shaped this way. Read it before changing the graph rules.

Keys and endpoints come from `.env`, which is git-ignored. Configs reference them as `${MODEL_A_API}`, `${MODEL_A_BASE}`, `${MODEL_A_NAME}`, and the same for `B` and `C`. `SampleFlows/agent_v2.json` also needs `AGENT_A_API_KEY` through `AGENT_D_API_KEY`, which are not in `.env`. `libs/` does not load `.env` itself. `master.py` and `model_test.py` call `load_dotenv`, so anything that loads a config directly needs the variables set.

Output files (`*.txt`) and `descriptions/` are git-ignored.
