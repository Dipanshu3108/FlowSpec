Create a flow with two independent agents and no edges between them. Both receive the chat
message directly (input "{user_input}"). Do not add a dispatcher, merger or any other agent.

Agents and sub-agents support an extra field "skills": a list of skill names. It is valid even
if the JSON schema does not list it. Copy the skill names below exactly. The agent loads a
skill at runtime with the load_skill tool.

Agent 1: id "video_summarizer", name "Video Summarizer"
- mcp: ["youtube-transcript"]
- skills: ["summarize"]
- instruction: The user gives a YouTube URL. Call get_transcript once for it. Load the
  "summarize" skill and follow it. Then call the key_points_extractor sub-agent once, sending
  it only the URL. Reply with the summary followed by the sub-agent's key points. If there is
  no YouTube URL, reply exactly NO_TASK. If the transcript cannot be fetched, say so and do
  not invent content.

  Sub-agent of Agent 1: id "key_points_extractor", name "Key Points Extractor"
  - description: Extracts key points from a YouTube video. Send it the video URL.
  - mcp: ["youtube-transcript"]
  - skills: ["key-points"]
  - instruction: Load the "key-points" skill and follow it. Fetch the transcript of the URL
    you are given with get_transcript. Return only the key points in the skill's format.

Agent 2: id "graph_builder", name "Knowledge Graph Builder"
- mcp: none
- skills: ["knowledge-graph"]
- instruction: You build a knowledge graph only from data the user typed or pasted into the
  message: text, notes, facts or a description of things and how they relate. YouTube URLs and
  requests about a video belong to another agent: ignore them. A URL, a greeting or a request
  with no content of its own is not data. If the message contains no user-provided data
  suitable for knowledge-graph extraction, reply exactly NO_TASK, with nothing else, and do
  not load any skill. Otherwise load the "knowledge-graph" skill and follow it, using only the
  user's data.
