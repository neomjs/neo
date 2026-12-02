# A workspace-owned light and dark theme

A developer can create a paired theme in a generated app, change the shape of its buttons, and keep an edited grid record in place while switching schemes. The two workspaces below used the same application and browser interactions.

| Installed Engine | Theme copied | Button radius before → after | Focus edge, light → dark |
| --- | --- | --- | --- |
| Registry `neo.mjs@14.1.0` | `theme-neo` | 8px → 9999px | Blue → blue |
| Package built from [`561daeff2e`](https://github.com/neomjs/neo/commit/561daeff2e98d6ee1c90453767a9cf411e94cf46) | `theme-emmy` | 2px/14px alternating corners → 9999px | Dark amber → gold |

Both workspaces were generated with published `neo-app@14.1.0`. Both installed Engine directories were regular package directories. Chrome 158 at 1100 × 680 booted each untouched starter before the sample was mounted. For each before/after pair, F2 edited record 102 and Enter committed `Beacon edit`. Light → dark → light retained the value, modified corner, selected cell, and the same focused Status input. The button action was invoked without a pointer focus transfer to isolate the repaint. The browser loaded the workspace's generated sheets and observed no page exceptions or unsuccessful resource requests other than the unneeded favicon.

### Compare one change at a time

| | Inherited | After editing the local hook |
| --- | --- | --- |
| Released base, light | ![Default light buttons](evidence/published/inherited-light.png) | ![Rounded light buttons](evidence/published/custom-light.png) |
| Released base, dark | ![Default dark buttons](evidence/published/inherited-dark.png) | ![Rounded dark buttons](evidence/published/custom-dark.png) |
| Amber Thread, light | ![Pattern-cut light buttons](evidence/candidate/inherited-light.png) | ![Rounded light buttons on chalk](evidence/candidate/custom-light.png) |
| Amber Thread, dark | ![Pattern-cut dark buttons](evidence/candidate/inherited-dark.png) | ![Rounded dark buttons on indigo](evidence/candidate/custom-dark.png) |

Compare across the columns of one row to see the effect of the local radius. The theme-switcher and Show toast buttons change shape while the field edges and grid retain theirs. The blue corner marks the edited cell in Amber Thread. Each capture has its actual computed values and stylesheet request paths in the adjacent JSON.

### Switch before committing the edit

The second check leaves the F2 editor open on record 102 and selects the word `unfinished` in the draft `Beacon unfinished`. Switching to Dark and back to Light retained the same input element, keyboard focus, draft, selected row and text range (7–17) on both packages. Escape restored `Beacon` without a modified marker. This verifies the edit was still cancellable after both repaints.

| Workspace | Dark | Light again |
| --- | --- | --- |
| Released base | ![Draft selected in the open editor in Dark](evidence/published/open-editor-dark.png) | ![The same selected draft in Light](evidence/published/open-editor-light.png) |
| Amber Thread | ![Draft selected in the indigo editor](evidence/candidate/open-editor-dark.png) | ![The same draft selected on chalk](evidence/candidate/open-editor-light.png) |

### Reproduce in a new directory

Set `PROOF` to the absolute path of this directory and `ROOT` to an empty working directory. The receipt used Node 25.9.0, npm 11.21.1 and installed Google Chrome. npm warned that two CSS dependencies declared other Node versions. Their builds completed.

```sh
cd "$ROOT"
npx --yes neo-app@14.1.0 -w published -n ThreadDesk -t all -u no -v no -s false --no-agent
cd published
npm run create-theme -- --base theme-neo --name theme-thread-desk --noquestions
npm run copy-examples
npm run build-themes -- -n -e dev -t all
npm run server-start -- --port 23131 --no-open
```

In a second terminal, check the untouched app, then mount the editing example in that same generated app. The two fixture files import the workspace's copied specimen and register the two custom classes beside the stock controls. Use the generated disposable workspace for these copies.

```sh
cd "$ROOT/published"
node "$PROOF/verify.mjs" "$PWD" http://localhost:23131 "$ROOT/results/published" starter
cp "$PROOF/fixture/app.mjs" "$PROOF/fixture/neo-config.json" apps/threaddesk/
node "$PROOF/verify.mjs" "$PWD" http://localhost:23131 "$ROOT/results/published" inherited 8px
```

Edit `resources/css/theme-thread-desk/button/Base.css` in the workspace. Inside its existing paired selector, add or replace the button radius declaration with the following line. Keep the other declarations.

```css
--neo-button-border-radius: var(--neo-radius-full);
```

```sh
npm run build-themes -- -n -e dev -t theme-thread-desk
node "$PROOF/verify.mjs" "$PWD" http://localhost:23131 "$ROOT/results/published" custom
node "$PROOF/verify-open-editor.mjs" "$PWD" http://localhost:23131 "$ROOT/results/published"
```

### Repeat with the pinned Amber Thread candidate

Use a second workspace and a tarball from the named commit. This reproduces the consumer's installed files without linking a developer checkout. The registry release and this candidate both have package version 14.1.0. Their source and package integrity distinguish them.

```sh
cd "$ROOT"
mkdir engine-source
gh api repos/neomjs/neo/tarball/561daeff2e98d6ee1c90453767a9cf411e94cf46 |
    tar -xf - --strip-components=1 -C engine-source
(cd engine-source && node buildScripts/util/npmIgnoreComposition.mjs compose &&
    npm pack --ignore-scripts --pack-destination "$ROOT")
npx --yes neo-app@14.1.0 -w candidate -n ThreadDesk -t all -u no -v no -s false --no-agent
cd candidate
npm install --save-exact ../neo.mjs-14.1.0.tgz
npm run create-theme -- --base theme-emmy --name theme-thread-desk --noquestions
npm run copy-examples
npm run build-themes -- -n -e dev -t all
npm run server-start -- --port 23132 --no-open
```

Repeat the starter, inherited and custom steps using `$ROOT/candidate`, port `23132`, and `$ROOT/results/candidate`. Pass `'2px 14px'` to the inherited check. No browser extension or Neural Link service is required. The sample uses the Engine's existing specimen inside the generated app and the Playwright package installed by the workspace's build-tool step.

Registry Engine integrity in the release workspace was `sha512-pspR1aVaHN3ET0tEDIeDIk15NiwbBNV/hrAqclJnV9EF7B6c5QqslElUmvibOWJ3hWXvz0Ki4cVYSvw6yDGvRQ==`. The candidate archive used for the captures had integrity `sha512-aW4nY7JrqU0eOqCSGQ2X5Q/e9qEwgYyirLjR5eeptd4gzDWxE1mH6km+maQ4wfJG7C22geV79fquBTa8KRjCWg==`.
