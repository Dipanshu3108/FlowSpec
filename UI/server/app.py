"""Flow Studio backend. Thin layer over libs/: it never re-implements flow rules.

- validation  -> libs.config.upgrade + libs.models.FlowCfg
- execution   -> libs.config.load_config + libs.graph.build_graph (live callbacks)
"""
import asyncio
import json
import os
import re
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from dotenv import dotenv_values, load_dotenv  # noqa: E402
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect  # noqa: E402
from fastapi.responses import FileResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402
from pydantic import ValidationError  # noqa: E402

from libs.config import ENV_REF, load_config, upgrade  # noqa: E402
from libs.graph import build_graph  # noqa: E402
from libs.models import FlowCfg  # noqa: E402

from UI.server.builder import build_flow  # noqa: E402

UI_DIR = ROOT / "UI"
FLOWS_DIR = UI_DIR / "flows"
RUNS_DIR = UI_DIR / "runs"
DIST_DIR = UI_DIR / "web" / "dist"
FLOWS_DIR.mkdir(exist_ok=True)
RUNS_DIR.mkdir(exist_ok=True)

load_dotenv(ROOT / ".env")

app = FastAPI(title="Flow Studio")

SAFE_NAME = re.compile(r"^[A-Za-z0-9_\- ]{1,60}$")
SUB_LOG = re.compile(r"^\s+\[([^\]]+)\] (->|<-) (\S+?): ?(.*)$", re.S)


# ---------- helpers ----------

def _env_names() -> dict[str, str | None]:
    """Variable names from .env and the process environment. Values are never returned,
    except the (non-secret) model name used as a label."""
    merged = {**dotenv_values(ROOT / ".env"), **os.environ}
    return merged


def _walk_env_refs(obj, found: set[str]) -> None:
    if isinstance(obj, str):
        found.update(ENV_REF.findall(obj))
    elif isinstance(obj, dict):
        for value in obj.values():
            _walk_env_refs(value, found)
    elif isinstance(obj, list):
        for value in obj:
            _walk_env_refs(value, found)


def _strip_ui(config: dict) -> dict:
    return {key: value for key, value in config.items() if key != "ui"}


def _ids(config: dict) -> list[str]:
    ids = []
    for agent in config.get("agents", []):
        ids.append(agent.get("id", ""))
        ids += [sub.get("id", "") for sub in agent.get("sub_agents", [])]
    return [i for i in ids if i]


def _attribute(message: str, ids: list[str]) -> str | None:
    """Best-effort: which node does a libs validation message talk about."""
    first = re.match(r"^\s*([A-Za-z_][\w-]*)\s*:", message)
    if first and first.group(1) in ids:
        return first.group(1)
    for node_id in sorted(ids, key=len, reverse=True):
        if re.search(rf"(?<![\w-]){re.escape(node_id)}(?![\w-])", message):
            return node_id
    return None


def validate_config(config: dict) -> dict:
    config = _strip_ui(config)
    ids = _ids(config)
    errors: list[dict] = []
    try:
        FlowCfg.model_validate(upgrade(config))
    except ValidationError as error:
        for item in error.errors():
            if item["type"] == "value_error":
                message = str(item["ctx"]["error"]) if item.get("ctx") else item["msg"]
            else:
                message = f"{'.'.join(str(p) for p in item['loc'])}: {item['msg']}"
            errors.append({"message": message, "node": _attribute(message, ids)})
    except ValueError as error:
        errors.append({"message": str(error), "node": _attribute(str(error), ids)})

    refs: set[str] = set()
    _walk_env_refs(config, refs)
    env = _env_names()
    missing = sorted(name for name in refs if not env.get(name))
    return {"ok": not errors and not missing, "errors": errors, "missing_env": missing}


# ---------- REST ----------

@app.get("/api/env")
def api_env():
    env = _env_names()
    slots = []
    for key in sorted(env):
        match = re.fullmatch(r"MODEL_([A-Z0-9]+)_NAME", key)
        if not match:
            continue
        slot = match.group(1)
        slots.append({
            "slot": slot,
            "label": env.get(key) or "",
            "complete": all(env.get(f"MODEL_{slot}_{part}") for part in ("BASE", "API")),
        })
    return {"slots": slots, "env_file": (ROOT / ".env").exists()}


@app.get("/api/presets")
def api_presets():
    """MCP presets: the servers in servers.json, served by mcp-proxy on port 3001."""
    path = ROOT / "servers.json"
    names = list(json.loads(path.read_text()).get("mcpServers", {})) if path.exists() else []
    return {"presets": [{"name": n, "url": f"http://127.0.0.1:3001/servers/{n}/mcp"} for n in names]}


@app.post("/api/validate")
def api_validate(config: dict):
    return validate_config(config)


@app.post("/api/builder")
async def api_builder(body: dict):
    """Builder agent: description (+ current flow) -> validated flow config."""
    presets = api_presets()["presets"]
    try:
        return await build_flow(
            body["message"], body.get("history"), body.get("config"), body.get("slot") or "A",
            _env_names(), presets, validate_config,
        )
    except ValueError as error:
        raise HTTPException(422, str(error))
    except Exception as error:
        message = str(error) or error.__class__.__name__
        if "404" in message:
            message += " The model endpoint was not found: check the slot's deployment name and base URL (Azure: .../openai/v1/)."
        raise HTTPException(502, message)


@app.get("/api/flows")
def api_flows():
    saved = sorted(FLOWS_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    samples = sorted(ROOT.glob("agent_v*.json"))
    return {
        "saved": [p.stem for p in saved],
        "samples": [p.name for p in samples],
    }


def _flow_path(name: str) -> Path:
    if not SAFE_NAME.match(name):
        raise HTTPException(400, "Use letters, numbers, spaces, - and _ in the name")
    return FLOWS_DIR / f"{name}.json"


@app.get("/api/flows/{name}")
def api_flow_get(name: str):
    path = _flow_path(name)
    if not path.exists():
        raise HTTPException(404, "Flow not found")
    return json.loads(path.read_text())


@app.put("/api/flows/{name}")
def api_flow_put(name: str, config: dict):
    _flow_path(name).write_text(json.dumps(config, indent=2) + "\n")
    return {"saved": name}


@app.delete("/api/flows/{name}")
def api_flow_delete(name: str):
    path = _flow_path(name)
    if path.exists():
        path.unlink()
    return {"deleted": name}


@app.get("/api/samples/{name}")
def api_sample(name: str):
    path = ROOT / name
    if not re.fullmatch(r"agent_v[\w-]*\.json", name) or not path.exists():
        raise HTTPException(404, "Sample not found")
    # `upgrade` converts the legacy per-agent `next` lists into top-level edges.
    return upgrade(json.loads(path.read_text()))


# ---------- execution ----------

@app.websocket("/ws/run")
async def ws_run(ws: WebSocket):
    await ws.accept()
    task: asyncio.Task | None = None
    queue: asyncio.Queue = asyncio.Queue()

    async def pump():
        while True:
            event = await queue.get()
            await ws.send_json(event)
            if event["type"] in ("done", "error", "stopped"):
                return

    async def execute(config: dict, user_input: str):
        emit = queue.put_nowait
        started: dict[str, float] = {}
        try:
            check = validate_config(config)
            if not check["ok"]:
                parts = [e["message"] for e in check["errors"]]
                if check["missing_env"]:
                    parts.append("Missing environment variables: " + ", ".join(check["missing_env"]))
                raise RuntimeError("; ".join(parts))

            stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
            config_path = RUNS_DIR / f"{stamp}.json"
            config_path.write_text(json.dumps(_strip_ui(config), indent=2))
            cfg = load_config(str(config_path))
            transcript = (RUNS_DIR / f"{stamp}.log").open("w", encoding="utf-8")

            def on_agent_start(agent, iteration: int) -> None:
                started[agent.id] = time.monotonic()
                emit({"type": "agent_start", "id": agent.id, "iteration": iteration})
                transcript.write(f"\nActive agent: {agent.name} (iteration {iteration})\n")

            def log(text: str) -> None:
                transcript.write(text + "\n")
                match = SUB_LOG.match(text)
                if match:
                    master, arrow, sub, body = match.groups()
                    emit({
                        "type": "sub_start" if arrow == "->" else "sub_done",
                        "master": master, "id": sub, "text": body,
                    })

            graph = await build_graph(cfg, on_agent_start=on_agent_start, log=log)
            state = {"user_input": user_input, "outputs": {}, "trace": [],
                     "history": [], "visits": {}, "routes": {}}
            async for update in graph.astream(
                state, stream_mode="updates",
                config={"recursion_limit": cfg.flow.max_steps + 10},
            ):
                for agent_id, delta in update.items():
                    entry = delta["history"][0]
                    state["outputs"].update(delta["outputs"])
                    transcript.write(f"\n===== {agent_id} =====\n{delta['outputs'][agent_id]}\n")
                    emit({
                        "type": "agent_done", "id": agent_id,
                        "iteration": entry["iteration"],
                        "output": delta["outputs"][agent_id],
                        "route": entry["route"], "target": entry["target"],
                        "limit_reached": bool(entry.get("limit_reached")),
                        "seconds": round(time.monotonic() - started.get(agent_id, time.monotonic()), 1),
                    })
            finals = {a: state["outputs"][a] for a in cfg.output_ids() if a in state["outputs"]}
            if not finals:
                raise RuntimeError("The flow finished but no output agent ran")
            emit({"type": "done", "finals": finals, "final": next(iter(finals.values()))})
        except asyncio.CancelledError:
            emit({"type": "stopped"})
            raise
        except Exception as error:  # surfaced to the chat; details are in the .log file
            message = str(error) or error.__class__.__name__
            if "404" in message:
                message += (" — the model endpoint was not found. Check the model/deployment name and that the "
                            "base URL is the full chat-completions root (Azure: .../openai/v1/).")
            emit({"type": "error", "message": message})

    try:
        while True:
            message = await ws.receive_json()
            if message.get("type") == "run" and (task is None or task.done()):
                queue = asyncio.Queue()
                asyncio.create_task(pump())
                task = asyncio.create_task(execute(message["config"], message["input"]))
            elif message.get("type") == "stop" and task and not task.done():
                task.cancel()
    except WebSocketDisconnect:
        if task and not task.done():
            task.cancel()


# ---------- static frontend (after `npm run build`) ----------

if DIST_DIR.exists():
    app.mount("/assets", StaticFiles(directory=DIST_DIR / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        target = DIST_DIR / path
        return FileResponse(target if path and target.is_file() else DIST_DIR / "index.html")
