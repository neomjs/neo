import fs                                             from 'node:fs';
import postcss                                        from 'postcss';
import {effectiveThemeGlobals, walkThemeDeclarations} from './themeCss.mjs';
import {createSchemeColorReader}                      from './themePaletteContrast.mjs';

/**
 * @summary Resolves the picker miniature's four paints while building the theme catalog. A chooser can display
 * a theme before its stylesheets are requested. Unresolved workspace palettes keep their named choice.
 * @param {Object} options Effective CSS roots and class-to-folder mapping for this build.
 * @returns {Object} Theme class to canvas, surface, ink and accent CSS colors.
 */
export function resolveThemePreviews({cssRoots, themes}) {
    const globals  = effectiveThemeGlobals(cssRoots),
          sheets   = new Map(),
          previews = {};

    for (const [theme, folders] of Object.entries(themes)) {
        const values = new Map();
        for (const folder of folders) {
            const file = globals.get(folder);
            if (!file) continue;

            if (!sheets.has(file)) {
                const declarations = new Map(), css = postcss.parse(fs.readFileSync(file, 'utf8'));
                walkThemeDeclarations(css, /^--/, (name, prop, value) => {
                    if (!declarations.has(name)) declarations.set(name, new Map());
                    declarations.get(name).set(prop, value)
                });
                sheets.set(file, declarations)
            }
            for (const [key, value] of sheets.get(file).get(theme) || []) values.set(key, value)
        }

        const scheme = values.get('--neo-color-scheme');
        if (scheme !== 'light' && scheme !== 'dark') continue;
        const read    = createSchemeColorReader(values, scheme),
              preview = {};
        for (const [key, role] of Object.entries({
            canvas: 'background-canvas', surface: 'background-surface-raised', ink: 'text-default', accent: 'background-accent'
        })) {
            const color = read('--neo-color-' + role);
            if (color) {
                const bytes = color.rgba.map(value => Math.round(Math.max(0, Math.min(1, value)) * 255));
                if (bytes[3] === 255) bytes.pop();
                preview[key] = '#' + bytes.map(byte => byte.toString(16).padStart(2, '0')).join('')
            }
        }
        if (Object.keys(preview).length === 4) previews[theme] = preview
    }
    return previews
}
