# Setup

Setting up a Neo.mjs project is straightforward. The recommended method is to use `npx neo-app`, a command-line tool that generates a ready-to-use workspace for you.

## Prerequisites

Before you begin, ensure you have the following software installed:

-   **Node.js 24 or newer, with npm**: Required for running JavaScript projects and managing packages. The Node.js
    installer brings npm along, so there is nothing separate to install.
    (see <a href="https://docs.npmjs.com/downloading-and-installing-node-js-and-npm" target="_blank">https://docs.npmjs.com/downloading-and-installing-node-js-and-npm</a>)
-   **npx**: Comes bundled with npm and is used to execute npm packages.
    (see <a href="https://www.npmjs.com/package/npx" target="_blank">https://www.npmjs.com/package/npx</a>)

## Creating a Workspace

Your Neo.mjs work is done in a **workspace**, which is an npm project that includes Neo.mjs as a dependency and an `apps` directory to hold your applications.

To generate a new workspace, open a terminal window, navigate to an empty directory, and run the following command:

`npx neo-app@latest`

`npx` downloads and runs the published `neo-app` package, so you never clone or `npm install` the
<a href="https://github.com/neomjs/create-app" target="_blank">create-app repository</a> yourself. Its
<a href="https://github.com/neomjs/create-app#script-options" target="_blank">script options</a> name the workspace and
the app, pick themes and main-thread addons, leave out the coding-agent files, and choose whether the dev server starts.

This script automates the entire setup process:
1.  It scaffolds the workspace directory structure.
2.  It creates a `package.json` file for your project.
3.  It installs all necessary dependencies (`npm install`).
4.  It builds the development themes, so development mode renders styled right away. The `dist/` builds are not created yet (see [Building and Previewing Distribution Builds](#building-and-previewing-distribution-builds)).
5.  It starts the development server for you (`npm run server-start`).

For `'pathname'` routing and `spaRoot` / `--no-spa-root` options on `npm run server-start`, see [Local Serving in the Routing tutorial](../tutorials/Routing.md#local-serving-fileservermjs-and-hosting-boundary).

When you're finished, you will have a complete Neo.mjs workspace, as described in [Workspaces and Applications](./Workspaces.md), which follows.

## Building and Previewing Distribution Builds

Development mode needs no build. When you want to check or deploy `dist/development`, `dist/esm` or `dist/production`, run this from inside the workspace folder:

```bash readonly
npm run build-all
```

The first run adds the build tools to your `package.json` and installs them. To preview a build, start the file server. `--no-open` skips opening a browser tab and `--port` picks the port:

```bash readonly
npm run server-start -- --no-open --port 8080
```

The server serves the same app from each environment:

-   Development: `http://localhost:8080/apps/<app>/`
-   Production build: `http://localhost:8080/dist/production/apps/<app>/`
-   ESM build: `http://localhost:8080/dist/esm/apps/<app>/`

**Static app assets:** files under `apps/<app>/resources/` need no extra build step. A logo placed at `apps/<app>/resources/logo.svg` resolves as `./resources/logo.svg` both in development mode and in every `dist/` environment, because the builds copy that folder as is.

## Understanding the Four Environments

A unique advantage of Neo.mjs is its support for four distinct environments, allowing you to switch between a rapid, zero-builds development workflow and highly optimized deployment builds. Understanding these environments is key to leveraging the full power of the engine.

-   **Development Mode**: No builds needed. Edit your code and see changes instantly in the browser. This is your primary environment for building and debugging.
-   **dist/esm**: A modern deployment target that ships your application as native ES modules, preserving the file structure for easier debugging in production.
-   **dist/production**: Creates highly optimized, minified bundles for each engine thread, ensuring the smallest possible footprint for deployment.
-   **dist/development**: A bundled, non-minified version with source maps, useful for debugging issues that might only appear in a bundled environment.

For a detailed explanation of each environment and how they work together, please read our comprehensive guide:
**[Learn more: The 4 Environments](../benefits/body/FourEnvironments.md)**