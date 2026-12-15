# Kimi Code turn-presence hook

This directory is empty since the Agent OS split: the turn-presence hook adapter moved out of the
Engine together with the rest of the received Brain implementation
([#17791](https://github.com/neomjs/neo/pull/17791), `c623b2f63c`), which also retired the
`ai/mcp/server/memory-core` helper the hook script imported. The Engine keeps this README so the
stale install pointer in older seats resolves to an explanation instead of a 404.

## Where the adapter lives now

The Brain checkout (`neomjs/neo-agent-brain`) owns the adapter end to end:

- `ai/scripts/lifecycle/hooks/kimi-code/turnPresenceHook.mjs` — the hook script.
- `ai/scripts/lifecycle/hooks/kimi-code/turn-presence.example.toml` — the five
  `~/.kimi-code/config.toml` blocks the install step used to link to.
- `ai/services/fleet/generateKimiSeatConfig.mjs` — generates a Kimi seat's config.

Follow that checkout's own
[`learn/agentos/Hooks.md`](https://github.com/neomjs/neo-agent-brain/blob/main/learn/agentos/Hooks.md)
for the current install and event contract; the Engine snapshot below describes the contract as it
was when the adapter lived here.

## Event contract (historical)

| Kimi event | Turn-presence action | Terminal state |
|---|---|---|
| `UserPromptSubmit` | `start` | — |
| `PostToolUse` | `progress` | — |
| `Stop` | `terminal` | `completed` |
| `StopFailure` | `terminal` | `aborted` |
| `Interrupt` | `terminal` | `aborted` |

Source contract: [Kimi Code Hooks](https://www.kimi.com/code/docs/en/kimi-code-cli/customization/hooks.html).
