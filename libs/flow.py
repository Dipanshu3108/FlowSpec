from datetime import datetime
from pathlib import Path
from typing import TypedDict

from langchain_openai.chat_models.base import OpenAIModelNotFoundError

from .config import load_config
from .graph import FlowState, build_graph
from .models import AgentCfg, FlowCfg


class RunResult(TypedDict):
    final: str  # the output agent's reply; with several output agents, the replies that ran, one block each
    finals: dict[str, str]  # reply of every output agent that ran, by agent id
    outputs: dict[str, str]
    trace: list[str]
    history: list[dict]


def render_flow(cfg: FlowCfg, active_agent_id: str | None = None) -> str:
    """Top-down ASCII layers: each layer is a row of boxes, links are drawn between layers,
    and a loop back is drawn on the right. The active agent's name is wrapped in '|| ... ||'.
    Links that cannot be drawn go under 'Other links:'."""
    back = cfg.back_edge_keys()
    seen: set[str] = set()
    post: list[str] = []

    def walk(agent_id: str) -> None:  # reversed post-order over forward edges = topological order
        seen.add(agent_id)
        for edge in cfg.outgoing(agent_id):
            if edge.key not in back and edge.to not in seen:
                walk(edge.to)
        post.append(agent_id)

    for entry in cfg.entry_ids():
        if entry not in seen:
            walk(entry)
    order = post[::-1]
    names = {agent.id: agent.name for agent in cfg.agents}
    level = {entry: 0 for entry in cfg.entry_ids()}  # longest forward path from an entry
    for agent_id in order:
        for edge in cfg.outgoing(agent_id):
            if edge.key not in back:
                level[edge.to] = max(level.get(edge.to, 0), level[agent_id] + 1)
    rows_of = [[a.id for a in cfg.agents if level.get(a.id) == k] for k in range(max(level.values()) + 1)]

    labels = {a: f"|| {names[a]} ||" if a == active_agent_id else names[a] for a in order}
    width = {a: len(labels[a]) + 4 for a in order}
    widths = [sum(width[a] for a in row) + 3 * (len(row) - 1) for row in rows_of]
    widest = max(widths)
    pos: dict[str, tuple[int, int]] = {}  # agent -> (left column, top line)
    for k, row in enumerate(rows_of):
        x = (widest - widths[k]) // 2
        for a in row:
            pos[a] = (x, 6 * k)
            x += width[a] + 3
    center = {a: pos[a][0] + (width[a] - 1) // 2 for a in order}

    # One loop is drawn on the right, from the rightmost box of its layer to the rightmost box above.
    rightmost = {row[-1] for row in rows_of}
    loop = next(
        (e for e in cfg.edges if e.key in back and e.from_ in rightmost and e.to in rightmost),
        None,
    )
    loop_label = " ".join(filter(None, [loop and loop.when, loop and loop.max_visits and f"(max {loop.max_visits})"]))
    loop_col = widest + 2
    canvas_width = loop_col + 4 + len(loop_label) if loop else widest
    canvas = [[" "] * canvas_width for _ in range(6 * (len(rows_of) - 1) + 3)]

    def put(y: int, x: int, text: str) -> None:
        for offset, char in enumerate(text):
            canvas[y][x + offset] = char

    for a in order:
        x, y = pos[a]
        put(y, x, "+" + "-" * (width[a] - 2) + "+")
        put(y + 1, x, f"| {labels[a]} |")
        put(y + 2, x, "+" + "-" * (width[a] - 2) + "+")

    drawn: set[str] = set()
    for k in range(len(rows_of) - 1):  # links between layer k and layer k+1, three lines per gap
        links = [e for e in cfg.edges if e.key not in back and level[e.from_] == k and level[e.to] == k + 1]
        if not links:
            continue
        top = 6 * k + 3
        sources = {e.from_ for e in links}
        targets = {e.to for e in links}
        for a in sources:
            put(top, center[a], "|")
        xs = sorted({center[a] for a in sources | targets})
        if len(xs) > 1:
            put(top + 1, xs[0], "-" * (xs[-1] - xs[0] + 1))
            for x in xs:
                put(top + 1, x, "+")
        else:
            put(top + 1, xs[0], "|")
        for b in targets:
            put(top + 2, center[b], "|")
        for e in links:
            drawn.add(e.key)
            if e.when:
                put(top, center[e.from_] + 2, e.when)

    if loop:
        drawn.add(loop.key)
        source_y, target_y = pos[loop.from_][1] + 1, pos[loop.to][1] + 1
        source_right = pos[loop.from_][0] + width[loop.from_] - 1
        target_right = pos[loop.to][0] + width[loop.to] - 1
        put(source_y, source_right + 1, "-" * (loop_col - source_right - 1) + "+")
        for y in range(target_y + 1, source_y):
            put(y, loop_col, "|")
        put(target_y, target_right + 1, "<" + "-" * (loop_col - target_right - 2) + "+")
        put((source_y + target_y) // 2, loop_col + 2, loop_label)

    lines = ["".join(row).rstrip() for row in canvas]
    others = []
    for edge in cfg.edges:
        if edge.key in drawn:
            continue
        arrow = f"--{edge.when}-->" if edge.when else "-->"
        limit = f" (max {edge.max_visits} visits)" if edge.max_visits else ""
        suffix = " (loop back)" if edge.key in back else ""
        others.append(f"  {names[edge.from_]} {arrow} {names[edge.to]}{limit}{suffix}")
    if others:
        lines += ["", "Other links:", *others]
    return "\n".join(lines)

async def run(
    config_path: str,
    user_input: str,
    output_path: str | Path,
) -> RunResult:
    cfg = load_config(config_path)
    transcript_path = Path(output_path)
    state: FlowState = {
        "user_input": user_input,
        "outputs": {},
        "trace": [],
        "history": [],
        "visits": {},
        "routes": {},
    }
    active: dict[str, AgentCfg | None] = {"agent": None}

    with transcript_path.open("w", encoding="utf-8") as transcript:
        def record(text: str) -> None:
            print(text, flush=True)
            transcript.write(text + "\n")
            transcript.flush()

        record(f"Run started: {datetime.now().astimezone().isoformat(timespec='seconds')}")
        record(f"Prompt:\n{user_input}\n")
        record(f"Flow:\n```text\n{render_flow(cfg)}\n```")

        def on_agent_start(agent: AgentCfg, iteration: int) -> None:
            active["agent"] = agent
            record(f"\nActive agent: {agent.name} (iteration {iteration})")
            record(f"```text\n{render_flow(cfg, agent.id)}\n```")

        graph = await build_graph(cfg, on_agent_start=on_agent_start, log=record)

        try:
            async for update in graph.astream(
                state,
                stream_mode="updates",
                config={"recursion_limit": cfg.flow.max_steps + 10},
            ):
                for agent_id, delta in update.items():
                    output = delta["outputs"][agent_id]
                    entry = delta["history"][0]
                    state["outputs"].update(delta["outputs"])
                    state["trace"] += delta["trace"]
                    state["history"] += delta["history"]
                    state["visits"].update(delta.get("visits", {}))
                    state["routes"].update(delta.get("routes", {}))
                    record(
                        f"\n===== {agent_id} ({cfg.agent(agent_id).name}) "
                        f"iteration {entry['iteration']} =====\n{output}"
                    )
                    if entry["route"]:
                        note = " (max_visits reached)" if entry.get("limit_reached") else ""
                        record(f"Route: {entry['route']} -> {entry['target']}{note}")
        except OpenAIModelNotFoundError as error:
            agent = active["agent"]
            agent_label = f"{agent.id} ({agent.name})" if agent is not None else "an unknown agent"
            model_name = (
                agent.model.model
                if agent is not None and agent.model is not None
                else "the configured model"
            )
            message = (
                f"Model API returned HTTP 404 for {agent_label} using "
                f"{model_name!r}. Check that this model name exists for the "
                "provider and that its API base URL points to the correct "
                "chat-completions endpoint."
            )
            record(f"\nERROR: {message}")
            raise RuntimeError(message) from error
        except Exception as error:
            record(f"\nERROR: {error}")
            raise

        finals = {a: state["outputs"][a] for a in cfg.output_ids() if a in state["outputs"]}
        if not finals:
            raise RuntimeError("The flow finished but no output agent ran")
        final = (
            next(iter(finals.values()))
            if len(finals) == 1
            else "\n\n".join(f"## {cfg.agent(a).name}\n{text}" for a, text in finals.items())
        )
        result: RunResult = {
            "final": final,
            "finals": finals,
            "outputs": state["outputs"],
            "trace": state["trace"],
            "history": state["history"],
        }
        record(f"\nRun completed. Transcript saved to: {transcript_path}")
        return result
