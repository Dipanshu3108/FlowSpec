# YouTube Transcript Local MCP

Local FastMCP server that fetches transcript text from a YouTube URL and returns it in Markdown format.

## Requirements

Install dependencies:

```powershell
.\.venv\Scripts\python.exe -m pip install -r .\LocalMCPs\yt_transcript\requirements.txt
```

Or directly:

```powershell
.\.venv\Scripts\python.exe -m pip install "mcp>=1.24.0,<2.0.0" "youtube-transcript-api==1.2.6"
```

FastMCP comes from the official `mcp` SDK. Its version is constrained to
`mcp<2` because `langchain-mcp-adapters` requires MCP 1.x.

## Tool

- **Name:** `get_transcript`
- **Required input:** `url` (YouTube video URL)
- **Optional input:** `language` (defaults to `"en"`)
- **Auth:** none (no bearer token/API key required)

## Skills

Published as MCP resources `skill://<name>/SKILL.md`, one per folder in `skills/`:

- `summarize`: a short, faithful summary.
- `key-points`: key points, facts and action items.

An agent uses them with `"mcp": ["youtube"], "skills": ["summarize", "key-points"]`.

## Run manually

```powershell
.\.venv\Scripts\python.exe .\LocalMCPs\yt_transcript\server.py
```
