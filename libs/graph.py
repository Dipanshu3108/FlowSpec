import operator
import re
from collections import Counter, defaultdict
from typing import Annotated, Callable, TypedDict

from .models import AgentCfg, FlowCfg, ModelCfg, SubAgentCfg, TEMPLATE_REF
from .skills import mcp_skills, select_skills, with_skills


ROUTE_LINE = re.compile(r"ROUTE:\s*([A-Za-z_][\w-]*)\.?")


def _merge(left: dict, right: dict) -> dict:
    return {**left, **right}


class FlowState(TypedDict):
    user_input: str
    outputs: Annotated[dict[str, str], _merge]
    trace: Annotated[list[str], operator.add]
    history: Annotated[list[dict], operator.add]
    visits: Annotated[dict[str, int], _merge]
    routes: Annotated[dict[str, str], _merge]


def render_input(template: str, state: FlowState) -> str:
    def substitute(match: re.Match[str]) -> str:
        key = match.group(1)
        if key == "user_input":
            return state["user_input"]
        return state["outputs"].get(key.split(".")[0], "")

    return TEMPLATE_REF.sub(substitute, template)


def parse_route(text: str, agent_id: str, labels: list[str]) -> str:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    match = ROUTE_LINE.fullmatch(lines[-1]) if lines else None
    if match is None or match.group(1) not in labels:
        expected = " | ".join(labels)
        raise RuntimeError(
            f"{agent_id}: last line must be 'ROUTE: <{expected}>', got {text[-200:]!r}"
        )
    return match.group(1)


def _text(content) -> str:
    if isinstance(content, list):
        return "".join(block.get("text", "") for block in content if isinstance(block, dict))
    return content


def _needs_responses_api(exc: Exception) -> bool:
    text = str(exc).lower()
    return "/v1/responses" in text and "chat/completions" in text


def _llm(model_cfg: ModelCfg):
    """Chat model from url/key/name only. `api` in the model config pins "chat" or "responses";
    unset, it starts on /v1/chat/completions and switches to /v1/responses if the provider
    says the model needs it (the switch sticks for the rest of the run)."""
    from langchain_openai import ChatOpenAI

    class _Model(ChatOpenAI):
        def _generate(self, *a, **kw):
            try:
                return super()._generate(*a, **kw)
            except Exception as e:
                if self.use_responses_api is not None or not _needs_responses_api(e):
                    raise
                self.use_responses_api = True
                return super()._generate(*a, **kw)

        async def _agenerate(self, *a, **kw):
            try:
                return await super()._agenerate(*a, **kw)
            except Exception as e:
                if self.use_responses_api is not None or not _needs_responses_api(e):
                    raise
                self.use_responses_api = True
                return await super()._agenerate(*a, **kw)

        def _stream(self, *a, **kw):
            try:
                yield from super()._stream(*a, **kw)
            except Exception as e:
                if self.use_responses_api is not None or not _needs_responses_api(e):
                    raise
                self.use_responses_api = True
                yield from super()._stream(*a, **kw)

        async def _astream(self, *a, **kw):
            try:
                async for c in super()._astream(*a, **kw):
                    yield c
            except Exception as e:
                if self.use_responses_api is not None or not _needs_responses_api(e):
                    raise
                self.use_responses_api = True
                async for c in super()._astream(*a, **kw):
                    yield c

    # reasoning_effort is deliberately not sent.
    return _Model(
        model=model_cfg.model,
        base_url=model_cfg.api_base_url,
        api_key=model_cfg.api_key,
        use_responses_api={"chat": False, "responses": True}.get(model_cfg.api or ""),
    )


def _select_tools(mcp: list[str], allowed: list[str] | None, tools_by_server: dict[str, list]) -> list:
    tools = [tool for server in mcp for tool in tools_by_server.get(server, [])]
    if allowed is not None:
        keep = set(allowed)
        tools = [tool for tool in tools if tool.name in keep]
    return tools


def _sub_agent_tool(
    sub: SubAgentCfg,
    master_id: str,
    cfg: FlowCfg,
    tools_by_server: dict[str, list],
    skills_by_server: dict[str, dict],
    log: Callable[[str], None],
):
    from langchain.agents import create_agent
    from langchain_core.tools import StructuredTool

    model_cfg = sub.model or cfg.defaults.model
    skills = select_skills(sub.id, sub.skills, sub.mcp, skills_by_server)
    prompt, skill_tools = with_skills(sub.instruction, skills, sub.id, log)
    agent = create_agent(
        _llm(model_cfg),
        tools=_select_tools(sub.mcp, sub.tools, tools_by_server) + skill_tools,
        system_prompt=prompt,
    )

    async def run_sub(request: str) -> str:
        log(f"  [{master_id}] -> {sub.id}: {request}")
        result = await agent.ainvoke({"messages": [{"role": "user", "content": request}]})
        text = _text(result["messages"][-1].content)
        log(f"  [{master_id}] <- {sub.id}: {text}")
        return text

    return StructuredTool.from_function(
        coroutine=run_sub,
        name=sub.id,
        description=sub.description or sub.name,
    )


def make_node(
    agent_cfg: AgentCfg,
    cfg: FlowCfg,
    tools_by_server: dict[str, list],
    skills_by_server: dict[str, dict],
    on_agent_start: Callable[[AgentCfg, int], None] | None,
    log: Callable[[str], None],
):
    from langchain.agents import create_agent

    model_cfg = agent_cfg.model or cfg.defaults.model
    sub_tools = [
        _sub_agent_tool(sub, agent_cfg.id, cfg, tools_by_server, skills_by_server, log)
        for sub in agent_cfg.sub_agents
    ]
    tools = _select_tools(agent_cfg.mcp, agent_cfg.tools, tools_by_server) + sub_tools
    skills = select_skills(agent_cfg.id, agent_cfg.skills, agent_cfg.mcp, skills_by_server)
    prompt, skill_tools = with_skills(agent_cfg.instruction, skills, agent_cfg.id, log)
    agent = create_agent(_llm(model_cfg), tools=tools + skill_tools, system_prompt=prompt)

    outgoing = cfg.outgoing(agent_cfg.id)
    by_label = {edge.when: edge for edge in outgoing if edge.when}

    async def node(state: FlowState) -> dict:
        # shortcut: parallel branches can overshoot max_steps by their fan-out width, upgrade: reserve steps per superstep
        if len(state["history"]) >= cfg.flow.max_steps:
            raise RuntimeError(
                f"{agent_cfg.id}: flow stopped, reached max_steps={cfg.flow.max_steps}"
            )
        iteration = 1 + sum(1 for item in state["history"] if item["agent"] == agent_cfg.id)
        if on_agent_start is not None:
            on_agent_start(agent_cfg, iteration)

        prompt = render_input(agent_cfg.input, state)
        result = await agent.ainvoke({"messages": [{"role": "user", "content": prompt}]})
        text = _text(result["messages"][-1].content)

        record = {
            "agent": agent_cfg.id,
            "iteration": iteration,
            "output": text,
            "route": None,
            "target": None,
        }
        update: dict = {"outputs": {agent_cfg.id: text}, "trace": [agent_cfg.id], "history": [record]}

        if agent_cfg.routes:
            label = parse_route(text, agent_cfg.id, agent_cfg.routes)
            edge = by_label[label]
            target = edge.to
            if edge.max_visits is not None:
                count = state["visits"].get(edge.key, 0)
                if count < edge.max_visits:
                    update["visits"] = {edge.key: count + 1}
                else:
                    target = edge.on_limit
                    record["limit_reached"] = True
            record.update(route=label, target=target)
            update["routes"] = {agent_cfg.id: target}
        return update

    return node


def _router(agent_id: str):
    def route(state: FlowState) -> str:
        return state["routes"][agent_id]

    return route


async def load_tools(cfg: FlowCfg) -> tuple[dict[str, list], dict[str, dict]]:
    """Return tools and skills grouped by MCP resource name for resources used by agents."""
    from langchain_mcp_adapters.client import MultiServerMCPClient

    used = sorted(
        {resource for agent in cfg.agents for resource in agent.mcp}
        | {resource for agent in cfg.agents for sub in agent.sub_agents for resource in sub.mcp}
    )
    if not used:
        return {}, {}
    client = MultiServerMCPClient({
        name: {
            "url": cfg.resources[name].url,
            "transport": "streamable_http",
            "headers": cfg.resources[name].headers,
        }
        for name in used
    })
    tools = {name: await client.get_tools(server_name=name) for name in used}
    owners = [owner for agent in cfg.agents for owner in (agent, *agent.sub_agents)]
    with_skill = sorted({name for owner in owners if owner.skills for name in owner.mcp})
    return tools, {name: await mcp_skills(client, name) for name in with_skill}


async def build_graph(
    cfg: FlowCfg,
    on_agent_start: Callable[[AgentCfg, int], None] | None = None,
    log: Callable[[str], None] | None = None,
):
    from langgraph.graph import END, START, StateGraph

    log = log or (lambda text: None)
    tools_by_server, skills_by_server = await load_tools(cfg)
    back = cfg.back_edge_keys()
    forward_in = Counter(edge.to for edge in cfg.edges if edge.key not in back)
    routed = {agent.id for agent in cfg.agents if agent.routes}

    graph = StateGraph(FlowState)
    for agent in cfg.agents:
        graph.add_node(agent.id, make_node(agent, cfg, tools_by_server, skills_by_server, on_agent_start, log))

    for entry in cfg.entry_ids():
        graph.add_edge(START, entry)

    # A merge waits for all its forward predecessors (LangGraph list-form edge = join).
    joins: dict[str, list[str]] = defaultdict(list)
    for edge in cfg.edges:
        if edge.from_ in routed:
            continue
        if edge.key not in back and forward_in[edge.to] > 1:
            joins[edge.to].append(edge.from_)
        else:
            graph.add_edge(edge.from_, edge.to)
    for target, sources in joins.items():
        graph.add_edge(sources, target)

    for agent_id in routed:
        targets = list(dict.fromkeys(edge.to for edge in cfg.outgoing(agent_id)))
        graph.add_conditional_edges(agent_id, _router(agent_id), targets)

    for output in cfg.output_ids():
        graph.add_edge(output, END)
    return graph.compile()
