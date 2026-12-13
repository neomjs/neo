---
seoTitle: "Hand It to Your Agent: One-Command Neo.mjs Setup & Neural Link Quickstart"
seoDescription: "Scaffold a Neo.mjs workspace with npx neo-app, connect Claude Code, Codex, or a standalone MCP client to neo-neural-link, and inspect or mutate a live running app."
---
# Hand It to Your Agent: One-Command Setup & Neural Link Quickstart

If you use **Claude Code** or **OpenAI Codex**, you do not need to wire up MCP servers or workspace instructions manually to give your agent live access to a Neo.mjs application.

The published `npx neo-app` starter generates an agent-ready workspace in one command—including `AGENTS.md`, `CLAUDE.md`, project skills, and project-scoped MCP configurations (`.mcp.json` for Claude Code and `.codex/config.toml` for Codex) pre-wired to the standalone **`neo-neural-link`** server. Coding agents on other harnesses can connect to the same bridge through the standalone MCP-client route below.

```mermaid
flowchart TD
    Operator["Human Operator"] -->|"1. npx neo-app@latest"| Workspace["Generated Workspace<br/>(.mcp.json / .codex/config.toml)"]
    Operator -->|"2. npm run server-start"| App["Running Neo.mjs App<br/>(App Worker in Browser)"]
    Agent["Coding Agent or MCP Client"] <-->|"3. stdio MCP"| Link["neo-neural-link<br/>(Standalone MCP Server)"]
    Link <-->|"4. WebSocket Bridge<br/>(Read -> Change -> Restore)"| App```mermaid
flowchart TD
    Operator["Human Operator"] -->|"1. npx neo-app@latest"| Workspace["Generated Workspace<br/>(.mcp.json / .codex/config.toml)"]
    Operator -->|"2. npm run server-start"| App["Running Neo.mjs App<br/>(App Worker in Browser)"]
    Agent["Coding Agent or MCP Client"] <-->|"3. stdio MCP"| Link["neo-neural-link<br/>(Standalone MCP Server)"]
    Link <-->|"4. WebSocket Bridge<br/>(Read -> Change -> Restore)"| App
```

---

## 1. Scaffold an Agent-Ready Workspace

In an empty directory, run the published workspace generator:

```bash
npx neo-app@latest
```

Accept the default prompts (for example, workspace name `workspace` and app name `MyApp`). In `neo-app@14.2.0` and later, the generator creates:

* **`AGENTS.md` and `CLAUDE.md`:** Workspace instructions tailored to your generated Neo.mjs project.
* **Project Skills (`.agents/skills/` and `.claude/skills/`):** Built-in workflows including `neo-app-authoring`, `neural-link`, `context-recovery`, and `upstream-skill-feedback`.
* **Project MCP Configurations (`.mcp.json` and `.codex/config.toml`):** Pre-configured to launch the standalone `neo-neural-link` package over `stdio` (`npx -y neo-neural-link`).
* **Development Bridge Enabled (`useAiClient: "development"`):** Configured in `neo-config.json` so your running development app automatically connects to the Neural Link bridge.

> **Important:** Only `neo-neural-link` is configured by default in `.mcp.json` and `.codex/config.toml`. Separate Agent OS MCP servers such as `neo-mjs-knowledge-base` and `neo-mjs-memory-core` live in the Agent OS tooling repositories and are not enabled by default in `npx neo-app`.
---

## 2. Start the Development App

Move into your generated workspace and start the local development server:

```bash
cd workspace
npm run server-start
```

If you pass `--no-open --port 8080`, open `http://localhost:8080/apps/myapp/` manually in Chrome or Chromium. Confirm that the default application renders visibly (`"Welcome to your new Neo.mjs App."`) so the Neo.mjs App Worker initializes and registers with the Neural Link bridge.

---

## 3. Connect Your Coding Agent or MCP Client

You can connect to the running application either through a coding agent harness that discovers project MCP configurations or via a standalone MCP client.

### Option A: Coding Agent Harness (Claude Code / Codex)

1. Open the generated `workspace` directory in **Claude Code** (`claude`) or **Codex** (`codex`).
2. When prompted by your harness, approve the project-scoped MCP server configuration (`.mcp.json` in Claude Code or `.codex/config.toml` in Codex) so the agent can start `npx -y neo-neural-link`.
3. Verify the server is active (for example, `claude mcp get neural-link` in Claude Code) before running your first live inspection. *(Note: Native harness auto-discovery was verified in Claude Code for `.mcp.json`; Codex `.codex/config.toml` discovery uses the same generated `npx -y neo-neural-link` entry.)*

### Option B: Standalone MCP Client (CLI / Inspector)

If your agent harness does not auto-discover `.mcp.json` or `.codex/config.toml`—or if you want to verify the bridge directly from the terminal—launch `npx -y neo-neural-link` through a standalone MCP client such as `@modelcontextprotocol/inspector`:

```bash
npx -y @modelcontextprotocol/inspector --cli npx -y neo-neural-link --method tools/list
```
---

## 4. First Live Verification Loop (Read -> Mutate -> Restore)

Once your coding agent or MCP client is connected to the running browser tab, execute a non-destructive round-trip against the live component tree:

1. **Locate the welcome component (`query_component`):**
   Query mounted components (`{"selector": {}}`) to find the `Neo.component.Base` instance rendering the welcome text (for example, `id: "neo-component-1"`).
2. **Read its current text (`get_instance_properties`):**
   Call `get_instance_properties` with `{"id": "neo-component-1", "properties": ["text"]}` and confirm it returns `"Welcome to your new Neo.mjs App."`.
3. **Mutate the property live in memory (`set_instance_properties`):**
   Call `set_instance_properties` with `{"id": "neo-component-1", "properties": {"text": "Neural Link Cold Walk Verified"}}`. Look at your open browser tab—the text updates immediately without a page reload.
4. **Restore and reload:**
   Call `set_instance_properties` again to restore `"Welcome to your new Neo.mjs App."`, then reload the browser tab (`Ctrl+R` / `F5`). Because Neural Link mutates live worker instances in memory, the original text renders cleanly and your source file on disk (`apps/myapp/view/Viewport.mjs`) remains completely untouched.

---

## 5. Documentation Discovery & Deeper Agent OS Tooling

* **Public Agent Documentation Index (`llms.txt`):** External coding agents without local knowledge-base MCP servers can discover the full learning base and API surface at [`https://neomjs.com/llms.txt`](https://neomjs.com/llms.txt) (or fetch raw Markdown directly via `/raw/learn/...`).
* **Engine-Hosted Agent Guides:** Continue through [`Neural Link`](./NeuralLink.md), [`Core Agent Skills`](./CoreSkills.md), [`Progressive Disclosure Skills`](./ProgressiveDisclosureSkills.md), [`Fleet Manager Architecture`](./FleetManagerArchitecture.md), and [`Running the Fleet Cockpit`](./RunningTheFleetCockpit.md) in `learn/agentos/` inside [`neomjs/neo`](https://github.com/neomjs/neo).
* **Full Agent OS & Multi-Seat Fleet Infrastructure:** Teams configuring persistent memory cores, knowledge-base MCP servers, dream pipelines, and multi-agent fleet orchestration can explore the separate [`neomjs/neo-agent-brain`](https://github.com/neomjs/neo-agent-brain) repository.
