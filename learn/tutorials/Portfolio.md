# Build and Publish a Portfolio

Most developer portfolios fail before a visitor reads the second paragraph. Either they stay stuck on `localhost` because deployment setup turns into a weekend detour, or they ship as a static resume clone — a wall of bullet points and dead links that says nothing about how you actually build software. In an era where coding agents can generate boilerplate in seconds, grinding disposable algorithm puzzles proves very little. What stands out to hiring teams and peers is a live public URL you own, running real interactive software you designed, iterated, and shipped yourself.

This tutorial takes you from an empty terminal to a live personal portfolio on GitHub Pages at `https://YOUR-USERNAME.github.io/portfolio/`, proves the repeatable redeploy loop with a second push, and shows how to grow that clean starting shell into a workspace that hosts live interactive Neo.mjs applications alongside your story.

## Why Start from a Real Application Engine

A static page generator gives you text and screenshots. Starting your portfolio on the **Neo.mjs Application Engine** gives you a clean, lightweight front door today *and* the full multi-threaded runtime underneath whenever you want a portfolio project to be something visitors can actually use in the browser.

Your application logic, state, and components execute inside an **App Worker**, off the browser's main thread. The main thread stays dedicated to DOM updates and input responsiveness. Because Neo.mjs views are declarative JSON blueprints backed by real JavaScript classes, two things follow immediately:

1. **You can embed live, working software instead of screenshots.** The same workspace can import data grids (`src/grid/`), Kanban boards (`src/board/`), Gantt charts (`src/gantt/`), calendars (`src/calendar/`), forms (`src/form/field/`), dockable workspaces (`src/dashboard/dock/`), flexible layouts (`src/layout/`), and main-thread addons (`src/main/addon/`) without bolting on separate libraries or rewriting your site.
2. **Coding agents work cleanly inside the same files you do.** Every generated workspace ships with `AGENTS.md`, `CLAUDE.md`, and Neo app skills from day one, so an AI coding assistant can inspect your workspace layout, add a new interactive demo or refine a layout in idiomatic Neo classes, and verify its own work rather than guessing around ad-hoc markup.

```mermaid
flowchart TD
    CMD["npx neo-app --template portfolio"] --> EDIT["Edit apps/portfolio/profile.mjs"]
    EDIT --> DEV["Local Preview<br/>npm run server-start (zero-build ESM)"]
    EDIT --> PUSH["git push → public repo portfolio"]
    PUSH --> CI["GitHub Actions<br/>npm run build-all → dist/production/"]
    CI --> LIVE["Live at username.github.io/portfolio/<br/>Relative paths resolve cleanly under /portfolio/"]
    LIVE -->|"Next project or live Neo demo"| EDIT
```

## 1. Scaffold the Portfolio Workspace

Run the Neo workspace generator with the portfolio template:

```bash readonly
npx neo-app@latest --template portfolio
```

> **Availability note:** The `--template portfolio` option requires the `neo-app` release that includes the portfolio starter template. If an older cached `npx` package runs without `--template`, run `npx neo-app@latest --template portfolio` once published.

Accepting the template's defaults creates:

- **Workspace folder:** `portfolio/`
- **Application name:** `Portfolio` (under `apps/portfolio/`)
- **Default theme:** Neo Light (`neo-theme-neo-light`), keeping first paint crisp and legible
- **Worker mode:** Dedicated workers (`useSharedWorkers` off), keeping every visitor's browser tab self-contained on static hosting
- **Starter view & publishing files:** `apps/portfolio/profile.mjs`, `apps/portfolio/view/Viewport.mjs` (including a small interactive type specimen), `resources/css/src/apps/portfolio/Viewport.css`, a root `index.html` entry redirect, a starter `README.md`, `.github/workflows/pages.yml`, and `AGENTS.md` / `CLAUDE.md` for coding agents

When generation finishes, the generator automatically starts the zero-build local development server, opens your portfolio in a browser tab, and holds that terminal open. Leave it running while you edit your profile in another terminal or editor — because development mode runs native ES modules directly in the browser with no bundler wait, every edit you save shows up on the next reload.

If you prefer not to start the server during scaffolding, pass `-s false` (`npx neo-app@latest --template portfolio -s false`). Whenever you close the server and want to restart your local preview later, run:

```bash readonly
cd portfolio
npm run server-start
```

## 2. Make It Yours in `apps/portfolio/profile.mjs`

Open a second terminal (keeping the local preview server running in the first) and enter your workspace so every edit and build command runs from inside `portfolio/`:

```bash readonly
cd portfolio
```

The generated shell is intentionally clean and uncluttered so your own voice and work take center stage rather than placeholder marketing copy. Open `apps/portfolio/profile.mjs` in your editor and replace the starter fields (`name`, `role`, `introduction`, `about`, optional `email`, and `projects`) with your own. For example, add your first project entry inside `projects`:

```javascript readonly
projects: [{
    title      : 'Order review desk',
    description: 'Interactive 100,000-row exception queue with live total recalculation.',
    url        : 'https://example.com/my-demo/'
}]
```

1. **Identity & headline:** Set `name`, `role`, `introduction`, and `about`, plus an optional `email` address if you want a contact link rendered.
2. **Original projects:** Replace the example entry in `projects` with at least one real project you built or meaningfully extended (`title`, `description`, and an `https://` or `http://` `url` to a working demo or source repository).
3. **Reload in development:** Save `apps/portfolio/profile.mjs` and refresh your local browser tab to confirm your headline, links, and project entries render cleanly across both desktop and narrow mobile widths.

Treat the generated shell as a starting structure, not a cage. Because it is an ordinary Neo.mjs application under `apps/portfolio/`, you can reshape `apps/portfolio/view/Viewport.mjs`, customize `resources/css/src/apps/portfolio/Viewport.css` (then run `npm run build-themes -- -n -e dev` and reload), or swap themes whenever you are ready.

## 3. Why Production Builds Work Under `/portfolio/`

Deploying a multi-threaded browser application to a GitHub Pages **project site** (`https://YOUR-USERNAME.github.io/portfolio/`) breaks many front-end setups because root-relative paths like `/assets/app.js` or `/worker.js` resolve against `YOUR-USERNAME.github.io/` instead of `YOUR-USERNAME.github.io/portfolio/`, producing silent `404` errors on every worker and stylesheet.

Neo.mjs avoids that trap by design. From inside `portfolio/`, run the production build:

```bash readonly
npm run build-all
```

1. On its first run in a fresh workspace, `npm run build-all` adds the workspace's build tools to `package.json` and `package-lock.json` automatically and compiles the main thread, workers, chunks, and themes into `dist/production/`. Commit both updated package files when you push so GitHub Actions builds with the exact versions you verified locally.
2. The generated `.github/workflows/pages.yml` workflow copies the root `index.html` redirect entry into `dist/production/index.html` (which forwards to `./apps/portfolio/` while preserving query parameters and URL hash) and uploads `dist/production/` as the GitHub Pages artifact.
3. Each application keeps a path-anchored `neo-config.json` with relative `basePath` and `workerBasePath` pointers, while Webpack's native ESM worker bundles emit with `publicPath: 'auto'` (explained in detail in [Build Architecture & Service Workers](../guides/advanced/BuildArchitecture.md)).
4. Because every worker script, lazy chunk, and theme CSS file resolves relative to the deployed entry rather than assuming the domain root `/`, serving `dist/production/` under `/portfolio/` works with zero custom rewrite hacks.
5. Keeping dedicated workers (`useSharedWorkers` off) avoids cross-tab SharedWorker scoping subtleties on shared `github.io` origins.

Before pushing, you can inspect the production output locally via `npm run server-start` by opening `/dist/production/apps/portfolio/` on the server's local port (for example `http://localhost:8080/dist/production/apps/portfolio/`) and verifying zero `404` responses in your browser's Network panel.

## 4. Publish to GitHub Pages

Create an **empty, public repository named `portfolio`** under your GitHub account (do not initialize it with a README, license, or `.gitignore`, and do not fork another repository). From inside `portfolio/`, initialize git and push your workspace, replacing `YOUR-USERNAME` with your GitHub login:

```bash readonly
git init -b main
git add .
git commit -m "Initial portfolio site"
git remote add origin https://github.com/YOUR-USERNAME/portfolio.git
git push -u origin main
```

Next, enable GitHub Pages in your repository settings:

1. Open **Settings → Pages** in `https://github.com/YOUR-USERNAME/portfolio`.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Open **Actions → Deploy portfolio to GitHub Pages → Run workflow**, select your default branch (`main`), and wait for the workflow to finish building `dist/production/` and deploying the artifact. (Every subsequent push to `main` triggers the workflow automatically.)

Once the workflow succeeds, open your live public URL in a clean browser window (or incognito tab, with no local dev server running):

```text
https://YOUR-USERNAME.github.io/portfolio/
```

Verify three things as a cold visitor would:

- The page renders with your own name, headline, and styling — no `404` errors in DevTools Network or Console.
- Every project link opens cleanly and shows real, working output.
- The layout holds up on both a desktop viewport and a phone-sized viewport.

## 5. Prove the Loop with a Second Push

A portfolio only works if updating it is effortless. Make one concrete improvement right now so you know your publishing pipeline is repeatable:

1. Edit `apps/portfolio/profile.mjs` — add a second project entry, refine a project description, or link a newly published demo.
2. Preview the change locally with `npm run server-start`.
3. Commit and push to `main`:

```bash readonly
git add apps/portfolio/profile.mjs
git commit -m "Add second project to portfolio"
git push
```

4. Watch the Pages workflow complete in the **Actions** tab, then hard-refresh `https://YOUR-USERNAME.github.io/portfolio/` and confirm your update is live.

Once that second push lands cleanly, you have a durable personal publishing pipeline you control completely.

## 6. Grow Beyond a Static Showcase (With or Without a Coding Agent)

The biggest advantage of building your portfolio inside a Neo.mjs workspace shows up *after* day one. Instead of linking out to disconnected sandboxes, you can build real interactive applications right inside the same workspace and feature them directly from your portfolio:

- **Add a companion interactive app in the same workspace:** Run `npm run create-app` (or `npm run create-app-minimal`) from the root of `portfolio/` to scaffold a second app under `apps/` that shares the same engine install, build pipeline, and theme system.
- **Showcase real engineering depth:** Build an interactive data desk with virtualized rows ([Build an Order-Review Desk](./EnterpriseGrid.md)), a multi-pane dockable tool ([Your First Dock Layout](./DockLayoutsFirstLayout.md)), a reactive Kanban or Gantt planner ([Gantt Charts & Linked Tasks](../guides/datahandling/Gantt.md)), or a custom paired light/dark theme ([Styling and Theming](../guides/uibuildingblocks/StylingAndTheming.md)).
- **Pair with a coding agent cleanly:** Open the `portfolio/` workspace in your preferred AI coding harness. Because `AGENTS.md`, `CLAUDE.md`, and Neo's app skills are already present, you can ask your agent to scaffold a new interactive component, wire a `Neo.data.Store` or `Neo.state.Provider`, or add Playwright verification — while you steer the design, review every diff, and own the deployed result.

## Share What You Built

Your portfolio belongs to you — host it in your own repository, put the URL on your GitHub profile and resume, and keep iterating on it as your work grows. If you build a standout Neo.mjs portfolio or write up how you designed and shipped an interactive demo inside it, share the live link with the Neo.mjs community; standout projects and contributor write-ups are welcome candidates for community highlights and guest blog posts.

## Next Steps

- Understand every folder inside a Neo workspace and how custom components compose in [Creating Your First App](../gettingstarted/CreatingYourFirstApp.md).
- Learn how Neo's development and production workers resolve paths under any deployment prefix in [Build Architecture & Service Workers](../guides/advanced/BuildArchitecture.md).
- Add hash or pathname routes if your portfolio grows into multiple views using [Routing](./Routing.md).
