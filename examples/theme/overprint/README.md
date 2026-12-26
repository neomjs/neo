# Overprint · Sleeve press

Design a 12-inch record sleeve and its centre label. The studio opens in your system scheme. The settings panel starts in the opposite scheme.

[Open the press](./index.html) · [Light](./index.html?theme=neo-theme-overprint-light) · [Dark](./index.html?theme=neo-theme-overprint-dark)

## Pull a print

1. Set the title and artist. Choose **Waves**, **Peaks** or **Orbit**.
2. Open **Ink pair**. Move **Registration** to shift one plate against the other. Turn off **Halftone screen** for a solid sun or planet. **Remix** changes the artwork and keeps your type.
3. Press the expand icon to see the artwork flat. Switch between **Sleeve** and **Vinyl**. The export button saves the selected print as a self-contained SVG, with editable text. Type rendering depends on the viewer's fonts.
4. **Reset** restores the starting edition and leaves the themes in place.

## Try nesting

The sun or moon at the top changes the workspace. The palette beside **Press settings** changes only that panel. Choose **Neo Light** in a dark Overprint workspace. Open **Ink pair** again and check the face and the outline of the selected option. The picker mounts on the document body but belongs to the panel. Switching themes never changes the exported inks.

## Use the skin elsewhere

Add `neo-theme-overprint-light` and `neo-theme-overprint-dark` to the window's `themes` in `neo-config.json`. Set `theme: 'neo-theme-overprint-dark'` on a container to start a new boundary. Ordinary components use the same controls as the press. Compare them in the [Kitchen Sink](../kitchenSink/index.html?theme=neo-theme-overprint-light) or the [specimen](../specimen/index.html?light=neo-theme-overprint-light&dark=neo-theme-overprint-dark&theme=neo-theme-overprint-dark).

From a checkout with the Engine dependencies installed, run `npm run build-themes -- -n -e dev -t all` and `npm run server-start -- --no-open`. Open the server's `/examples/theme/overprint/` path. The [built-in themes guide](../../../learn/guides/uibuildingblocks/BuiltInThemes.md) covers the other families.
