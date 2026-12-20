# PLAN: agent_v3 — arbitrary agent graphs

Status: implemented. `libs/` is updated and `tests/test_v3.py` passes (18 tests, no network). Example config: [agent_v3.json](SampleFlows/agent_v3.json).

## 1. Problem

The runner only supports a single chain of agents.

- `libs/models.py` `FlowCfg._validate_linear` rejects any agent with more than one `next`, and requires exactly one start and one end.
- `libs/graph.py` `build_graph` adds edges only in `order` (a chain).
- `libs/flow.py` `run()` reports `order[-1]` as the final output, and `render_flow_diagram` draws one row of boxes.

The target (see the second diagram the user supplied) needs:

- fan-out (one agent feeds several agents at once) and fan-in (one agent waits for several),
- conditional routing (a reviewer sends work back or forward),
- loops with a hard cap,
- skip edges (any agent to any later agent),
- sub-agents, which a master agent calls as tools and which are not graph nodes,
- per-agent MCP servers, as today.

Evidence the current code cannot do it: `SampleFlows/agent_v2.json` already has a fan-out (`agent_b.next = [agent_c, agent_d]`). Loading it fails with `agent_b: linear flow allows at most 1 'next'`. `SampleFlows/agent_v1.json` still loads and runs in order `agent_a → agent_b → agent_c`.

## 2. Non-goals

- No UI, no checkpointing or resume, no persistence beyond the existing transcript file.
- No runtime graph editing: the LLM never adds nodes or edges.
- No sub-agents inside sub-agents (depth 1 only).
- No change to the public call `run(config_path, user_input, output_path)`, so `master.py` keeps working.
- No new MCP servers or changes to `servers.json`.

## 3. Semantics (what each feature means at runtime)

| Feature | Config | Runtime meaning |
|---|---|---|
| Sequence | one edge `A → B` | B runs after A. Same as v1. |
| Fan-out | several unconditional edges from A | All targets run in parallel, in the same step. |
| Fan-in (join) | several unconditional forward edges into B | B runs once every forward predecessor has finished. Automatic, no config field. |
| Conditional route | A declares `routes: [...]`, edges carry `when: "<label>"` | A's reply ends with `ROUTE: <label>`. Only the edge with that label is taken. |
| Loop | an edge that points back to an earlier node, with `max_visits` | Taken at most `max_visits` times. When the cap is hit, the edge named in `on_limit` is taken instead. |
| Skip edge | any forward edge to a non-adjacent node | Same as fan-out and fan-in. The drawn green line in the diagram is just this. |
| Sub-agent | `sub_agents: [...]` nested under a master agent | Exposed to the master as a tool named after its id. It runs inside the master's turn, with its own model, MCP tools and instruction. It is not a graph node. |
| Output | `flow.output` | Its last output is the run's `final`. |
| Per-agent MCP | `mcp: [...]` as today | Unchanged. |

### Join rule (the one subtle part)

A merge is a node with more than one forward incoming edge. It waits for all of them (LangGraph list-form edge). The spike showed that if one predecessor sits on a branch that is not taken, the merge is silently skipped. So a conditional forward edge into a merge is a validation error.

A back-edge (loop) into a node does not count toward its merge. It re-activates the node.

Forward and back edges are classified by a DFS from `flow.entry`.

## 4. Config schema v3 (see SampleFlows/agent_v3.json)

Top level:

- No version field. A file whose agents use `next` lists is converted to `edges` at load time (see §8).
- `resources`, `defaults`: unchanged.
- `flow`: `entry` (required unless exactly one agent has no incoming edges), `output` (required unless exactly one agent has no outgoing edges), `max_steps` (default 25; counts agent runs, checked before each run).
- `agents`: as today, plus `routes` (list of labels) and `sub_agents` (nested list). `next` is removed in v3.
- `edges`: `{from, to, when?, max_visits?, on_limit?}`.

Agent `input` template:

- `{user_input}` and `{<agent_id>.output}` as today.
- Several references are allowed, so a fan-in can read all its predecessors.
- A reference is valid when the referenced agent is an ancestor of this node, or when the two form a loop. A reference to a node that has not run yet renders as an empty string (existing `render_input` behaviour).

## 5. Validation (replaces `_validate_linear`)

Hard errors. Each one names the agent or edge involved.

1. Agent ids unique. Sub-agent ids unique across the whole file. A sub-agent id must not equal any agent id.
2. `entry` exists. Every node is reachable from `entry`.
3. Every edge endpoint exists. No self-edges.
4. Every node can reach an output node (no dead ends that are not the output).
5. `flow.output` exists, or the file has exactly one sink.
6. Every cycle contains at least one edge with `max_visits`. Without that the run has no bound, so it fails.
7. `when` labels match the source agent's `routes` one-to-one. A routed agent's outgoing edges all need `when`. `max_visits` and `on_limit` go together and need `when`. `on_limit` must be another target of the same agent, and that target edge is not bounded.
8. A merge cannot have a conditional forward edge into it (see §3).
9. Template references obey the rule in §4.
10. Each agent has a model, from its own `model` or `defaults.model`. Each MCP name is in `resources`.
11. `max_steps` is a positive integer.
12. The entry agent has no incoming edges. The output is the only agent with no outgoing edges.

## 6. Runtime changes

`libs/graph.py`:

- `FlowState` gains `visits: dict[str, int]` (merged by summing), `history: list[dict]` (one entry per agent run, with `step`, `agent`, `iteration`, `output`, `route`), and keeps `outputs` (latest output per agent).
- Unconditional edges use `add_edge`. Fan-in uses the list form of `add_edge`. The list form is a barrier, so it waits for all predecessors. Confirm this in the spike (§9).
- Conditional edges use `add_conditional_edges`. The router reads the `ROUTE:` line from the source agent's latest output, checks the edge's `max_visits` against `visits`, and returns the target or the `on_limit` target.
- `ROUTE:` parsing: last non-empty line, regex `^ROUTE:\s*(\S+)\s*$`.
  - Missing line or unknown label: fail the run with a clear error that names the agent and shows the last 200 characters of its output. Choice: fail loud rather than guess a route.
- LangGraph `recursion_limit` is `max_steps + 10`. `max_steps` itself is enforced in the agent node, checked before each run, so exhaustion is a clean error.
- Sub-agents: each becomes a LangChain tool (`StructuredTool`) that wraps its own `create_agent`. The tool returns the sub-agent's final text. Its tool calls go to the same transcript, indented under the master.

`libs/flow.py`:

- `run()` returns `final` from `flow.output`, `outputs` (latest per agent), `trace` (unchanged), and `history` (new, full per-iteration record).
- Transcript: the Mermaid source of the graph is printed once at the start (in a fenced block). Each step prints `Active agent: <name> (iteration N)` and the route taken. The ASCII row diagram is dropped, because it cannot show a graph.
- `render_flow_diagram` is replaced by a `render_mermaid(cfg)` function. The repo already uses Mermaid (see `descriptions/v1/`).

## 7. Files

| File | Change |
|---|---|
| `libs/models.py` | New v3 models (`FlowSettings`, `EdgeCfg`, `SubAgentCfg`). New graph validator. Remove `_validate_linear`. |
| `libs/config.py` | `load_config`: detect `version`. Convert legacy `next` into `edges`. Legacy files without `flow.output` still work when there is one sink. |
| `libs/graph.py` | `build_graph` for arbitrary edges, routing, visit caps, join, sub-agent tools. |
| `libs/flow.py` | `run()` output selection, history, transcript. `render_mermaid`. |
| `libs/__init__.py` | No change. |
| `master.py` | Done: `CONFIG_PATH` points at `SampleFlows/agent_v1.json` by default. Point it at `SampleFlows/agent_v3.json` to run v3. |
| `model_test.py` | Iterate all agents (and sub-agents) from the config instead of the hard-coded `AGENT_IDS`. |
| `SampleFlows/agent_v3.json` | Done (example). |
| `tests/test_v3.py` | New. See §9. |
| `PLAN.md` | This file. |

## 8. Compatibility

- v1 (`SampleFlows/agent_v1.json`): must load and produce the same run order as today. Covered by a test.
- v2 (`SampleFlows/agent_v2.json`): fixed. Reviewer (`agent_d`) now feeds Writer (`agent_c`), so Writer is the only output. This matches the skip-edge shape in the second diagram. Its `AGENT_*_API_KEY` variables are still not in `.env`.
- The `.env` names (`MODEL_A_*`, `MODEL_B_*`, `MODEL_C_*`) are reused. No new env vars.
- `${VAR}` substitution and the `.env` gitignore are unchanged.

## 9. Test and verification plan

Tests in `tests/test_v3.py`. Use plain asserts. Skip pytest-only features, so it runs with `python -m pytest` or `python tests/test_v3.py`.

Validator cases, no network:

- v1 loads, and its order is unchanged.
- v2 with `flow.output` loads. Without it, it fails with a clear message.
- Fan-out and fan-in with `join: "all"` (unconditional) load.
- A conditional branch feeding a merge is rejected.
- A cycle with no `max_visits` is rejected.
- `when` not in `routes` is rejected. A route label with no edge is rejected.
- `on_limit` that is not another target of the same agent is rejected.
- An unreachable node is rejected. A node that cannot reach the output is rejected.
- A reference to a non-ancestor, non-loop agent is rejected.
- Duplicate sub-agent id is rejected.
- `SampleFlows/agent_v3.json` loads.

Runtime cases, with a fake chat model (`langchain_core` fake model), no network:

- Fan-out: both branches run, and the fan-in node runs once after both.
- Loop: reviewer returns `revise` every time. The writer runs exactly `max_visits + 1` times, then the `on_limit` edge is taken.
- Missing or unknown `ROUTE:` line fails the run with the agent id in the message.
- `max_steps` exhaustion gives a clean error.
- A sub-agent tool call returns text to the master.

Manual smoke (the user runs it, because it needs the MCP proxy on :3001 and the model endpoints): `uvx mcp-proxy --port 3001 --named-server-config ./servers.json`, then run `master.py` against `SampleFlows/agent_v3.json`.

## 10. Order of work

1. Spike (throwaway script, no repo change): confirm LangGraph list-form `add_edge` is a join that waits across steps, and that a conditional back-edge with a counter works with a fake model. Stop and revise this plan if either fails.
2. `models.py` schema and validator, with validator tests.
3. `config.py` version detection and legacy conversion, with v1 regression test.
4. `graph.py` build with edges, routing, visits, join.
5. `flow.py` output, history, transcript, Mermaid.
6. Sub-agents as tools.
7. `model_test.py`, then switch `master.py` to v3.
8. Manual smoke run.

## 11. Decisions I made (please confirm or redirect)

1. Edges live in a top-level `edges` list, not in each agent's `next`. An explicit list is clearer for loops and skip edges.
2. Routing uses a text line `ROUTE: <label>`, not structured output. It works with any OpenAI-compatible endpoint. Structured output can replace it later.
3. Unknown or missing route fails the run. It does not fall back.
4. Merges are implicit (no `join` field). A merge needs unconditional forward predecessors. Conditional merges would need a later `join: "any"` option, not built.
5. Sub-agents are depth 1 and are tools, not nodes.
6. `max_steps` default is 25 and is always on, so a loop without limits still stops.
7. The transcript uses Mermaid. The ASCII row diagram is dropped.

## 12. Risks

- Cost: loops and fan-out multiply model calls. `max_visits` and `max_steps` are the guard. The cap is per edge, so a graph with many loops can still be expensive. Watch the transcript.
- Text routing can fail when a model forgets the `ROUTE:` line. Failing loud makes this visible instead of silent.
- LangGraph join behaviour was checked in the spike (step 1 of §10). A join waits for all predecessors, and a conditional branch that is not taken silently skips the join node. The validator blocks that case.
- Sub-agent errors surface to the master as tool errors. The master may retry or ignore them, so a sub-agent failure might not stop the run. The transcript must show it.
- Secrets: keys stay in `.env` and are referenced as `${VAR}`. `SampleFlows/agent_v3.json` contains no literal keys.

## Addendum: several entry and output agents

`flow.entry` and `flow.output` accept one agent id or a list (omitted: every agent with no incoming edge is an entry, every agent with no outgoing edge is an output). `build_graph` connects `START` to each entry, so they run in parallel on the same user input. The output agents must still be exactly the sinks. `run()` returns `finals` (reply of each output agent that ran) next to `final` (one reply, or one block per agent when several ran). Single-entry, single-output files behave as before. With a router that ends in different sinks, only the sink that was taken appears in `finals`.
