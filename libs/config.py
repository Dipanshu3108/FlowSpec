import json
import os
import re
from typing import Any

from .models import FlowCfg


ENV_REF = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}")


def _resolve_env(obj: Any) -> Any:
    if isinstance(obj, str):
        def substitute(match: re.Match[str]) -> str:
            value = os.environ.get(match.group(1))
            if value is None:
                raise ValueError(
                    f"Environment variable '{match.group(1)}' is not set"
                )
            return value

        return ENV_REF.sub(substitute, obj)
    if isinstance(obj, dict):
        return {key: _resolve_env(value) for key, value in obj.items()}
    if isinstance(obj, list):
        return [_resolve_env(value) for value in obj]
    return obj


def upgrade(raw: dict) -> dict:
    """Convert per-agent 'next' lists (old files) into a top-level 'edges' list."""
    if not any("next" in agent for agent in raw.get("agents", [])):
        return raw
    if "edges" in raw:
        raise ValueError("Use either agent 'next' lists or a top-level 'edges' list, not both")

    agents = []
    edges = []
    for agent in raw["agents"]:
        agent = dict(agent)
        for target in agent.pop("next", []):
            edges.append({"from": agent["id"], "to": target})
        agents.append(agent)
    return {**raw, "agents": agents, "edges": edges}


def load_config(path: str) -> FlowCfg:
    with open(path, encoding="utf-8") as config_file:
        raw = json.load(config_file)
    return FlowCfg.model_validate(_resolve_env(upgrade(raw)))
