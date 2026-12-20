"""Skills: instructions an agent loads only when it needs them.

A skill is a SKILL.md, either LocalSkills/<name>/SKILL.md or an MCP resource
skill://<name>/SKILL.md served by one of the agent's MCP servers.
"""
import re
from pathlib import Path
from typing import Callable, NamedTuple

import yaml


LOCAL_DIR = Path(__file__).resolve().parents[1] / "LocalSkills"
MCP_URI = re.compile(r"skill://([^/]+)/SKILL\.md")
FRONTMATTER = re.compile(r"\A---\r?\n(.*?)\r?\n---\r?\n", re.DOTALL)


class Skill(NamedTuple):
    name: str
    description: str
    text: str


def local_skill(name: str) -> Skill | None:
    path = LOCAL_DIR / name / "SKILL.md"
    if not path.is_file():
        return None
    text = path.read_text(encoding="utf-8-sig")
    header = FRONTMATTER.match(text)
    meta = yaml.safe_load(header.group(1)) if header else None
    description = (meta or {}).get("description")
    if not description:
        raise ValueError(f"{path}: needs a 'description' in its --- frontmatter")
    return Skill(name, str(description), text)


async def mcp_skills(client, server: str) -> dict[str, Skill]:
    """All skills one MCP server publishes. Empty if it has no resources."""
    skills = {}
    async with client.session(server, auto_initialize=False) as session:
        if (await session.initialize()).capabilities.resources is None:
            return skills
        cursor = None
        while True:
            page = await session.list_resources(cursor=cursor)
            for resource in page.resources:
                match = MCP_URI.fullmatch(str(resource.uri))
                if match:
                    contents = (await session.read_resource(resource.uri)).contents
                    text = "".join(getattr(item, "text", "") for item in contents)
                    skills[match.group(1)] = Skill(match.group(1), resource.description or "", text)
            cursor = page.nextCursor
            if not cursor:
                return skills


def select_skills(owner: str, names: list[str], servers: list[str], by_server: dict) -> list[Skill]:
    selected = []
    for name in names:
        found = {server: by_server[server][name] for server in servers if name in by_server.get(server, {})}
        local = local_skill(name)
        if local:
            found["LocalSkills"] = local
        if not found:
            raise ValueError(f"{owner}: skill '{name}' is not in LocalSkills/ or on its MCP servers {servers}")
        if len(found) > 1:
            raise ValueError(f"{owner}: skill '{name}' is defined more than once: {sorted(found)}")
        selected.extend(found.values())
    return selected


def with_skills(instruction: str, skills: list[Skill], owner: str, log: Callable[[str], None]):
    """Return (system prompt, extra tools) for an agent that has these skills."""
    if not skills:
        return instruction, []
    from langchain_core.tools import StructuredTool

    by_name = {skill.name: skill for skill in skills}

    async def load_skill(name: str) -> str:
        log(f"  [{owner}] load skill: {name}")
        if name not in by_name:
            return f"Unknown skill '{name}'. Available: {', '.join(by_name)}"
        return by_name[name].text

    listing = "\n".join(f"- {skill.name}: {skill.description}" for skill in skills)
    prompt = (
        f"{instruction}\n\nYou have these skills. Before doing a task a skill covers, "
        f"call load_skill with its name and follow what it returns.\n{listing}"
    )
    tool = StructuredTool.from_function(
        coroutine=load_skill, name="load_skill", description="Return the full instructions of a skill."
    )
    return prompt, [tool]
