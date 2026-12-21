# Workspaces and Applications

The purpose of this tutorial is to let you see the structure of a Neo.mjs workspace,
and the structure of an application.

If you wish, you can create a workspace by following the directions in the previous topic, _Setup_.

<img src="https://raw.githubusercontent.com/neomjs/pages/main/resources_pub/images/apps/learnneo/NeoWorkspace.png" style="height: 400px;">

As you can see, a Neo.mjs workspace is a conventional npm package.

## Using the engine outside create-app

A workspace generated with `npx neo-app` already includes the installation steps required by the Neo.mjs engine. If you maintain a package in its own repository and depend on `neo.mjs` without using `create-app`, you must provide the same setup yourself.

The published Neo.mjs engine package contains its source files and build scripts, but not its generated `/dist` output or runtime dependencies. Of the engine's test tree it carries the Playwright configs, `setup.mjs`, `fixtures.mjs` and their helpers, which a workspace's own specs import, and none of the engine's spec files. Its `package.json` declares the tools used by the engine as `devDependencies`. These are not automatically installed when another npm package installs the engine as a dependency.

### Installing the engine

A workspace generated with `npx neo-app` installs the first-run toolchain in its own `devDependencies` (`esbuild`, `parse5`, `marked`, `postcss`, `autoprefixer`, `cssnano`, `chalk`, `commander`, `envinfo`, `fs-extra`, `inquirer`, `@fortawesome/fontawesome-free`) alongside `neo.mjs`, and runs both browser bundle scripts from the workspace root in `package.json`:

```json readonly
{
  "scripts": {
    "bundle-parse5": "node ./node_modules/neo.mjs/buildScripts/build/parse5.mjs",
    "bundle-marked": "node ./node_modules/neo.mjs/buildScripts/build/marked.mjs",
    "postinstall": "npm run bundle-parse5 && npm run bundle-marked",
    "add-build-tools": "node ./buildScripts/addBuildTools.mjs",
    "build-all": "node ./buildScripts/addBuildTools.mjs && node ./node_modules/neo.mjs/buildScripts/build/all.mjs -n"
  }
}
```

Each part has a specific purpose:

- `bundle-parse5` runs the engine's `parse5` bundler from the workspace so `esbuild` and `parse5` resolve from the workspace's `node_modules`.
- `bundle-marked` runs the engine's `marked` bundler the same way.
- `postinstall` runs both scripts automatically on every install; it installs nothing inside `node_modules/neo.mjs`.
- `build-all` (and the other production/lazy-bundle scripts) runs `add-build-tools` first so heavier build tools listed under `neo.buildTools` in the generated `package.json` (such as `webpack`, `terser`, `mermaid`, `monaco-editor`, `highlight.js`, and `@playwright/test`) are installed on demand when you build.

The `parse5` and `marked` bundles are required because the engine imports them at module scope. Keeping them in `postinstall` ensures they are regenerated whenever `npm` replaces `node_modules/neo.mjs`.

For an independently maintained package outside `create-app`, you do not have the generated `buildScripts/addBuildTools.mjs` helper, so define `bundle-parse5`, `bundle-marked`, and `postinstall` in your own `package.json` pointing to `./node_modules/neo.mjs/buildScripts/build/parse5.mjs` and `marked.mjs`, and declare the required `devDependencies` directly (including build tools such as `webpack` and `terser` if you also run `build-all`). Use the [create-app package generator](https://github.com/neomjs/create-app/blob/main/tasks/createPackageJson.mjs) as the authoritative source for dependency names, versions, and `overrides`.

### Lazily loaded browser dependencies

Not every browser dependency needs to be generated during installation.

The engine also supports lazily loaded browser dependencies, including Mermaid, Monaco Editor, and Highlight.js. In a generated workspace, these can be generated together using:

```bash readonly
npm run bundle-browser-deps
```

This script runs `bundle-parse5` and `bundle-marked` along with `bundle-mermaid`, `bundle-monaco`, and `build-highlightjs`, which install their tools via `add-build-tools` when needed.

### Using a linked engine checkout

If `node_modules/neo.mjs` links to a local Neo.mjs checkout instead of a published package, set that checkout up the way the engine's contributors do ([Set up the engine from a clone](https://github.com/neomjs/neo/blob/dev/CONTRIBUTING.md#set-up-the-engine-from-a-clone)): `npm i` installs its toolchain, and `npm run bundle-browser-deps` writes the bundles into its `dist/`. Its `npm i` alone creates no bundles, because `dist/` is not in Git. The package does not repeat the nested installation for a linked checkout.

For information about shipping plain CSS files with an independently maintained component package, see [Styling and Theming in Neo.mjs](../guides/uibuildingblocks/StylingAndTheming.md#8-theming-in-a-workspace).

### Adding a language to grid search

The [grid search toolbar](../guides/datahandling/Grids.md#grid-search-toolbar) starts in English. Its
[message manifest](../../src/grid/SearchToolbarMessages.mjs) ships beside the control in the installed
package. Search that file for the English phrase or the stable key. Each entry gives the English default
and a note for the translator. For example, `neo.grid.searchToolbar.chip.remove` is the accessible name of
a remove button. Its `{column}` argument is the application's column caption and must survive translation.

To use the bundled [German dictionary](../../src/localization/catalogs/de.mjs), register it at startup in the
App Worker. Here are the imports and startup hook for `apps/bookings/app.mjs`, with a grid in the generated viewport
that has `searchToolbar: {}`.

```javascript readonly
import Catalog  from '../../node_modules/neo.mjs/src/localization/Catalog.mjs';
import de       from '../../node_modules/neo.mjs/src/localization/catalogs/de.mjs';
import Viewport from './view/Viewport.mjs';

export const onStart = () => {
    Catalog.registerEngineCatalog('de', de);

    return Neo.app({
        name: 'Bookings',
        mainView: {
            module: Viewport,
            localeProvider: {
                locale: 'de-AT',
                catalogs: {
                    de: {'app.booking.count': {one: '{count} Buchung', other: '{count} Buchungen'}},
                    en: {'app.booking.count': {one: '{count} booking', other: '{count} bookings'}}
                }
            }
        }
    })
};
```

The search input now says **Datensätze suchen**. The view requests Austrian German and finds the German
toolbar text through the base language `de`. To change a single label for this application, add its
manifest key to the view's `catalogs.de` dictionary. The remaining labels keep their Engine translations.
In `apps/bookings/view/Viewport.mjs`, add a component to the viewport's `items` to show the booking count.
The generated file already imports `Component`. The named argument selects the plural form and supplies its number.

```javascript readonly
{
    module: Component,
    vdom: {tag: 'p', i18n: {text: 'app.booking.count', params: {count: 2}}}
}
```

The view shows **2 Buchungen**. Set `this.getLocaleProvider().locale = 'en'` in the viewport
to change the sentence to **2 bookings** and the search input to **Search records**.

## Browsing the workspace

If you run
the script `npm run server-start` from the workspace, Neo.mjs launches a web
server whose doc root is the workspace.

<img src="https://raw.githubusercontent.com/neomjs/pages/main/resources_pub/images/apps/learnneo/ServerRoot.png" style="height: 400px;">

If you drill down into the `apps` directory you'll see your applications.
A workspace created with `npx neo-app --docs` also has a `docs` directory with the Neo.mjs API docs.

Refresh on save is opt-in. To try it, run `npm run server-start -- --auto-refresh` (verified with Engine 14.3).
Once the development themes are built, a theme CSS save refreshes the styles in place. If several windows share one
App SharedWorker, a source save shows a notice instead of reloading; close every window using that worker and reopen
the app to load it. The
[build reference](https://github.com/neomjs/neo/blob/dev/buildScripts/README.md#live-reload-in-development) has the details.

For `'pathname'` routing and `spaRoot` / `--no-spa-root` options on `npm run server-start`, see [Local Serving in the Routing tutorial](../tutorials/Routing.md#local-serving-fileservermjs-and-hosting-boundary).

## The structure of a simple app

In order to discuss the structure of an app, we'll create a simple starter
app via this script, run from the workspace. The script prompts for various
application settings.

`npm run create-app-minimal`

At the first prompt, we'll name the app `Foo`, and accept the default for everything else.
The script creates an application structured as follows.

<img src="https://raw.githubusercontent.com/neomjs/pages/main/resources_pub/images/apps/learnneo/FooFolder.png" style="height: 400px;">

These files are part of the typical structure of a Neo.mjs application. The files `index.html`, `app.mjs`, `neo-config.json`, `view/Viewport.mjs` are rarely modified.
You will, however, edit the main container, and its associated "controller" and "state provider",
as well as create new views classes, their controllers, and other application logic.

## Some source code

Now let's look at a source file. This is the contents of `MainView.mjs`.

```javascript readonly
import Base              from '../../../node_modules/neo.mjs/src/container/Base.mjs';
import Controller        from './MainViewController.mjs';
import MainStateProvider from './MainStateProvider.mjs';

class MainView extends Base {
    static config = {
        className: 'Foo.view.MainView',

        controller: {module: Controller},
        stateProvider: {module: MainStateProvider},

        layout: {ntype: 'fit'},
        items: [],
    }
}

export default Neo.setupClass(MainView);
```

Neo.mjs views are composed of components. A component can be a "container", which means it
visually holds or groups other components, or a regular component, like a button. The main
view is a container, which you can see because `MainView extends Base`, and `Base` is
the container base class. The items in a container are configured in the `items:[]`, which
is empty in this starter code.

This view also has a "controller" and a "state provider". We'll talk about those later, but in a nutshell,
a controller is where event handling and app logic goes, and a state provider is where you set up shared
bindable data.

## Adding a button to the view

We'll go into a lot more depth about views, controllers, and state providers in other topics, but to let
you see how a component is configured let's put a button in the container.

First, we need to import the class that defines buttons. Then we'll describe the new button in the
`items:[].`

```javascript readonly
import Base              from '../../../node_modules/neo.mjs/src/container/Base.mjs';
import Button            from '../../../node_modules/neo.mjs/src/button/Base.mjs';
import Controller        from './MainViewController.mjs';
import MainStateProvider from './MainStateProvider.mjs';

class MainView extends Base {
    static config = {
        className: 'Foo.view.MainView',

        controller: {module: Controller},
        stateProvider: {module: MainStateProvider},

        layout: {ntype: 'vbox', align: 'start'},
        items: [{
            module: Button,
            text  : 'Button'
        }]
    }
}

export default Neo.setupClass(MainView);
```


Note the entry in `items:[]`. That's a description of the button that will be the single item in our
container. In Neo.mjs terms we're _configuring_ the button. Neo.mjs is a declarative application engine, in
which components and objects are described. It's an abstraction. In other words, the code describes
what we want, but not how it's done. In the code above, we want our container to have one item &mdash;
a button with some text. _How_ that's done isn't important. A non-declarative approach would be more
focused on _how_, where you might way "I want a &lt;button> HTML element with its innerHTML set to
some value."

In another topic you'll learn about the Neo.mjs config system and declaratively describing views,
controllers, and other things.

## A running example

Here's a simplified running example. The `stateProvider` and `controller` are omitted, because they aren't
actually used in the example, and the import root path is different to reflect the location of the
Neo.mjs library relative to the examples.

```javascript live-preview
import Button    from '../button/Base.mjs';
import Container from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'GS.workspaces.MainView',
        layout   : {ntype:'vbox', align:'start'},
        items    : [{
            module: Button,
            text  : 'Button'
        }]
    }
}

export default Neo.setupClass(MainView);
```

