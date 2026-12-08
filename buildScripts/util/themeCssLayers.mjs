/**
 * @module buildScripts/util/themeCssLayers
 * @summary The cascade layer of each built theme sheet, and the PostCSS plugin that writes it.
 *
 * A sheet's layer follows from its folder, so `build-themes` and `watch-themes` call the same two
 * functions and a watched save writes the layer the full build writes. No sheet under
 * `resources/css` writes `@layer` itself: the plugin is the only writer there and rejects a sheet that does.
 */

import {kindOf} from './themeNameShapes.mjs';

/**
 * The cascade layers, weakest first. Every built sheet starts with this order statement, so the order
 * holds whichever sheet arrives first. `neo.vendor` is for vendor sheets loaded from outside
 * `resources/css`, which carry their own layer; `neo.apps` holds every sheet under an `apps` or `examples`
 * folder, so an app's rule wins without `!important`. Inside it, an app's base defaults, a theme's values for
 * the app and the app's own rules take three positions, so a theme's value beats the default whichever
 * arrives first. Rules inserted at runtime stay unlayered and win.
 * @type {String[]}
 */
export const LAYER_ORDER = Object.freeze([
    'neo.vendor',
    'neo.roles',
    'neo.base',
    'neo.theme',
    'neo.rules',
    'neo.apps.base',
    'neo.apps.theme',
    'neo.apps.rules'
]);

/**
 * @summary Returns the cascade layer of a built sheet from its folder.
 * @description An app's and an example's sheets sit in `neo.apps` whichever top folder holds them, so an
 * app's theme projection outranks the engine's theme values by layer, not by selector weight. The top folder
 * picks the position inside it: `theme-base` holds the app's defaults, a theme folder its values for the app,
 * and `src` the app's rules. Inside `theme-base`, `Global.css` enters `neo.roles` beside each theme's
 * `Global.css` so per-theme `--neo-global-*` values and classic `initial` declines outrank the zero-weight base
 * bindings regardless of arrival order.
 * @param {String} root The sheet's top folder under `resources/css`: `src`, `theme-base` or a theme folder.
 * @param {String} relativeFile The sheet's path inside that folder, e.g. `component/Base.css`.
 * @returns {String} One of {@link LAYER_ORDER}.
 */
export function cascadeLayer(root, relativeFile) {
    const parts = relativeFile.split(/[\\/]/).filter(Boolean);

    if (parts[0] === 'apps' || parts[0] === 'examples') {
        return root === 'src' ? 'neo.apps.rules' : root === 'theme-base' ? 'neo.apps.base' : 'neo.apps.theme'
    }

    if (root === 'src') {
        return 'neo.rules'
    }

    if (root === 'theme-base') {
        return parts.length === 1 && parts[0] === 'Global.css' ? 'neo.roles' : 'neo.base'
    }

    return parts.length === 1 && parts[0] === 'Global.css' ? 'neo.roles' : 'neo.theme'
}

/**
 * @summary Returns whether a cascade layer re-applies theme variable overrides at `.neo-theme-scope`.
 * @param {String} layer Cascade layer name from {@link cascadeLayer}.
 * @returns {Boolean}
 */
export function isScopedThemeLayer(layer) {
    return layer === 'neo.theme' || layer === 'neo.apps.theme'
}

/**
 * @summary The ordered set of real theme boundaries. A role-only scope keeps its enclosing theme.
 * @param {Object|null} themes The class-to-folder section of a theme map.
 * @returns {String[]}
 */
export function themeBoundarySelectors(themes) {
    return Object.keys(themes || {}).filter(name => /^neo-theme-[\w-]+$/.test(name) && name !== 'neo-theme-scope')
        .sort().map(name => '.' + name)
}

/**
 * @summary Re-evaluates a theme's component or app bindings against local roles until the next real theme boundary.
 * Palette and role rules (such as a product palette's `Global.css`) are left unscoped so a nested role-only scope
 * never overwrites an ancestor's inline roles. Browsers without native `@scope` read the original theme rule.
 * In supporting browsers the equal-weight scoped rule wins by proximity. Emitting it first also directs CSSOM
 * edits to that scheme's role scopes.
 * @param {Object} root PostCSS root.
 * @param {String[]} boundaries Real class selectors.
 * @param {Function} AtRule PostCSS at-rule constructor.
 */
function scopeWidgetBindings(root, boundaries, AtRule) {
    const limit = ':is(' + boundaries.join(', ') + ')';

    for (const rule of [...root.nodes]) {
        if (rule.type !== 'rule' || !rule.nodes.every(node => {
            if (node.type === 'comment') return true;
            if (node.type !== 'decl' || !node.prop.startsWith('--')) return false;

            const kind = kindOf(node.prop);
            return kind !== 'palette' && kind !== 'role'
        })) continue;

        const where  = rule.selector.match(/^:where\(([^()]*)\)$/),
              owners = (where ? where[1] : rule.selector).split(',').map(owner => owner.trim()),
              names  = owners.map(owner => owner.replace(/^:root\s+/, ''));

        if (!names.every(name => boundaries.includes(name))) continue;

        for (const [i, owner] of owners.entries()) {
            const name  = names[i],
                  scope = new AtRule({name: 'scope', params: `(${owner}) to (${limit})`, source: rule.source});

            let selector = `:where(:scope)${name}, .neo-theme-scope`;
            if (where) selector = `:where(:scope${name}), :where(.neo-theme-scope)`;
            else if (owner !== name) selector = `:scope${name}, :scope .neo-theme-scope`;
            rule.before(scope.append(rule.clone({selector})))
        }
    }
}

/**
 * @summary PostCSS plugin: wraps a sheet's rules in its cascade layer and starts the sheet with the
 * order statement.
 * @description The plugin moves the syntax tree's nodes into one layer block instead of prepending text,
 * so a source map keeps its lines. `@charset` stays first, and an `@import` stays at the top level, because
 * an import inside a layer block is never fetched. A relative import resolves to another built sheet,
 * which enters its own layer once.
 * @param {Object} options
 * @param {String} options.layer The sheet's layer, from {@link cascadeLayer}.
 * @param {String[]} [options.boundaries] Real theme boundary selectors from {@link themeBoundarySelectors}.
 * @returns {Object} The PostCSS plugin.
 */
export function cascadeLayerPlugin({layer, boundaries = []}) {
    return {
        postcssPlugin: 'neo-cascade-layer',
        Once(root, {AtRule}) {
            root.walkAtRules('layer', node => {
                throw node.error('A sheet under resources/css writes no @layer: the theme build writes its layer (ADR 0044, I3)')
            });

            if (isScopedThemeLayer(layer) && boundaries.length) scopeWidgetBindings(root, boundaries, AtRule);

            // The generated nodes take the sheet's own span, so the map's only source stays the sheet
            const {source} = root,
                  isHead   = node => node.type === 'atrule' && (node.name === 'charset' || node.name === 'import'),
                  body     = root.nodes.filter(node => !isHead(node)),
                  charset  = root.nodes.find(node => node.type === 'atrule' && node.name === 'charset'),
                  order    = new AtRule({name: 'layer', params: LAYER_ORDER.join(', '), source});

            if (body.length > 0) {
                root.append(new AtRule({name: 'layer', params: layer, raws: {between: ' '}, source}).append(body))
            }

            charset ? charset.after(order) : root.prepend(order);
            root.raws.semicolon = true
        }
    }
}

cascadeLayerPlugin.postcss = true;
