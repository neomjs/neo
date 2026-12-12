# Read a theme on every component

The kitchen sink mounts every component family that has a theme sheet inside a desktop 3-column bento grid (`1×1`, `1×2`, `2×1`, `2×2` spans on elevated ADR 0044 surfaces) and repaints the whole page in any registered theme. Use it to author a theme and to judge whether it covers every widget.

Build the themes and start the development server from the Engine checkout.

```sh
npm run build-themes -- -n -e dev -t all
npm run server-start -- --no-open
```

Open [the kitchen sink](./index.html). The page loads every theme class in the generated `resources/theme-map.json`, grouping light/dark siblings into Theme Families (`Neo`, `Material`, `Blue Slate`, `Teal Alloy`, `Classic`, peer themes, plus single-scheme themes such as `Cyberpunk`) beside a 1-click light/dark scheme toggle. A switch repaints the page in place, so edits, selections and open pickers keep their state.

To start on one theme, add `?theme=<class>`, for example `index.html?theme=neo-theme-material-light`. Filter cards by keyword, the header category segmented control, or any card's category pill, follow each card's title to its API documentation or its workbench icon to its dedicated example, and open Display Settings (gear icon) to preview right-to-left (`dir="rtl"`) layout and live Engine density (`Compact`, `Default`, `Comfortable`).

The cards' own frame reads the theme's roles (`--neo-color-background-surface-raised`, `--neo-elevation-1`). Classic themes without role elevation fall back cleanly to their canvas border. Heavy below-the-fold cards (`Calendar`, `Code`, `Gantt`, `Grid`, `Scheduler`, `Table`, `Timeline`, `Tree Grid`) defer body instantiation via `Neo.main.addon.IntersectionObserver` (`rootMargin: '300px'`) or filter match, keeping their height placeholder stable and retaining live state once hydrated across theme, scheme, and density switches.

## Author a theme against it

Create a theme from theme Neo, build it, and read it here.

```sh
npm run create-theme -- --base theme-neo --name theme-my-pair --noquestions
npm run build-themes -- -n -e dev -t all
```

Its light/dark pair joins the Theme Family menu automatically. To compare one pair on a seeded scene for captures, use [the specimen](../specimen/README.md).
## Explore theme variables

Open the [Theme Variables Explorer](../variables/index.html) to browse semantic theme roles and component CSS hooks from the generated manifest.
