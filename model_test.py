import asyncio
from pathlib import Path

from dotenv import load_dotenv
from langchain_openai import ChatOpenAI
from openai import APIConnectionError, APIError, APIStatusError

from libs.config import load_config
from libs.models import FlowCfg


PROJECT_ROOT = Path(__file__).resolve().parent
CONFIG_PATH = PROJECT_ROOT / "SampleFlows" / "agent_v3.json"
TEST_PROMPT = "Reply with exactly: MODEL_OK"


def model_targets(cfg: FlowCfg):
    """Yield (label, model) for every agent and sub-agent."""
    for agent in cfg.agents:
        yield agent.id, agent.model or cfg.defaults.model
        for sub in agent.sub_agents:
            yield sub.id, sub.model or cfg.defaults.model


async def test_agent_model(label: str, model_cfg) -> bool:
    if model_cfg is None:
        raise ValueError(f"{label} has no model configured")

    print(f"\nTesting {label} with model {model_cfg.model!r}...")
    model = ChatOpenAI(
        model=model_cfg.model,
        base_url=model_cfg.api_base_url,
        api_key=model_cfg.api_key,
        timeout=30,
        max_retries=0,
    )

    try:
        response = await model.ainvoke(TEST_PROMPT)
    except APIStatusError as error:
        print(f"FAILED: HTTP {error.status_code} ({type(error).__name__})")
        if error.status_code == 404:
            print(
                "Check the model/deployment name and API base URL for this agent."
            )
        return False
    except APIConnectionError as error:
        print(f"FAILED: Could not connect ({type(error).__name__})")
        print("Check that the API base URL is reachable.")
        return False
    except APIError as error:
        print(f"FAILED: API error ({type(error).__name__})")
        return False

    print("PASSED: model API returned a response")
    print(f"Response: {response.content}")
    return True


async def main() -> None:
    load_dotenv(PROJECT_ROOT / ".env")
    cfg = load_config(str(CONFIG_PATH))
    failures = 0

    for label, model_cfg in model_targets(cfg):
        if not await test_agent_model(label, model_cfg):
            failures += 1

    if failures:
        raise SystemExit(f"{failures} model test(s) failed")
    print("\nAll configured agent models passed.")


if __name__ == "__main__":
    asyncio.run(main())