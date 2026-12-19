"""Builder agent: turns a plain-language description into a flow config.

It never trusts the model's output. Every draft is checked with libs' own FlowCfg rules,
and the errors are fed back for up to MAX_ATTEMPTS repairs. Models are created through
libs.graph._llm, the single model seam.
"""
import json
import re
from pathlib import Path

from libs.graph import _llm
from libs.models import ModelCfg

MAX_ATTEMPTS = 3
ROOT = Path(__file__).resolve().parents[2]

RULES = """You design multi-agent flows for a config-driven runner. You reply with ONE JSON object and nothing else:
{"summary": "<1-3 plain sentences describing what you built or changed>", "config": { ...flow config... }}

FLOW CONFIG FORMAT (JSON Schema is below). Hard rules, enforced by a validator:
- agents: graph nodes. Each needs id (lowercase snake_case, unique), name, instruction (a real, specific system prompt), and optional description.
- edges: {"from","to"} between agent ids. Several edges out of one agent = parallel fan-out. Several edges into one agent = merge (it waits for all of them).
- The user's chat message goes to EVERY agent that has no incoming edge (the entry agents, any number, all run in parallel). The reply of EVERY agent that has no outgoing edge (the output agents, any number) is shown to the user. Every agent must be reachable from an entry and must reach an output. Leave flow.entry and flow.output out: they are inferred.
- "Broadcast" designs (the message goes to several specialists and each acts only on its own part): do NOT add a dispatcher or an aggregator. Create the specialists as independent agents with no edges between them and input "{user_input}". Tell each in its instruction to reply exactly NO_TASK when the message has nothing for its specialty; the UI hides NO_TASK replies. Only add a merging agent when the user asks for one combined answer.
- input: template using {user_input} and {agent_id.output}. Only reference upstream agents, or agents in the same loop. The entry agent uses {user_input}.
- Routing: an agent with "routes": ["a","b"] must have exactly one outgoing edge per label, each with "when": "<label>". Its instruction MUST tell it to end its reply with one final line that is exactly "ROUTE: a" or "ROUTE: b", with nothing after it.
- Loops: a back edge needs "when", "max_visits" (integer) and "on_limit" (another outgoing target of the same agent that is not itself bounded). No loop without a bound. No self-edges.
- A conditional (when) edge must not lead into a merge point (a node with several incoming edges).
- Review loop pattern (use it, do NOT add pass-through agents): a reviewer with routes ["approve","revise"] has edge reviewer->finisher {"when":"approve"} and edge reviewer->writer {"when":"revise","max_visits":N,"on_limit":"<finisher id>"}. The writer takes the reviewer's feedback via {reviewer.output}. The finisher must have the reviewer as its only incoming edge (insert the reviewer between the last agent and the old output agent, or make the old output agent the finisher).
- sub_agents: tools an agent can call, nested inside that agent, each with id, name, description, instruction, optional mcp. They are not graph nodes, cannot contain sub-agents, and their ids must not equal any agent id. Use them when an agent should decide at runtime whether to call a specialist.
- mcp: list of resource names an agent or sub-agent may use. Names must exist in the top-level "resources" map.
- Models: do not write per-agent models unless asked. Put one defaults.model using ONLY the environment placeholders given below. Never write a literal API key or URL for a model.
- Keep flows as small as the task allows. Write instructions that are concrete about the agent's job, its output format and what it must not do.
- When editing an existing flow, keep ids, names and prompts of parts the user did not ask to change, and return the COMPLETE updated config.
"""


def _system(schema: str, presets: list[dict], slot: str) -> str:
    mcp = "\n".join(f'- "{p["name"]}": {p["url"]}' for p in presets) or "(none)"
    return (
        f"{RULES}\nMCP SERVERS you may use (copy name and url exactly; attach only when the task needs them; "
        f"never invent others):\n{mcp}\n\nMODEL placeholders for defaults.model:\n"
        f'{{"model": "${{MODEL_{slot}_NAME}}", "api_base_url": "${{MODEL_{slot}_BASE}}", "api_key": "${{MODEL_{slot}_API}}"}}\n\n'
        f"JSON SCHEMA:\n{schema}"
    )


def _text(content) -> str:
    if isinstance(content, list):
        return "".join(b.get("text", "") for b in content if isinstance(b, dict))
    return content or ""


def _extract(reply: str) -> dict:
    fenced = re.search(r"```(?:json)?\s*(.*?)```", reply, re.S)
    body = fenced.group(1) if fenced else reply
    start, end = body.find("{"), body.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("The reply did not contain a JSON object.")
    return json.loads(body[start : end + 1])


def _check(config: dict, presets: list[dict], existing: dict, validate) -> list[str]:
    """Rules beyond FlowCfg: MCP servers only from presets/existing, no literal model secrets."""
    errors: list[str] = []
    preset_url = {p["name"]: p["url"] for p in presets}
    known = {**(existing or {}), **{k: {"url": v, "headers": {}} for k, v in preset_url.items()}}
    resources = config.get("resources") or {}
    for name, res in list(resources.items()):
        if name not in known:
            errors.append(f"MCP server '{name}' is not available. Use only: {', '.join(known) or 'none'}.")
        elif name in preset_url:
            res["url"] = preset_url[name]  # never trust a URL the model typed
    blocks = [config.get("defaults", {}).get("model")]
    for agent in config.get("agents", []):
        blocks.append(agent.get("model"))
        blocks += [sub.get("model") for sub in agent.get("sub_agents", [])]
    for block in filter(None, blocks):
        for key in ("model", "api_base_url", "api_key"):
            if isinstance(block, dict) and not re.fullmatch(r"\$\{[A-Z0-9_]+\}", str(block.get(key, ""))):
                errors.append(f"model.{key} must be an environment placeholder like ${{MODEL_A_NAME}}, never a literal value.")
                break
    errors += [e["message"] for e in validate(config)["errors"]]
    return errors


async def build_flow(message, history, current, slot, env, presets, validate):
    prefix = f"MODEL_{slot}_"
    if not all(env.get(prefix + part) for part in ("NAME", "BASE", "API")):
        raise ValueError(f"Model slot {slot} is incomplete in .env (needs {prefix}NAME, BASE and API).")
    llm = _llm(ModelCfg(model=env[prefix + "NAME"], api_base_url=env[prefix + "BASE"], api_key=env[prefix + "API"]))

    schema = (ROOT / "flow_template.json").read_text()
    messages = [("system", _system(schema, presets, slot))]
    for item in (history or [])[-6:]:
        messages.append(("user" if item["role"] == "user" else "assistant", item["text"]))
    if current:
        context = f"CURRENT FLOW (edit this):\n{json.dumps(current, indent=1)}\n\nREQUEST:\n{message}"
    else:
        context = f"The canvas is empty. Create a new flow.\n\nREQUEST:\n{message}"
    messages.append(("user", context))

    last_errors: list[str] = []
    for attempt in range(1, MAX_ATTEMPTS + 1):
        reply = _text((await llm.ainvoke(messages)).content)
        try:
            data = _extract(reply)
            config = data["config"]
            if not isinstance(config, dict):
                raise ValueError("'config' must be an object.")
            config.pop("ui", None)
            last_errors = _check(config, presets, (current or {}).get("resources", {}), validate)
        except (ValueError, KeyError, json.JSONDecodeError) as error:
            last_errors = [f"Invalid reply: {error}. Reply with the JSON object only."]
            config = None
        if not last_errors:
            used = sorted({m for a in config["agents"] for m in a.get("mcp", [])}
                          | {m for a in config["agents"] for s in a.get("sub_agents", []) for m in s.get("mcp", [])})
            return {"config": config, "summary": str(data.get("summary", "")).strip(), "mcps": used, "attempts": attempt}
        messages += [("assistant", reply),
                     ("user", "The validator rejected that. Fix every problem and reply with the full JSON object again:\n- "
                      + "\n- ".join(last_errors))]
    raise ValueError("Could not produce a valid flow after several attempts. Last problems: " + "; ".join(last_errors))
