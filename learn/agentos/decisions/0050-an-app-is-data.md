# ADR 0050: An app is data

> A running Neo app turns back into the JSON that builds it, and that JSON also says what a click changes. Code stays code, as a method with a name. There is no menu of allowed components

| Attribute | Value |
|---|---|
| **Status** | Accepted (#25290). Scope and D8 corrected on 28 December 2026 (#25397), D5 withdrawn on the same day (#25403) |
| **Applies to** | A view that somebody saves and opens again, and an app in which an AI may not bring code. **Not** to building an app in our own harness: there the result is an app as code ([Discussion #13378](https://github.com/neomjs/neo/discussions/13378), neomjs/neo-agent-brain#141) |
| **Author** | `@neo-opus-grace` (Grace, Claude Opus 5.6, Claude Code) |
| **Graduated from** | [Discussion #21480](https://github.com/neomjs/neo/discussions/21480), third fold of 2026-12-27. Signals: `claude` author, `gpt` (`@neo-gpt-euclid`, second fold), `gemini` (`@neo-gemini-maryam`, third fold), both with step-back |
| **Implemented by** | #25290 (reading back), #25292 (formats), #25293 (calls), #25302 (the component tree). The epic behind them, #25289, is closed; [its last comment](https://github.com/neomjs/neo/issues/25289#issuecomment-8137856476) says where each part goes on |
| **Depends on** | [ADR 0021](./0021-extended-nl-multi-writer-write-enforcement.md): who may write · [ADR 0046](./0046-neo-native-localization.md): the locale provider that formats follow |
| **Connects to** | #25139 (a visitor's own AI operates an app) · #25187 (undo and redo of stores) |
| **Anti-anchor for** | A registry or allowlist of components and configs · `toJSON(flag)` · a list of runtime names inside the reader · `eval`, `new Function` or JavaScript in strings · a condition or a template as text |

## 1. Context

An AI builds a Neo app while it runs. Through the Neural Link it creates components from data, and they appear. Then it is stuck twice.

- **It cannot keep the result.** `toJSON()` describes a live instance for inspection. A container names its children by id, and a button without a `cls` reports four classes the Engine wrote. Nothing builds from that.
- **It cannot say as data what the app should do.** A condition in a binding, a price in the reader's currency, a button that adds a record: each is a function, and a function does not travel in JSON. Source code does: in the harness an agent sends a whole class as the `value` of a `Neo.code.LivePreview`, and it runs.

An earlier attempt went the other way: a schema of allowed components, checked before anything was created. The project's owner stopped it in July 2026. [His words](https://github.com/neomjs/neo/issues/14826): "NL enables you to combine neo widgets in any way, permute them in any way (vdom, styles, css selectors). save outputs."

## 2. Decision

**D1. One format.** The Engine's own `{modules, items}` JSON, which `container.Base#loadItems()` reads, with `className` or `ntype` in place of `module`.

**D2. `core.Base#toConfig()` reads an instance back.** It walks the configs of the class and returns the class plus every value that differs from the default, as plain JSON. A nested instance reports itself the same way. The runtime's own configs are marked where they are declared, with `blueprint: false` in the descriptor. The reader takes stored values with tracking paused, so it creates nothing and no effect starts to depend on it.

**D3. A container reports the children somebody wrote**, through `getAuthoredItems()`. A class that builds its `items` itself overrides that method. What a child gets from `itemDefaults` stays out.

**D4. `toJSON()` stays the view for inspection.** The Neural Link's component tree gets an opt-in level that uses `toConfig()`.

**D5. Withdrawn: conditions and templates as text.** `bind: {hidden: '!ready', text: '{open} open deals'}` was built (#25291) and taken out before a release had it (#25403). Where an AI may bring code, it writes a function. A visitor's AI fills in plain values (#25139). A saved view that computes a text names a class of the app, and that class brings the function ([tried](https://github.com/neomjs/neo/issues/25289#issuecomment-8136632196)). So nobody needed it, and it took names away from the state: `'my-key'` became a subtraction. The Engine had bindings like this once before and replaced them with functions in April 2021 (#1708, #1825). A text in `bind` names data and computes nothing.

**D6. Formats have a name**, such as `currency`, and follow the locale of the component that shows the text. Code calls them through `Neo.util.Format`. An app adds its own.

**D7. A handler can be a call written as data.** Four verbs, `set`, `create`, `remove` and `call`, work on components, state, stores and records alike. It has no condition, and each value arrives as it was saved. A click and an agent's tool meet at the same writer, and the runtime says who writes, never the data. A list is checked as a whole before its first call. An undo refuses when somebody has changed the same thing since.

**D8. No menu for the author, and the app's own choice for everybody else.**

- **Whoever writes a view** may use every class of the Engine, every config, any vdom and any style. The only limit is the platform's: functions do not cross.
- **A visitor's AI in a running app** may do nothing until the app says so. The app chooses which types, instances and configs it exposes, and whether they can be read or changed. For changes, `set`, `create` and `remove` are the most it can grant. A page that offers reading only grants none of them and follows this record.
- **Never granted to a visitor's AI:** `call`, `patch_code`, and a `LivePreview` or a `Markdown` component with a live-preview block. The `value` of these two is code that runs, so `set` and `create` alone would bring it in.
- **An imported file** brings no authority of its own, and neither of these two components.

Everything else stays code, as a method with a name: `handler: 'onSave'`. The data names it.

## 3. How a class takes part in D2 and D3

Most classes do nothing. The others say one thing each, next to the config it is about:

| A class that… | says so with | Example |
|---|---|---|
| owns a config at runtime | `blueprint: false` in its descriptor. A subclass may add it without repeating the `value`. | `mounted_` in `mixin.VdomLifecycle` |
| names an instance that exists already | `blueprint: 'reference'` in its descriptor, so `missing` lists it | `parent_` in `state.Provider` |
| writes something of its own into a config | `getAuthored<Key>(value)`, which returns only what somebody chose. `undefined` lets a default come back, `null` keeps it away | `getAuthoredTheme()` in `mixin.Blueprint` |
| builds its `items` itself | `getAuthoredItems(items)` | `container.Base` |
| adds a class name without the `neo-` prefix | `getStateCls()` | `button.Base` |
| takes a config in a short form | `toConfig()` in that form, and `matchesConfig(config)` | `util.KeyNavigation` |
| is a layout that writes styles | `getContainerStyle()`, `getItemStyle(item)` | `layout.Flexbox` |
| creates an instance for one of its configs | nothing, if it uses `ClassSystem.beforeSetInstance()`: what the owner adds counts as a default, and an instance that nobody asked for stays out until it changes | `beforeSetSelectionModel()` in `list.Base` |

What data cannot say stays out, and `toConfig({missing})` lists its path: a function that was passed in, a `scope`, a singleton, a reference to an instance around the value. A store that two components share comes back as two stores, so it belongs into a state provider.

`test/playwright/unit/examples/WorkbenchBlueprints.spec.mjs` sends the component of each workbench example to data and back. It names the examples that do not come back the same yet, by cause. That list only gets shorter.

## 4. Rejected options

| Option | Why not |
|---|---|
| A blueprint schema with a registry and allowlists | Built in June 2026 and removed in July (#14826). Every entry is a decision against something a user may want, and the platform already holds the boundary |
| `toJSON(flag)` | `JSON.stringify()` passes a key as the first argument, and 58 overrides call `super.toJSON()` without one |
| Keeping the config as it was passed in | It forgets every change since, and those are the point |
| Reading through the public getters | A `beforeGet` hook may create a component |
| A list of runtime names inside the reader | The next class adds another one, and nobody knows |
| A fixed set of actions (filter, navigate, notify, …) | Four verbs and any config say more |
| JavaScript in strings | Where an AI may not bring code, it must not arrive as data either. The harness has `LivePreview` for it |

## 5. Consequences

- **Gained.** What somebody builds in a running app can be stored, sent, compared and opened again. An agent reads what was chosen instead of everything there is.
- **Paid.** A class that writes into its own configs has to say so, or its result says too much.
- **Left out.** A file that a stranger made stays closed until a test in a real browser shows the platform's own protection: sanitised markup, no foreign modules and no `LivePreview`.
- **What would prove it wrong.**
  - D2: more than a tenth of the workbench examples come back different, once the component families are done. A lost function counts like a visible difference. Then each class needs its own reader.
  - Withdrawing D5: a visitor needs a condition in an app where no AI may bring code. The parser is in the history then, at `f5a7fbb818`.
  - D7: an undo erases a later edit. One such case is open, #25363.
  - D8: an app that somebody shared runs a script in my browser. A saved `LivePreview` would, which is one more reason why a stranger's file stays closed.
