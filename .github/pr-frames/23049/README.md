# Amber Thread in use

The `base` and `final` directories contain full Chromium screenshots at 1280 × 840 and their computed-style measurements. The base is `d00bb2c47f`. The candidate is `df62a7fecd`, with the four reverse-face images refreshed at `ac3fe95cef`. All captures use a fresh browser context with reduced motion. The repaired action icons measure 4.22:1 in light and 3.28:1 in dark in both Circle workbenches.

- **Date and month.** In the Kitchen Sink, filter for Date. The fixture starts on December 9 and limits selection to December 3–22. The capture enables the picker's public `selectOnNavigate: false` option so December 9 stays selected as ArrowRight moves focus to December 10. December 2 is today and disabled in these frames. The separate `container` frames show December 15 selected on the composite date workbench.
- **Circle and list.** Both examples use their real records. The capture enables the optional selection model and uses the pointer and arrow key on a portrait. The base marks 12 portraits and the candidate marks one. The reverse side opens through the component's context-menu action.
- **Portal.** The comparison selects Country Statistics Grid, moves focus to the Lists & Galleries link and opens Circle from More components in Dev mode. The `portal-entry` frames show the top of the route before scrolling. The Portal preview adds Emmy's pair to its local app configuration. The public Portal still offers the Neo pair.

## Open the preview

From the Engine checkout on this evidence branch, run:

```sh
npm run build-themes -- -n -e dev -t all
node .github/pr-frames/23049/serve-preview.mjs
```

Open [Amber Thread light](http://127.0.0.1:23055/amber-light) or [Amber Thread dark](http://127.0.0.1:23055/amber-dark). Both use the normal Portal and read the theme preference only on this loopback origin. The date and Circle workbenches also accept their standard `?theme=neo-theme-emmy-light` and `?theme=neo-theme-emmy-dark` links.

To repeat the screenshots, start `npm run server-start -- --port 23054 --no-open` from the revision to capture, then run `node .github/pr-frames/23049/inspect.mjs final` from the evidence checkout with that server available. The capture writes to `tmp/amber-23049/final/`. For a baseline, supply `base` as the final argument.
