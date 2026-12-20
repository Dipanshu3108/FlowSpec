from __future__ import annotations

import inspect
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from mcp.server.fastmcp import FastMCP
from youtube_transcript_api import YouTubeTranscriptApi

mcp = FastMCP(
    name="YouTube Transcript MCP",
    instructions=(
        "Fetches a YouTube video's transcript from a public URL and returns it in "
        "Markdown format. No bearer token or API key is required."
    ),
)


def _extract_video_id(url: str) -> str:
    parsed = urlparse(url.strip())
    host = parsed.netloc.lower()

    if "youtu.be" in host:
        video_id = parsed.path.lstrip("/")
    elif "youtube.com" in host:
        if parsed.path == "/watch":
            video_id = parse_qs(parsed.query).get("v", [""])[0]
        elif parsed.path.startswith("/shorts/"):
            video_id = parsed.path.split("/shorts/", 1)[1].split("/", 1)[0]
        elif parsed.path.startswith("/embed/"):
            video_id = parsed.path.split("/embed/", 1)[1].split("/", 1)[0]
        else:
            video_id = ""
    else:
        video_id = ""

    if not video_id:
        raise ValueError("Invalid YouTube URL. Provide a standard YouTube video URL.")
    return video_id


@mcp.tool(
    description=(
        "Return the full transcript as Markdown for a YouTube video URL. "
        "Language defaults to English ('en')."
    )
)
def get_transcript(url: str, language: str = "en") -> str:
    """Fetch transcript text from a YouTube URL and return Markdown."""
    video_id = _extract_video_id(url)
    segments = YouTubeTranscriptApi().fetch(video_id, languages=[language])
    transcript_text = " ".join(segment.text.strip() for segment in segments if segment.text.strip())

    if not transcript_text:
        raise ValueError("Transcript is empty for the provided video URL.")

    return (
        f"# YouTube Transcript\n\n"
        f"- **URL:** {url}\n"
        f"- **Language:** {language}\n\n"
        f"## Transcript\n\n"
        f"{transcript_text}"
    )


def _publish_skills() -> None:
    """Serve each skills/<name>/SKILL.md as the resource skill://<name>/SKILL.md."""
    for path in sorted((Path(__file__).parent / "skills").glob("*/SKILL.md")):
        name = path.parent.name
        description = path.read_text(encoding="utf-8").split("description:", 1)[1].split("\n", 1)[0].strip()

        def read(path: Path = path) -> str:
            return path.read_text(encoding="utf-8")

        # FastMCP treats any parameter as a URI template, so hide the bound default.
        read.__signature__ = inspect.Signature()
        mcp.resource(f"skill://{name}/SKILL.md", name=name, description=description, mime_type="text/markdown")(read)


_publish_skills()


if __name__ == "__main__":
    mcp.run()
