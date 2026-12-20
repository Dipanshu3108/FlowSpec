import asyncio
from pathlib import Path

from dotenv import load_dotenv

from libs import run


PROJECT_ROOT = Path(__file__).resolve().parent
CONFIG_PATH = PROJECT_ROOT / "SampleFlows" / "agent_v1.json"
OUTPUT_PATH = PROJECT_ROOT / "RUNs/agent_run_001_v1.txt"
USER_INPUT = """Create a concise, source-backed briefing about how urban tree canopy
can reduce heat exposure in cities. Find practical strategies that a city could
pilot, and distinguish well-supported findings from uncertainties. Dont serach more than 5 sources.

This is also an MCP smoke test: the research agent should fetch a source and
echo the test message through the everything server, the analyst should search
existing memory without changing it, and the final agent should include the
current time returned by the time server."""


async def main() -> None:
    load_dotenv(PROJECT_ROOT / ".env")
    result = await run(str(CONFIG_PATH), USER_INPUT, OUTPUT_PATH)
    print("\n===== FINAL =====\n" + result["final"])
    print(f"\nFull run transcript saved to: {OUTPUT_PATH}")


if __name__ == "__main__":
    asyncio.run(main())
