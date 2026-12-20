# FlowSpec

## Short Description

FlowSpec is a config-driven framework and visual development studio for building, validating, and running multi-agent AI workflows. It turns JSON-defined agent graphs into executable LangGraph applications with parallel agents, merge points, conditional routing, bounded loops, sub-agents, MCP tools, and streaming execution.

## About the Project

FlowSpec enables developers to describe complex AI workflows declaratively instead of hard-coding graph behavior in Python. Each agent can use a different OpenAI-compatible model, system instruction, input template, MCP tool server, and nested sub-agent.

The project includes a JSON configuration pipeline, graph validation engine, LangGraph runtime, transcript and run-result system, and a browser-based drag-and-drop Flow Studio. It is designed for workflows that require branching, fan-out and fan-in execution, review-and-revision loops, and tool-enabled agent collaboration.

## Key Features

- JSON-based configuration for agents, edges, routes, models, tools, entry points, outputs, and execution limits
- Arbitrary multi-agent graph support instead of a linear agent chain
- Parallel fan-out and merge/join behavior
- Conditional routing with clear `ROUTE: <label>` responses
- Configurable bounded loops with review and limit-routing logic
- Nested sub-agents exposed as tools to master agents
- MCP integration for external tools and resources
- Graph validation for duplicate IDs, unreachable agents, invalid routes, loops, merges, and template references
- OpenAI-compatible model configuration through environment variables
- Per-agent model and MCP server selection
- Mermaid graph rendering and detailed run transcripts
- Drag-and-drop visual workflow builder
- FastAPI run API and streaming WebSocket execution
- Saved flows and execution history in the Flow Studio

## Frameworks and Technologies

- **Language:** Python 3.12
- **Agent Orchestration:** LangGraph
- **AI and Agent Framework:** LangChain
- **LLM Integration:** LangChain OpenAI and OpenAI-compatible chat endpoints
- **Data and Validation:** Pydantic
- **Tool Integration:** Model Context Protocol (MCP), `langchain-mcp-adapters`
- **Backend:** FastAPI, Uvicorn
- **Frontend:** React 19, Vite
- **Graph Editor:** `@xyflow/react`
- **Configuration:** JSON, python-dotenv
- **Graph Visualization:** Mermaid

## Technical Highlights

- Converts legacy per-agent `next` configurations into a modern top-level edge list
- Validates agent graphs before execution
- Automatically identifies entry agents, output agents, back edges, and merge nodes
- Builds fan-in barriers so merge agents run only after all required branches complete
- Enforces visit limits and global step limits to prevent unbounded agent loops
- Supports multiple entry and output agents
- Records agent outputs, routes, visit history, traces, and sub-agent tool calls
- Provides a visual canvas that translates nodes and edges into executable JSON configurations

## Example Workflow

The included `SampleFlows/agent_v3.json` demonstrates a complete research and review workflow:

1. A researcher retrieves sources through an MCP fetch tool.
2. Policy and climate analysts process the research in parallel.
3. A writer combines both analyses into a briefing.
4. A reviewer can approve the draft or route it back for revision.
5. Revision cycles are bounded and automatically forwarded to the editor when the limit is reached.
6. A fact-checker sub-agent can verify individual policy claims.
7. The editor produces the final polished output and retrieves the current timestamp through MCP.

## Resume Summary

Developed FlowSpec, a config-driven multi-agent orchestration framework and visual workflow studio. Implemented arbitrary graph execution with LangGraph and LangChain, including fan-out/fan-in workflows, conditional routing, bounded loops, nested sub-agents, MCP tool integration, Pydantic-based graph validation, streaming FastAPI execution, and a React flow-builder interface.

## Resume Bullet Points

- Built a declarative multi-agent workflow framework using Python, LangGraph, LangChain, and Pydantic.
- Designed graph validation and execution logic for branching, merge points, conditional routing, bounded loops, and sub-agent tools.
- Integrated OpenAI-compatible LLM endpoints and MCP resources for retrieval, memory, time, and external tool access.
- Developed a React and `@xyflow/react` drag-and-drop interface for creating, inspecting, saving, and running agent workflows.
- Created a FastAPI backend with streaming execution and transcript generation for debugging and inspecting agent runs.
- Implemented backward-compatible JSON configuration migration and environment-based model credential resolution.

## Website Description

FlowSpec is an open, config-driven platform for designing and running multi-agent AI workflows. With a visual React editor and LangGraph-powered Python runtime, it supports parallel agents, conditional routing, review loops, tool-enabled sub-agents, MCP integrations, graph validation, and real-time execution.

## Project Category

AI Agents, Generative AI, Agentic Workflows, Developer Tools, LangGraph Applications, Workflow Automation

## Tech Stack Tags

`Python` `LangGraph` `LangChain` `Pydantic` `FastAPI` `React` `Vite` `MCP` `OpenAI-Compatible APIs` `AI Agents` `Workflow Automation`

## Link

https://github.com/Dipanshu3108/FlowSpec 