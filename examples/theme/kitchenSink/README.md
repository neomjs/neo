# Read a theme on every component

The kitchen sink mounts every component family that has a theme sheet, each in its states, and repaints the whole page in any registered theme. Use it to author a theme and to judge whether it covers every widget.

Build the themes and start the development server from the Engine checkout.

```sh
npm run build-themes -- -n -e dev -t all
npm run server-start -- --no-open
```

Open [the kitchen sink](./index.html). The page loads every theme class in the generated `resources/theme-map.json`, so a theme you build appears in the switcher with its scheme. A switch repaints the page in place, so edits and selections keep their state.

To start on one theme, add `?theme=<class>`, for example `index.html?theme=neo-theme-material-light`. Type in the filter to narrow the cards by family or purpose. The dialog, the sheet and the toast open from buttons on their cards, and tooltips show on hover.

The cards' own frame reads the theme's roles. The classic themes (Light, Dark and Cyberpunk) declare none, so there the cards show without a frame.

## Author a theme against it

Create a theme from theme Neo, build it, and read it here.

```sh
npm run create-theme -- --base theme-neo --name theme-my-pair --noquestions
npm run build-themes -- -n -e dev -t all
```

Its two classes join the switcher. To compare one pair on a seeded scene for captures, use [the specimen](../specimen/README.md).
