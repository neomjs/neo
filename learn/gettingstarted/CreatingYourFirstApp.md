# Creating Your First App

This tutorial takes you from an empty folder to a running Neo.mjs app you have changed yourself. It takes one terminal command and three small files.

The result is a typical starting point for a business app. A tabbed view loads in the browser, and you add your own component beside it. The architecture underneath stays the same as you grow it into a dashboard, a data grid with 100,000 rows or a multi-window workspace. Your components, their state and their logic run in an App Worker, off the browser's main thread. The main thread keeps the DOM, events and browser work, so your application code does not compete with them for the same thread.

## Workspace vs. App

A workspace is the top-level environment, a container that can hold several applications. Each application has its own code, but they share the workspace's engine install, build scripts and themes.

```mermaid
flowchart TD
    WS["Workspace (ecommerce)"] --> ENG["node_modules/neo.mjs<br/>the engine"]
    WS --> APPS["apps/"]
    APPS --> APP["dashboard/<br/>app.mjs + neo-config.json"]
    APP --> VP["view/Viewport.mjs"]
    VP --> TABS["TabContainer"]
    VP --> MINE["MyButton<br/>your component"]
```

## Creating a Workspace and App

To create a new workspace, open your terminal and run:

```bash readonly
npx neo-app
```

You’ll be asked to enter a name for the **workspace**, for example **ecommerce**. Next, you’ll be asked to name your first **app**. Let’s call it **dashboard**. For the remaining questions, you can accept the default values.

When the setup is complete, the generator creates an `ecommerce/` folder, starts the development server and opens your new app in the browser at `http://localhost:8080/apps/dashboard/` (or the next free port). You’ll find a sample tab container.

The workspace scripts run from inside the workspace folder. If you ever want to start the server again later, run:

```bash readonly
cd ecommerce
npm run server-start
```

For `'pathname'` routing and `spaRoot` / `--no-spa-root` options on `npm run server-start`, see [Local Serving in the Routing tutorial](../tutorials/Routing.md#local-serving-fileservermjs-and-hosting-boundary).

To preview the production build of your app, run `npm run build-all` once, then open `http://localhost:8080/dist/production/apps/dashboard/` (use the port the server printed). See [Building and Previewing Distribution Builds](./Setup.md#building-and-previewing-distribution-builds) for the details.

**Note:** you can create additional apps inside the same workspace later by running, again from the `ecommerce/` folder,

```bash readonly
npm run create-app
```

or

```bash readonly
npm run create-app-minimal
```

The minimal option starts with an empty viewport, while the default option includes a sample tab container.

## Workspace Folder Structure

```bash readonly
ecommerce/
  apps/               # Applications you create live here
  buildScripts/       # The workspace's build configuration (myApps.json)
  dist/               # Build output, written by npm run build-all
  node_modules/       # Installed dependencies; the engine is node_modules/neo.mjs
  resources/          # Workspace styles and static assets
  src/                # Workspace-local engine extensions, such as your own main thread addons
  AGENTS.md           # Instructions for AI coding agents working in this workspace
  CLAUDE.md           # Points Claude Code at AGENTS.md
  ServiceWorker.mjs   # Service worker file
  package.json
  package-lock.json
```

The engine itself is not copied into your workspace. Your apps import it from `node_modules/neo.mjs`, so updating the engine is a dependency update.

`AGENTS.md` means a coding agent can start in the workspace straight away. It finds the workspace layout and Neo's conventions there, and can create, change and verify components the same way you do in this tutorial.

## App Folder Structure

```bash readonly
dashboard/
  app.mjs                      # Entry point that bootstraps the app
  index.html                   # Main HTML file that loads the app
  neo-config.json              # Configuration for the app (name, paths, theme, etc.)
  view/                        # Folder for your UI components
    Viewport.mjs               # Root view (main container of the app)
    ViewportController.mjs     # Logic for the root view, such as click handlers
```

## Example: add a custom component

Let’s add a simple button component to the app. Create a new file in the `view/` folder and name it `MyButton.mjs`:

```javascript readonly
import Button    from '../../../node_modules/neo.mjs/src/button/Base.mjs';
import Container from '../../../node_modules/neo.mjs/src/container/Base.mjs';

class MyButton extends Container {
    static config = {
        className: 'dashboard.view.MyButton',
        layout   : {ntype: 'vbox', align: 'start'},
        items    : [{
            module: Button,
            text  : 'Button'
        }]
    }
}

export default Neo.setupClass(MyButton);
```

This component is a **container** that holds a single **button**. Its `className` follows the app's namespace (`dashboard.view.*`), like the generated `Viewport`.

Now open `Viewport.mjs` and import the new component. Add it to the `items` array after the `TabContainer`, and change the viewport's layout from `fit` to `vbox`:

```javascript readonly
import BaseViewport       from '../../../node_modules/neo.mjs/src/container/Viewport.mjs';
import Component          from '../../../node_modules/neo.mjs/src/component/Base.mjs';
import TabContainer       from '../../../node_modules/neo.mjs/src/tab/Container.mjs';
import MyButton           from './MyButton.mjs';
import ViewportController from './ViewportController.mjs';

class Viewport extends BaseViewport {
    static config = {
        className : 'dashboard.view.Viewport',
        controller: ViewportController,
        layout    : {ntype: 'vbox', align: 'start'},
        items     : [{
            module: TabContainer,
            height: 300,
            width : 500,
            style : {flex: 'none', margin: '20px'},

            itemDefaults: {
                module: Component,
                cls   : ['neo-examples-tab-component'],
                style : {padding: '20px'}
            },

            items: [{
                header: {
                    iconCls: 'fa fa-home',
                    text   : 'Tab 1'
                },
                text: 'Welcome to your new Neo.mjs App.'
            }, {
                header: {
                    iconCls: 'fa fa-play-circle',
                    text   : 'Tab 2'
                },
                text: 'Have fun creating something awesome!'
            }]
        }, {
            module: MyButton
        }]
    }
}

export default Neo.setupClass(Viewport);
```

Reload the page, and your button appears below the tabs.

### Handle the click

The button does nothing yet. In `MyButton.mjs`, give it a `handler`:

```javascript readonly
items: [{
    module : Button,
    handler: 'onButtonClick',
    text   : 'Button'
}]
```

Then add a method with that name to the generated `ViewportController.mjs`:

```javascript readonly
import Component from '../../../node_modules/neo.mjs/src/controller/Component.mjs';

class ViewportController extends Component {
    static config = {
        className: 'dashboard.view.ViewportController'
    }

    onButtonClick(data) {
        data.component.text = 'Clicked!'
    }
}

export default Neo.setupClass(ViewportController);
```

Reload the page and click the button. Its text changes to `Clicked!`, which the default theme shows in capitals.

### How It Works

Neo.mjs views are built from components. Some are **containers** (they hold other components), and some are **regular components** (like buttons or tabs). `Viewport` is a container (`extends BaseViewport`), and it declares its child components in the `items: []` array.

In this example, the `Viewport` has two children:

1. **TabContainer**:
   A container with two tabs (`Tab 1` and `Tab 2`), each with its own header and content.

2. **MyButton**:
   Your custom component that contains a single button.

The layout change matters. A `fit` layout gives its whole area to one child, which suits the generated viewport with its single tab container. With two children, a `vbox` layout stacks them vertically, and `align: 'start'` keeps each at its own width.

The view is a declarative description: classes, configs and nested `items`. Neo builds the components from it in the App Worker and sends the resulting DOM to the main thread. The same description is easy for a coding agent to read and write, which is why the `AGENTS.md` route above works.

Need your app to work on a phone too? See [Responsive App Shells](../guides/uibuildingblocks/ResponsiveAppShells.md).

Ready to publish a live personal site you can share? Continue with [Build and Publish a Portfolio](../tutorials/Portfolio.md) to scaffold the portfolio starter and deploy it to GitHub Pages.
