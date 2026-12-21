import re
from collections import defaultdict
from typing import Optional, Union

from pydantic import BaseModel, ConfigDict, Field, model_validator


TEMPLATE_REF = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*(?:\.output)?)\}")


class ModelCfg(BaseModel):
    model: str
    api_base_url: str
    api_key: str
    reasoning_effort: Optional[str] = None  # unused by the runtime
    api: Optional[str] = None  # "chat" | "responses" | None (auto)


class ResourceCfg(BaseModel):
    url: str
    headers: dict[str, str] = Field(default_factory=dict)


class SubAgentCfg(BaseModel):
    """Called by its master as a tool. Not a graph node."""

    id: str
    name: str
    description: str = ""
    instruction: str
    model: Optional[ModelCfg] = None
    mcp: list[str] = Field(default_factory=list)
    tools: Optional[list[str]] = None
    skills: list[str] = Field(default_factory=list)


class AgentCfg(BaseModel):
    id: str
    name: str
    description: str = ""
    instruction: str
    model: Optional[ModelCfg] = None
    mcp: list[str] = Field(default_factory=list)
    tools: Optional[list[str]] = None
    skills: list[str] = Field(default_factory=list)
    input: str = "{user_input}"
    routes: list[str] = Field(default_factory=list)
    sub_agents: list[SubAgentCfg] = Field(default_factory=list)


class EdgeCfg(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    from_: str = Field(alias="from")
    to: str
    when: Optional[str] = None
    max_visits: Optional[int] = Field(default=None, gt=0)
    on_limit: Optional[str] = None

    @property
    def key(self) -> str:
        return f"{self.from_}->{self.to}|{self.when or ''}"


class Defaults(BaseModel):
    model: Optional[ModelCfg] = None


class FlowSettings(BaseModel):
    entry: Optional[Union[str, list[str]]] = None  # one agent id or several; inferred when omitted
    output: Optional[Union[str, list[str]]] = None
    max_steps: int = Field(default=25, gt=0)


def _reachable(start: str, adjacency: dict[str, list[str]]) -> set[str]:
    """Nodes reachable from start by following at least one edge."""
    seen: set[str] = set()
    stack = list(adjacency.get(start, []))
    while stack:
        node = stack.pop()
        if node not in seen:
            seen.add(node)
            stack.extend(adjacency.get(node, []))
    return seen


class FlowCfg(BaseModel):
    resources: dict[str, ResourceCfg] = Field(default_factory=dict)
    defaults: Defaults = Field(default_factory=Defaults)
    flow: FlowSettings = Field(default_factory=FlowSettings)
    agents: list[AgentCfg]
    edges: list[EdgeCfg] = Field(default_factory=list)

    @model_validator(mode="after")
    def _validate_graph(self) -> "FlowCfg":
        if not self.agents:
            raise ValueError("At least one agent is required")
        ids = [agent.id for agent in self.agents]
        if len(ids) != len(set(ids)):
            raise ValueError("Duplicate agent ids")
        id_set = set(ids)

        sub_ids = [sub.id for agent in self.agents for sub in agent.sub_agents]
        if len(sub_ids) != len(set(sub_ids)) or id_set & set(sub_ids):
            raise ValueError("Sub-agent ids must be unique and must not reuse agent ids")

        for agent in self.agents:
            if len(agent.routes) != len(set(agent.routes)):
                raise ValueError(f"{agent.id}: duplicate route labels")
            owners = [(agent.id, agent.model, agent.mcp)] + [
                (sub.id, sub.model, sub.mcp) for sub in agent.sub_agents
            ]
            for owner, model, mcp in owners:
                if model is None and self.defaults.model is None:
                    raise ValueError(f"{owner}: no model and no defaults.model")
                for resource in mcp:
                    if resource not in self.resources:
                        raise ValueError(f"{owner}: unknown MCP resource '{resource}'")

        keys = [edge.key for edge in self.edges]
        if len(keys) != len(set(keys)):
            raise ValueError("Duplicate edge")
        for edge in self.edges:
            if edge.from_ not in id_set or edge.to not in id_set:
                raise ValueError(f"Edge {edge.from_} -> {edge.to}: unknown agent")
            if edge.from_ == edge.to:
                raise ValueError(f"{edge.from_}: self-edges are not allowed")
            if (edge.max_visits is None) != (edge.on_limit is None):
                raise ValueError(f"{edge.from_} -> {edge.to}: max_visits and on_limit go together")
            if edge.max_visits is not None and edge.when is None:
                raise ValueError(f"{edge.from_} -> {edge.to}: max_visits needs 'when'")

        for agent in self.agents:
            outs = self.outgoing(agent.id)
            labels = [edge.when for edge in outs]
            if agent.routes:
                if None in labels:
                    raise ValueError(f"{agent.id}: every outgoing edge of a routed agent needs 'when'")
                if sorted(labels) != sorted(agent.routes):
                    raise ValueError(
                        f"{agent.id}: routes {agent.routes} must match edge 'when' labels {labels}"
                    )
            elif any(labels):
                raise ValueError(f"{agent.id}: edge has 'when' but agent declares no routes")

        for edge in self.edges:
            if edge.on_limit is None:
                continue
            limit_edges = [e for e in self.outgoing(edge.from_) if e.to == edge.on_limit]
            if not limit_edges or edge.on_limit == edge.to:
                raise ValueError(
                    f"{edge.from_}: on_limit '{edge.on_limit}' must be another target of this agent"
                )
            if limit_edges[0].max_visits is not None:
                raise ValueError(f"{edge.from_}: on_limit target edge must not be bounded")

        entries = self.entry_ids()
        outputs = self.output_ids()
        for agent_id in entries + outputs:
            if agent_id not in id_set:
                raise ValueError(f"flow.entry/flow.output: unknown agent '{agent_id}'")
        incoming = {edge.to for edge in self.edges}
        for entry in entries:
            if entry in incoming:
                raise ValueError(f"{entry}: an entry agent must have no incoming edges")

        outgoing = {agent_id: [e.to for e in self.outgoing(agent_id)] for agent_id in ids}
        sinks = {agent_id for agent_id in ids if not outgoing[agent_id]}
        if sinks != set(outputs):
            raise ValueError(
                f"The output agents must be exactly the agents with no outgoing edges: "
                f"outputs {sorted(set(outputs))}, agents with no outgoing edges {sorted(sinks)}"
            )

        unbounded = {
            agent_id: [e.to for e in self.outgoing(agent_id) if e.max_visits is None]
            for agent_id in ids
        }
        for agent_id in ids:
            if agent_id in _reachable(agent_id, unbounded):
                raise ValueError(f"{agent_id}: cycle without max_visits")

        reached = set(entries)
        for entry in entries:
            reached |= _reachable(entry, outgoing)
        unreachable = id_set - reached
        if unreachable:
            raise ValueError(f"Unreachable agents: {sorted(unreachable)}")

        reverse: dict[str, list[str]] = defaultdict(list)
        for edge in self.edges:
            reverse[edge.to].append(edge.from_)
        can_finish = set(outputs)
        for output in outputs:
            can_finish |= _reachable(output, reverse)
        if id_set - can_finish:
            raise ValueError("Some agents cannot reach an output")

        back = self.back_edge_keys()
        for node in ids:
            forward_in = [e for e in self.edges if e.to == node and e.key not in back]
            if len(forward_in) > 1 and any(e.when for e in forward_in):
                raise ValueError(
                    f"{node}: a conditional branch cannot feed a merge; "
                    "make the branches unconditional or merge them in a later agent"
                )

        for agent in self.agents:
            for reference in TEMPLATE_REF.findall(agent.input):
                name = reference.split(".")[0]
                if name == "user_input":
                    continue
                if name not in id_set:
                    raise ValueError(f"{agent.id}: input references unknown agent '{name}'")
                if name == agent.id:
                    raise ValueError(f"{agent.id}: input references its own output")
                if name in _reachable(agent.id, reverse):
                    continue
                if name in _reachable(agent.id, outgoing) and agent.id in _reachable(name, outgoing):
                    continue
                raise ValueError(
                    f"{agent.id}: input references '{name}', which is neither upstream nor in a loop with it"
                )
        return self

    def agent(self, agent_id: str) -> AgentCfg:
        return next(agent for agent in self.agents if agent.id == agent_id)

    def outgoing(self, agent_id: str) -> list[EdgeCfg]:
        return [edge for edge in self.edges if edge.from_ == agent_id]

    def entry_ids(self) -> list[str]:
        """Agents the user input goes to. All of them start in parallel."""
        if self.flow.entry:
            return [self.flow.entry] if isinstance(self.flow.entry, str) else list(self.flow.entry)
        incoming = {edge.to for edge in self.edges}
        starts = [agent.id for agent in self.agents if agent.id not in incoming]
        if not starts:
            raise ValueError("Set flow.entry: no agent without incoming edges")
        return starts

    def output_ids(self) -> list[str]:
        """Agents whose replies are the result of the run. Each must be an agent with no outgoing edges."""
        if self.flow.output:
            return [self.flow.output] if isinstance(self.flow.output, str) else list(self.flow.output)
        sinks = [agent.id for agent in self.agents if not self.outgoing(agent.id)]
        if not sinks:
            raise ValueError("Set flow.output: no agent without outgoing edges")
        return sinks

    def back_edge_keys(self) -> set[str]:
        """Edges that close a cycle when walking depth-first from the entry."""
        back: set[str] = set()
        state: dict[str, int] = {}  # 1 = on the walk, 2 = finished

        def walk(agent_id: str) -> None:
            state[agent_id] = 1
            for edge in self.outgoing(agent_id):
                if state.get(edge.to) == 1:
                    back.add(edge.key)
                elif edge.to not in state:
                    walk(edge.to)
            state[agent_id] = 2

        for entry in self.entry_ids():
            if entry not in state:
                walk(entry)
        return back
