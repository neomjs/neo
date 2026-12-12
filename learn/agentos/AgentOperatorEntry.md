---
seoTitle: "Hand It to Your Agent: One-Command Neo.mjs Setup & Neural Link Quickstart"
seoDescription: "Scaffold a Neo.mjs workspace with npx neo-app, connect Claude Code, Codex, or a standalone MCP client to neo-neural-link, and inspect or mutate a live running app."
---
# Hand It to Your Agent: One-Command Setup & Neural Link Quickstart

If you run a coding agent such as **Claude Code**, **OpenAI Codex**, or **Gemini / Antigravity**, you do not need to wire up MCP servers or agent instructions manually to give it live access to a Neo.mjs application.

The published `npx neo-app` starter generates a complete, agent-ready workspace in one command—including `AGENTS.md`, `CLAUDE.md`, project skills, and MCP configurations pre-wired to the standalone **`neo-neural-link`** server.

---

## 1. Scaffold an Agent-Ready Workspace

In an empty directory, run the published workspace generator:

```bash
npx neo-app@latest