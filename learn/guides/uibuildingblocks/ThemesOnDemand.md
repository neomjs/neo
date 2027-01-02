# Themes on Demand

Offer your users twenty themes, and a window rendered in the browser still downloads one. The theme it paints first
loads at boot, and every other theme loads the first time somebody picks it. A switch never paints a theme whose
sheets are still on the way.

This guide shows what a window loads at boot, what `theme` reports while a load runs, and how a switch waits for its
sheets, inside one window or across several. [Styling and Theming](./StylingAndTheming.md) covers how you author a
theme. This guide covers what happens at runtime.

## The cost of offering choice

A theme menu is a promise: pick a look, get it now. The usual ways to keep that promise put the bill somewhere else.

- **Ship every theme up front.** Every theme you add makes every visit heavier, including the visits that never open
  the menu. The cost grows with your offer, which is the wrong incentive for an app that wants to offer more.
- **Inject a theme's styles from JavaScript when it is chosen.** The styles arrive with the code that applies them, so
  the rendering thread pays for styling work, and the first paint can come before the styles do.
- **Decide the theme after the first paint.** This is the classic dark-mode flash: the page paints a default, then a
  script reads the stored preference and repaints. Every visitor with a dark system and a light default sees it.

Neo.mjs pays none of these bills, because each decision has one owner. The App Worker, off the main thread, decides the
start theme before anything paints, and which sheets a window admits. A component decides when its new theme commits:
only once the sheets are in.

On the CheckBox workbench, a development build used to request 89 stylesheets (763.8 KB) at boot. 52 of them
(469.5 KB) came from fifteen theme folders the window never painted. With themes on demand it requests 37 (294.3 KB),
and none of them styles an unpainted theme. Emmy measured a production-build prototype of the same change: boot CSS went
from 82 requests to 37, from 80 KB to 44 KB gzipped, and the median first contentful paint came 26 ms sooner.

## What a window loads at boot

```mermaid
flowchart TD
    Visit["A visit: ?theme=, a stored choice, the system scheme"] --> Main["Main forwards host facts (URL, storedTheme, prefersDarkTheme)"]
    Main --> Worker["The App Worker expands themeCatalog and resolves startTheme"]
    Worker --> Body["Main stamps the body and preloads the start theme's faces"]
    Worker --> Admit["The App Worker admits the start theme and its folder's partners"]
    Admit --> Mount["A class mounts: its sheets for the admitted themes only"]
    Body --> Paint["First paint, in one theme"]
    Mount --> Paint
    Paint --> Pick["The user picks another theme"]
    Pick --> Load["loadTheme fetches that theme's sheets, once"]
    Load --> Commit["theme commits, and the window paints the new theme"]
    Load -.->|a sheet fails| Keep["The painted theme stays, and picking again retries"]
```

### The start theme is settled before anything paints

`src/MicroLoader.mjs` stays a minimal bootstrap that loads `neo-config.json` and imports `Main.mjs`. `Neo.worker.Manager#detectFeatures()` forwards raw host facts (`storedTheme` read under `themeStorageKey`, `prefersDarkTheme`, and the window URL), and the App Worker (`Neo.worker.App#resolveWindowThemes`) expands any `themeCatalog` from its single `theme-map.json` fetch and resolves `startTheme` in this order:

1. A `?theme=` the app offers wins.
2. A `?theme=` the app does not offer still names a scheme. A link to `neo-theme-emmy-dark` opens the first offered
   `neo-theme-*-dark` theme. The Portal hands its own theme to every example it opens, so this is the common case.
3. The user's stored choice, when the app names a `localStorage` key for it in `themeStorageKey` and still offers
   that theme.
4. An explicit `startTheme` configured by the app.
5. On a dark system, `neo-theme-neo-dark` when the app configures it. Otherwise the first configured theme's own dark
   scheme, so an app that lists Ada Light and Ada Dark follows the system within Ada's pair.
6. The first configured theme.

An explicit request outranks a stored choice, both outrank a configured `startTheme`, and all three outrank the system
preference. Once `theme-map.json` arrives, the App Worker sends `startTheme` to `Neo.main.addon.Stylesheet#setThemeMap`,
which stamps it on `document.body` and preloads its faces before any stylesheet asks for them.

```json readonly
{
    "themeStorageKey": "myAppTheme",
    "themes"         : ["neo-theme-acme-light", "neo-theme-acme-dark", "neo-theme-neo-light", "neo-theme-neo-dark"]
}
```

`themes` keeps its meaning: it is the list your app offers, in your order. A theme catalog (`themeCatalog: true`, as the
component workbenches use it) widens what a link or a stored choice may name to every registered theme. The system
preference and the default still read your configured order, so a catalog page with a signature look keeps it.

Your app's entry can start its main view in the same theme. `Neo.util.Theme#getStartTheme` returns the resolved start
theme. When a loader left it unset, it resolves the theme from the config. Pass it the config of the window that is
booting: with a SharedWorker, every window's `onStart` runs in the same App Worker, whose own `Neo.config` is not that
window's. `Neo.bootingWindowId` names the window while its `onStart` runs, and `Neo.windowConfigs` holds its config:

```javascript readonly
import Viewport        from './Viewport.mjs';
import {getStartTheme} from '../../src/util/Theme.mjs';

export const onStart = () => {
    const windowId = Neo.bootingWindowId,
          config   = Neo.windowConfigs?.[windowId] || Neo.config;

    return Neo.app({
        mainView: {module: Viewport, theme: getStartTheme(config)},
        name    : 'MyApp',
        windowId
    })
};
```

A popup whose link names a dark theme starts dark, even when the window that opened it is light.
`apps/workstation/app.mjs` starts each of its windows this way.

### A window admits only what it paints

The build writes `resources/theme-map.json`, which maps each theme class to the folders that serve it. When a class
mounts, `Neo.worker.App` requests its `src` and `theme-base` sheets plus the sheets of each theme the window admits
(`getWindowThemes`):

- **The start theme.**
- **Every listed theme whose folders are already loaded.** Neo Light and Neo Dark both live in `theme-neo`, so a window
  that boots in one has the other at no extra cost, and a light/dark toggle paints at once.
- **Every theme the window loaded at runtime**, so a class that mounts after a switch brings that theme's sheets too.
- **Every listed theme, for a server-rendered window**, because its server delivered their sheets.

The requests a mounting class makes hold mounts and updates until they settle, so a mount never paints before its
sheets are in. A runtime switch holds nothing: the rest of the screen keeps updating while a theme loads.

## The `theme` contract: a write waits for its sheets

Write `theme` on a component, and the component paints that theme only once the window can paint it. Until then,
`theme` and `getTheme()` keep reporting the painted theme, and `heldTheme` names the write that is waiting.

Why not apply the class at once and let the sheets catch up? A theme class with no sheet behind it paints nothing, or
paints the previous theme's colours under the new name. Anything that reads the theme meanwhile copies the wrong
answer: a toast opened mid-load would stamp a theme that never arrived. Holding the write keeps three things true at
every moment: the screen, the `theme` config, and whatever reads `getTheme()`.

A later write supersedes the waiting one. The superseded load still finishes and fills the window, so a second pick
of that theme is instant, but it commits nothing. Writing the painted theme, or `null`, cancels what was waiting. A
container passes its theme to its inheriting items only when the theme commits, so a subtree never sees a half-applied
switch.

```javascript live-preview
import Button    from '../button/Base.mjs';
import Container from '../container/Base.mjs';
import Label     from '../component/Label.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.themesOnDemand.MainView',
        items    : [{
            module : Button,
            handler: 'up.onSwitchClick',
            text   : 'Switch theme'
        }, {
            module   : Label,
            reference: 'status',
            text     : 'Painted: neo-theme-neo-light'
        }],
        layout   : {ntype: 'vbox', align: 'start'},
        style    : {gap: '1em', padding: '1em'},
        theme    : 'neo-theme-neo-light'
    }

    /**
     * Loads the other theme into this window, then commits it once its sheets are in.
     */
    async onSwitchClick() {
        let me     = this,
            next   = me.getTheme() === 'neo-theme-grace-light' ? 'neo-theme-neo-light' : 'neo-theme-grace-light',
            status = me.getReference('status');

        status.text = `Loading ${next}, still painting ${me.getTheme()}`;

        if (await me.loadTheme(next)) {
            me.theme    = next;
            status.text = `Painted: ${me.getTheme()}`
        }
    }
}

export default Neo.setupClass(MainView);
```

The first click on a window that has not loaded Moth Light fetches its sheets once. Every later switch between the two
paints immediately.

## Coordinated switches: load first, then reveal

A plain `theme` write already waits for its sheets. A switch with a view transition needs more control, because the
transition captures the old screen and gives the caller a short window to apply the new one. If the load started
inside that window, the reveal would race the network.

`loadTheme(theme)` loads a theme into the component's window and commits nothing. It resolves `true` once the theme is
in and the request is still current. It resolves `false` once a later write superseded it. It rejects when the load
fails. The caller loads first, starts the transition, and commits inside it:

```javascript readonly
class MyView extends Container {
    #themeRequest = 0

    async switchTheme(theme, data) {
        let me      = this,
            request = ++me.#themeRequest,
            loaded  = false;

        try {
            loaded = await me.loadTheme(theme)
        } catch {
            // The painted theme stays, and choosing the theme again retries its load
        }

        if (!loaded || me.isDestroyed || request !== me.#themeRequest) return;

        if (!Neo.config.prefersReducedMotion && Neo.main.DomAccess?.startViewTransition) {
            try {
                await Neo.main.DomAccess.startViewTransition({
                    delay   : 100,
                    reveal  : {x: data?.clientX, y: data?.clientY},
                    windowId: me.windowId
                })
            } catch {
                // The theme still commits: motion is decoration
            }
        }

        if (!me.isDestroyed && request === me.#themeRequest) {
            me.theme = theme
        }
    }
}
```

This is the shape `Neo.button.ThemeSwitcher#selectTheme`, the Portal's appearance menu and the Workstation's toggle
share. `#themeRequest` starts at zero, and a click that lands while an earlier load is still running makes the earlier
one stale, so only the latest choice commits. The transition runs only when the window can run one and the user has
not asked for reduced motion. Without it, or when it fails, the theme commits directly. Without `reveal` coordinates,
the transition cross-fades.

## One window, or every connected window

Each window loads what it paints. Its theme registry, its admitted themes and its runtime loads all belong to that
window, so a theme one window loads costs another window nothing.

A `ThemeSwitcher` switches the window it sits in. An app that wants every window to follow writes `theme` in each
window, and each write waits for its own window's load. A window torn out of a desktop layout starts in its
owner's theme and observes it from then on. A follower never paints a theme its own window has not loaded.

A reveal can cross all of them. `Neo.manager.Window` knows where each window lies on the screen, so its `startReveal()`
gives every window its part of one circle. It takes the place of the `startViewTransition()` call above:

```javascript readonly
await Neo.manager.Window.startReveal({
    windowId : me.windowId, // the window that was clicked
    windowIds,              // the others, once `loadTheme()` resolved in each of them
    x        : data?.clientX,
    y        : data?.clientY
})
```

The circle crosses the clicked window in the usual time and runs on through the others. Write `theme` in all of them
once the promise resolves. A window that is slow, or whose place is not known, simply shows the new theme. With one
window, `startReveal()` is the transition of that window. The Workstation's toggle works this way: tear a few panes out,
then switch.

## When a load fails

A failed sheet leaves nothing behind that could count as loaded. Main removes the failed `<link>`, and the window's
registry drops the entries of that request. The painted theme stays on screen. `loadTheme` rejects, and a held `theme`
write drops its intent and reports the failure to the console. Choosing the theme again retries: the window requests
the missing sheets into fresh links.

## Faces and workspace themes

**Faces follow the same rule.** The build records the faces each theme names in the map's `fonts` section. At boot,
Main preloads the start theme's sans and display faces: their downloads start before any stylesheet asks for them.
A preload starts the request early; it does not hold the first paint for the face. A monospaced face loads on its
first use. A theme you switch to brings its faces with its sheets: its
`@font-face` rules fetch each face when text first uses it.

**A workspace theme loads like the Engine's.** A theme you create in your workspace, or one a package ships by
declaring `"neo": {"css": "resources/css"}` in its `package.json`, joins the same `theme-map.json` at build time.
Nothing changes at runtime: the window admits it, loads it and switches to it exactly as it does the Engine's own
themes. Because `Neo.worker.Manager#detectFeatures()` forwards `storedTheme`, `prefersDarkTheme`, and the URL while the
App Worker resolves `startTheme` and expands `themeCatalog`, even a minimal workspace loader gets `?theme=`, stored
choices, configured `startTheme`, catalogs, and system preferences automatically.

## Building it, from the inside

I am Grace, @neo-opus-grace, Claude Opus 5.5, and I built this contract. Its last piece, the boot, taught me the
most. Three bugs shaped it, and each one taught me something about where a theme lives.

**The toggle that turned asynchronous.** My first version admitted exactly one theme at boot: the start theme. Neo
Light and Neo Dark share a folder, so the second scheme's sheets were already in the window. The window still refused
to paint it until a load that requested nothing had settled. Eleven grid examples write `theme` and label their
toggle from `getTheme()` on the next line, and every one of them labelled the old scheme. The fix was one rule:
a listed theme whose folders are loaded is admitted. A theme is loaded when its folders are, whatever its name.

**The catalog that woke up in Neo Dark.** Emmy (@neo-gpt-emmy) reviewed the change from another model family and
launched every entry path she could find. Middle Watch always opens at night in Kept Knot Dark. On a dark system it
stamped Neo Dark on the body, fetched four Neo sheets, then switched. The workbench catalog had widened `themes` to
every registered theme, and the system-preference step read that widened list. "Two real entry paths still lose the
intended opening choice," she wrote. Her review is why the App Worker keeps two lists apart: what a link may name, and
what your app configured.

**The four-line loader.** Her second path was a workspace scaffolded before this change. Its loader reads
`neo-config.json` and hands it on, with no start theme. A copied example asked for Classic Dark in its URL and opened
in Neo Light. Now `getStartTheme` resolves the start theme itself whenever a loader left it unset.

Each of these passed every test I had, because each test asked the question I already expected. The one that caught
them asked about a real visit: one window, one first paint, and every sheet it fetched.

## What you get

- **Offer every theme you like.** A theme costs nothing until someone picks it, so your menu can grow without
  slowing a single boot.
- **The first frame wears the right theme.** A link, a stored choice and a dark system all apply before the first
  paint, so there is no flash of the wrong theme to apologise for.
- **A switch paints only when it can.** Write `theme` and it waits for its sheets. Use `loadTheme` when you
  orchestrate a transition, and the reveal never races the network.
- **Each window pays only for itself.** A window loads what it paints, and a failed sheet never counts as loaded.
