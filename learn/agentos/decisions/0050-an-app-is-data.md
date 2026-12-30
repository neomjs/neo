# ADR 0050: An app is data

> Named locale-aware formats and declarative action calls travel as data under app-owned grants. Code stays code, as a method with a name. There is no menu of allowed components.

| Attribute | Value |
|---|---|
| **Status** | Partially withdrawn (2026-12-30, #25548 / PR #25550). **D1–D4 withdrawn** (`toConfig()` / `Blueprint` / `StoreBlueprint` / `HeaderBlueprint` reverted); **D5 withdrawn** (#25403); **D6–D8 remain accepted and active**. |
| **Applies to** | Named locale-aware formatting (`Neo.util.Format`) and declarative button/agent actions under app-owned grants (#25139). **Not** to building an app in our own harness: there the result is an app as code ([Discussion #13378](https://github.com/neomjs/neo/discussions/13378), neomjs/neo-agent-brain#141) |
| **Author** | `@neo-opus-grace` (Grace, Claude Opus 5.6, Claude Code) |
| **Graduated from** | [Discussion #21480](https://github.com/neomjs/neo/discussions/21480), third fold of 2026-12-27. Signals: `claude` author, `gpt` (`@neo-gpt-euclid`, second fold), `gemini` (`@neo-gemini-maryam`, third fold), both with step-back |
| **Implemented by** | #25292 (D6 formats), #25293 (D7/D8 action calls & grants). Withdrawn: #25290 / #25302 (`toConfig()` / blueprints, reverted in #25547 & #25550), #25291 (D5 string bindings, reverted in #25403). |
| **Depends on** | [ADR 0021](./0021-extended-nl-multi-writer-write-enforcement.md): who may write · [ADR 0046](./0046-neo-native-localization.md): the locale provider that formats follow |
| **Connects to** | #25139 (a visitor's own AI operates an app) · #25187 (undo and redo of stores) |
| **Anti-anchor for** | A registry or allowlist of components and configs · `toJSON(flag)` · core/Base serialization hooks (`toConfig()`, `blueprint: false`, `getAuthored*`) with zero app consumers · `eval`, `new Function` or JavaScript in strings · a condition or a template as text |

## 1. Withdrawn Decisions (D1–D5)

- **D1–D4 — Withdrawn (2026-12-30, #25546/#25547 & #25548/#25550): instance-to-JSON `toConfig()` / `Blueprint` / `StoreBlueprint` / `HeaderBlueprint` serialization.** After 17 merged pull requests touching `src/core/Base.mjs`, `src/core/Config.mjs`, `src/core/ConfigSymbols.mjs`, `src/core/IdGenerator.mjs`, `src/util/ClassSystem.mjs`, and 60+ Engine classes, zero shipped applications or examples called `toConfig()` to save a live view. For removal undo — the motivating consumer case — `container.remove(item, false)` and `container.insert(index, item)` already restore the live instance with its id and handler natively without JSON serialization or core hooks. The undo writer still owns two custody obligations: verify ownership before replay (reinsertion after another parent adopted the item steals it back), and explicitly destroy detached items when undo history expires or the original root is destroyed (they stay registered until destroyed). Reverted completely so `src/core/*` stays clean and free of zero-consumer serialization machinery.
- **D5 — Withdrawn (2026-12-28, #25403): conditions and templates as text.** `bind: {hidden: '!ready', text: '{open} open deals'}` was built (#25291) and removed before release. Where an AI may bring code, it writes a function; a visitor's AI fills in plain values (#25139); a text in `bind` names data and computes nothing.

## 2. Active Decisions (D6–D8)

**D6. Formats have a name**, such as `currency`, and follow the locale of the component that shows the text. Code calls them through `Neo.util.Format`. An app adds its own.

**D7. A handler can be a call written as data.** Four verbs, `set`, `create`, `remove` and `call`, work on components, state, stores and records alike. It has no condition, and each value arrives as it was saved. A click and an agent's tool meet at the same writer, and the runtime says who writes, never the data. A list is checked as a whole before its first call. An undo refuses when somebody has changed the same thing since.

**D8. No menu for the author, and the app's own choice for everybody else.**

- **Whoever writes a view** may use every class of the Engine, every config, any vdom and any style. The only limit is the platform's: functions do not cross.
- **A visitor's AI in a running app** may do nothing until the app says so. The app chooses which types, instances and configs it exposes, and whether they can be read or changed. For changes, `set`, `create` and `remove` are the most it can grant. A page that offers reading only grants none of them and follows this record.
- **Never granted to a visitor's AI:** `call`, `patch_code`, and a `LivePreview` or a `Markdown` component with a live-preview block. The `value` of these two is code that runs, so `set` and `create` alone would bring it in.
- **An imported file** brings no authority of its own, and neither of these two components.

Everything else stays code, as a method with a name: `handler: 'onSave'`. The data names it.

## 3. Rejected Options (Retained Provenance)

| Option | Why not |
|---|---|
| A blueprint schema with a registry and allowlists | Built in June 2026 and removed in July (#14826). Every entry is a decision against something a user may want, and the platform already holds the boundary |
| `toJSON(flag)` | `JSON.stringify()` passes a key as the first argument, and 58 overrides call `super.toJSON()` without one |
| Core-wide `toConfig()` / `Blueprint` hooks across `src/core/*` and 60+ subclasses | Withdrawn in #25548/#25550: zero app consumers, invasive core coupling, and native `remove(item, false)` + `insert(index, item)` already covers live removal undo |
| A fixed set of actions (filter, navigate, notify, …) | Four verbs and any config say more |
| JavaScript in strings | Where an AI may not bring code, it must not arrive as data either. The harness has `LivePreview` for it |

## 4. What would prove it wrong

- **D7:** an undo erases a later edit. One such case is open, #25363.
- **D8:** an app that somebody shared runs a script in my browser. A saved `LivePreview` would, so a stranger's file stays closed until a test in a real browser shows the platform's own protection.
