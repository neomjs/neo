import Base from '../../../../src/core/Base.mjs';

const
    DOTTED_IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/,
    FORBIDDEN_KEYS  = new Set(['__proto__', 'constructor', 'prototype']),
    MODULE_IMPORTS  = Object.freeze({
        Badge      : {alias: 'StatusBadge', path: 'neo.mjs/src/component/StatusBadge.mjs'},
        Button     : {alias: 'Button',      path: 'neo.mjs/src/button/Base.mjs'},
        Card       : {alias: 'Panel',       path: 'neo.mjs/src/container/Panel.mjs'},
        CheckBox   : {alias: 'CheckBox',    path: 'neo.mjs/src/form/field/CheckBox.mjs'},
        Column     : {alias: 'Container',   path: 'neo.mjs/src/container/Base.mjs'},
        Grid       : {alias: 'Grid',        path: 'neo.mjs/src/grid/Container.mjs'},
        NumberField: {alias: 'NumberField', path: 'neo.mjs/src/form/field/Number.mjs'},
        Row        : {alias: 'Container',   path: 'neo.mjs/src/container/Base.mjs'},
        Sparkline  : {alias: 'Sparkline',   path: 'neo.mjs/src/component/Sparkline.mjs'},
        StatusBadge: {alias: 'StatusBadge', path: 'neo.mjs/src/component/StatusBadge.mjs'},
        Tabs       : {alias: 'TabContainer',path: 'neo.mjs/src/tab/Container.mjs'},
        Text       : {alias: 'Label',       path: 'neo.mjs/src/component/Label.mjs'},
        TextField  : {alias: 'TextField',   path: 'neo.mjs/src/form/field/Text.mjs'}
    });

/**
 * @summary Portable URL-safe session codec and standalone `Neo.setupClass` ESM module exporter
 * for The Glass House.
 *
 * Encodes/decodes A2UI JSONL sessions into browser-worker-safe URL-safe base64 (zero Node-only
 * globals) and compiles any projected surface snapshot into clean, syntactically valid ESM source
 * ready for `npx neo-app`.
 *
 * @class Neo.examples.dashboard.glassHouse.engine.ArtifactCodec
 * @extends Neo.core.Base
 */
class ArtifactCodec extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.dashboard.glassHouse.engine.ArtifactCodec'
         * @protected
         */
        className: 'Neo.examples.dashboard.glassHouse.engine.ArtifactCodec'
    }

    /**
     * @summary Decodes a URL-safe base64 session string back into its validated session payload without throwing.
     * @param {String} encoded
     * @returns {{ok: Boolean, session: Object|null, error: String|null}}
     */
    static decodeSession(encoded) {
        if (typeof encoded !== 'string' || !encoded.trim()) {
            return {error: 'Empty session payload', ok: false, session: null}
        }

        try {
            const clean    = encoded.trim().replace(/^#/, '').replace(/^session=/, '');
            const standard = clean.replace(/-/g, '+').replace(/_/g, '/');
            const padded   = standard + '='.repeat((4 - (standard.length % 4)) % 4);
            const binary   = atob(padded);
            const bytes    = new Uint8Array(binary.length);

            for (let i = 0; i < binary.length; i++) {
                bytes[i] = binary.charCodeAt(i)
            }

            const json    = new TextDecoder().decode(bytes);
            const session = JSON.parse(json);

            if (!session || typeof session !== 'object' || typeof session.jsonl !== 'string') {
                return {error: 'Decoded session missing required jsonl string', ok: false, session: null}
            }

            return {error: null, ok: true, session}
        } catch (error) {
            return {error: error?.message || String(error), ok: false, session: null}
        }
    }

    /**
     * @summary Encodes a session object (`{title?, jsonl, meta?}`) into a UTF-8 URL-safe base64 string.
     * @param {Object} session
     * @param {String} session.jsonl
     * @param {Object} [session.meta]
     * @param {String} [session.title]
     * @returns {String}
     */
    static encodeSession({jsonl='', meta=null, title='Glass House Session'}={}) {
        const payload = JSON.stringify({
            jsonl  : String(jsonl),
            meta   : meta || null,
            title  : String(title),
            version: 1
        });
        const bytes  = new TextEncoder().encode(payload);
        let   binary = '';

        for (let i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i])
        }

        return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
    }

    /**
     * @summary Compiles a projected surface snapshot into a standalone ESM `Neo.setupClass` component module.
     * @param {Object} snapshot Output from `SurfaceProjector#getSurfaceSnapshot`
     * @param {Object} [options={}]
     * @param {String} [options.className='MyApp.view.ExportedSurface']
     * @param {String} [options.symbolName='ExportedSurface']
     * @returns {String}
     */
    static exportNeoModule(snapshot, {className='MyApp.view.ExportedSurface', symbolName='ExportedSurface'}={}) {
        const
            safeClass  = typeof className === 'string' && DOTTED_IDENT_RE.test(className) ? className : 'MyApp.view.ExportedSurface',
            safeSymbol = typeof symbolName === 'string' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(symbolName) ? symbolName : 'ExportedSurface',
            surfaceId  = String(snapshot?.surfaceId || 'surface'),
            components = Array.isArray(snapshot?.components) ? snapshot.components : [],
            byId       = new Map(components.map(def => [def.id, def])),
            importsMap = new Map([['Container', 'neo.mjs/src/container/Base.mjs']]),
            rootDef    = byId.get(snapshot?.rootId || 'root') || components[0] || null;

        const buildItemExpr = (def, depth=2, visited=new Set()) => {
            if (!def || visited.has(def.id)) {
                return '{}'
            }

            const nextVisited = new Set(visited);
            nextVisited.add(def.id);

            const
                imp    = Object.hasOwn(MODULE_IMPORTS, def.type)
                    ? MODULE_IMPORTS[def.type]
                    : {alias: 'Label', path: 'neo.mjs/src/component/Label.mjs'},
                indent = '    '.repeat(depth),
                inner  = '    '.repeat(depth + 1),
                lines  = [`${inner}module: ${imp.alias}`];

            importsMap.set(imp.alias, imp.path);

            if (def.type === 'Column') {
                lines.push(`${inner}layout: {ntype: 'vbox', align: 'stretch'}`)
            } else if (def.type === 'Row') {
                lines.push(`${inner}layout: {ntype: 'hbox', align: 'center'}`)
            }

            Object.entries(def.props || {}).forEach(([key, val]) => {
                if (key === 'children' || key === 'rows' || key === 'action' || FORBIDDEN_KEYS.has(key)) {
                    return
                }

                if (val && typeof val === 'object' && (val['@path'] || val.path)) {
                    return
                }

                const mappedKey = key === 'label' && (def.type === 'TextField' || def.type === 'NumberField')
                    ? 'labelText'
                    : key === 'label' && def.type === 'Button'
                        ? 'text'
                        : key;

                lines.push(`${inner}${JSON.stringify(mappedKey)}: ${JSON.stringify(val)}`)
            });

            if (Array.isArray(def.props?.children) && def.props.children.length > 0) {
                const childBlocks = def.props.children
                    .map(childId => byId.get(childId))
                    .filter(childDef => childDef && !nextVisited.has(childDef.id))
                    .map(childDef => buildItemExpr(childDef, depth + 2, nextVisited));

                if (childBlocks.length > 0) {
                    lines.push(`${inner}items: [\n${childBlocks.join(',\n')}\n${inner}]`)
                }
            }

            return `${indent}{\n${lines.join(',\n')}\n${indent}}`
        };

        const itemsSource = rootDef ? `[\n${buildItemExpr(rootDef, 3)}\n        ]` : '[]';
        const importLines = [...importsMap.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([alias, spec]) => `import ${alias} from '${spec}';`);

        return [
            ...importLines,
            '',
            '/**',
            ' * @summary Standalone Neo.mjs surface exported from The Glass House.',
            ` * @class ${safeClass}`,
            ' * @extends Neo.container.Base',
            ' */',
            `class ${safeSymbol} extends Container {`,
            '    static config = {',
            '        /**',
            `         * @member {String} className=${JSON.stringify(safeClass)}`,
            '         * @protected',
            '         */',
            `        className: ${JSON.stringify(safeClass)},`,
            '        /**',
            '         * @member {Object} layout={ntype:\'vbox\',align:\'stretch\'}',
            '         */',
            '        layout: {align: \'stretch\', ntype: \'vbox\'},',
            '        /**',
            '         * @member {String} surfaceId',
            '         */',
            `        surfaceId: ${JSON.stringify(surfaceId)},`,
            '        /**',
            '         * @member {Object[]} items',
            '         */',
            `        items: ${itemsSource}`,
            '    }',
            '}',
            '',
            `export default Neo.setupClass(${safeSymbol});`,
            ''
        ].join('\n')
    }
}

export default Neo.setupClass(ArtifactCodec);
