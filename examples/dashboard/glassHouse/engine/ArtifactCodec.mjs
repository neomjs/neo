import Base          from '../../../../src/core/Base.mjs';
import SurfaceRecord from './SurfaceRecord.mjs';

const
    DOTTED_IDENT_RE  = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/,
    FORBIDDEN_KEYS   = new Set(['__proto__', 'constructor', 'prototype']),
    SAFE_COLUMN_KEYS = new Set(['cellAlign', 'dataField', 'flex', 'headerAlign', 'maxWidth', 'minWidth', 'sortable', 'text', 'width']),
    STATUS_STATES    = new Set(['alert', 'error', 'info', 'neutral', 'success']),
    MODULE_IMPORTS   = Object.freeze({
        Badge      : {alias: 'StatusBadge',  className: 'Neo.component.StatusBadge', modulePath: 'src/component/StatusBadge.mjs', path: 'neo.mjs/src/component/StatusBadge.mjs'},
        Button     : {alias: 'Button',       className: 'Neo.button.Base',           modulePath: 'src/button/Base.mjs',           path: 'neo.mjs/src/button/Base.mjs'},
        Card       : {alias: 'Panel',        className: 'Neo.container.Panel',       modulePath: 'src/container/Panel.mjs',       path: 'neo.mjs/src/container/Panel.mjs'},
        CheckBox   : {alias: 'CheckBox',     className: 'Neo.form.field.CheckBox',   modulePath: 'src/form/field/CheckBox.mjs',   path: 'neo.mjs/src/form/field/CheckBox.mjs'},
        Column     : {alias: 'Container',    className: 'Neo.container.Base',        modulePath: 'src/container/Base.mjs',        path: 'neo.mjs/src/container/Base.mjs'},
        Grid       : {alias: 'Grid',         className: 'Neo.grid.Container',        modulePath: 'src/grid/Container.mjs',        path: 'neo.mjs/src/grid/Container.mjs'},
        NumberField: {alias: 'NumberField',  className: 'Neo.form.field.Number',     modulePath: 'src/form/field/Number.mjs',     path: 'neo.mjs/src/form/field/Number.mjs'},
        Row        : {alias: 'Container',    className: 'Neo.container.Base',        modulePath: 'src/container/Base.mjs',        path: 'neo.mjs/src/container/Base.mjs'},
        Sparkline  : {alias: 'Sparkline',    className: 'Neo.component.Sparkline',   modulePath: 'src/component/Sparkline.mjs',   path: 'neo.mjs/src/component/Sparkline.mjs'},
        StatusBadge: {alias: 'StatusBadge',  className: 'Neo.component.StatusBadge', modulePath: 'src/component/StatusBadge.mjs', path: 'neo.mjs/src/component/StatusBadge.mjs'},
        Tabs       : {alias: 'TabContainer', className: 'Neo.tab.Container',         modulePath: 'src/tab/Container.mjs',         path: 'neo.mjs/src/tab/Container.mjs'},
        Text       : {alias: 'Label',        className: 'Neo.component.Label',       modulePath: 'src/component/Label.mjs',       path: 'neo.mjs/src/component/Label.mjs'},
        TextField  : {alias: 'TextField',    className: 'Neo.form.field.Text',       modulePath: 'src/form/field/Text.mjs',       path: 'neo.mjs/src/form/field/Text.mjs'}
    }),
    BLUEPRINT_CLASS_ALLOWLIST = new Set(Object.values(MODULE_IMPORTS).map(entry => entry.className));

/**
 * @summary Portable URL-safe session codec, live Neural Link `toJSON()` / `vdom`+`vnode` exporter,
 * native `{modules, items}` JSON Blueprint compiler, and standalone `Neo.setupClass` ESM module exporter
 * for The Glass House.
 *
 * Encodes/decodes A2UI JSONL sessions into browser-worker-safe URL-safe base64 (zero Node-only
 * globals), exports live mutated component state into Neo JSON Blueprints (`Container#loadItems`),
 * live `ComponentService` `toJSON()` instance graphs, live `vdom`/`vnode` JSON trees, and runnable
 * `Neo.setupClass` ESM source without mutating live component references.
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
     * @summary Builds the canonical sanitized `{columns, rowHeight, store, totalRows}` spec for a projected Grid
     * so `exportNeoBlueprint()` and `exportNeoModule()` emit identical bounded row and column contracts.
     * @param {Object} [props={}]
     * @param {Number} [maxGridRows=25]
     * @returns {{columns: Object[], rowHeight: Number, store: Object, totalRows: Number}}
     * @protected
     */
    static buildGridSpec(props={}, maxGridRows=25) {
        let limit     = Number.isInteger(maxGridRows) && maxGridRows >= 0 ? maxGridRows : 25,
            rawRows   = Array.isArray(props.rows) ? props.rows : (Array.isArray(props.data) ? props.data : []),
            rows      = rawRows.slice(0, limit).map(row => ArtifactCodec.sanitizeJsonValue(row)),
            totalRows = Number.isInteger(props.totalRows) ? props.totalRows : rawRows.length,
            columns   = Array.isArray(props.columns) && props.columns.length > 0
                ? props.columns.map(col => {
                    let clean = {};
                    if (col && typeof col === 'object') {
                        Object.entries(col).forEach(([key, val]) => {
                            if (SAFE_COLUMN_KEYS.has(key)) {
                                clean[key] = ArtifactCodec.sanitizeJsonValue(val)
                            }
                        })
                    }
                    return clean
                })
                : [
                    {dataField: 'service',   text: 'Service'},
                    {dataField: 'region',    text: 'Region'},
                    {dataField: 'latencyMs', text: 'Latency (ms)'},
                    {dataField: 'status',    text: 'Status'}
                ];

        return {
            columns,
            rowHeight: Number.isFinite(props.rowHeight) ? props.rowHeight : 32,
            store    : {
                data       : rows,
                keyProperty: 'id',
                model      : {fields: ArtifactCodec.sanitizeJsonValue(SurfaceRecord.config.fields)}
            },
            totalRows
        }
    }

    /**
     * @summary Deep-clones a value into plain JSON-safe structures, stripping forbidden prototype keys,
     * functions, symbols, and cyclic references without mutating the source object.
     * @param {*} value
     * @param {WeakSet} [seen=new WeakSet()]
     * @returns {*}
     * @protected
     */
    static sanitizeJsonValue(value, seen=new WeakSet()) {
        if (value === null || typeof value === 'boolean' || typeof value === 'string') {
            return value
        }

        if (typeof value === 'number') {
            return Number.isFinite(value) ? value : null
        }

        if (typeof value !== 'object') {
            return undefined
        }

        if (seen.has(value)) {
            return '[Circular]'
        }

        seen.add(value);

        try {
            if (Array.isArray(value)) {
                return value.map(item => {
                    let clean = ArtifactCodec.sanitizeJsonValue(item, seen);
                    return clean === undefined ? null : clean
                })
            }

            let out = {};

            Object.entries(value).forEach(([key, val]) => {
                if (FORBIDDEN_KEYS.has(key)) {
                    return
                }

                let clean = ArtifactCodec.sanitizeJsonValue(val, seen);
                if (clean !== undefined) {
                    out[key] = clean
                }
            });

            return out
        } finally {
            seen.delete(value)
        }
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
            let clean    = encoded.trim().replace(/^#/, '').replace(/^session=/, ''),
                standard = clean.replace(/-/g, '+').replace(/_/g, '/'),
                padded   = standard + '='.repeat((4 - (standard.length % 4)) % 4),
                binary   = atob(padded),
                bytes    = new Uint8Array(binary.length),
                json, session;

            for (let i = 0; i < binary.length; i++) {
                bytes[i] = binary.charCodeAt(i)
            }

            json    = new TextDecoder().decode(bytes);
            session = JSON.parse(json);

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
        let payload = JSON.stringify({
                jsonl  : String(jsonl),
                meta   : meta || null,
                title  : String(title),
                version: 1
            }),
            bytes   = new TextEncoder().encode(payload),
            binary  = '';

        for (let i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i])
        }

        return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
    }

    /**
     * @summary Exports the live Neural Link `toJSON()` component tree from `ComponentService#getComponentTree({lean: false})`
     * paired with `stateProvider.toJSON()` as a formatted JSON string without mutating any live component references.
     * @param {Neo.component.Base} rootComponent
     * @param {Object} [options={}]
     * @param {Object} [options.aiClient] Live `Neo.ai.Client` singleton exposing `services.component`
     * @param {Number} [options.depth=-1] Optional max traversal depth (`-1` for full subtree)
     * @param {Neo.state.Provider|null} [options.stateProvider=null]
     * @returns {String}
     */
    static exportLiveInstanceTree(rootComponent, {aiClient=null, depth=-1, stateProvider=null}={}) {
        if (!rootComponent || rootComponent.isDestroyed) {
            throw new Error('exportLiveInstanceTree requires a live rootComponent')
        }

        let componentService = aiClient?.services?.component,
            params, tree, providerJson, payload;

        if (!componentService || typeof componentService.getComponentTree !== 'function') {
            throw new Error('exportLiveInstanceTree requires an initialized aiClient.services.component')
        }

        params = {lean: false, rootId: rootComponent.id};

        if (Number.isInteger(depth) && depth > 0) {
            params.depth = depth
        }

        ({tree}      = componentService.getComponentTree(params));
        providerJson = stateProvider && !stateProvider.isDestroyed && typeof stateProvider.toJSON === 'function'
            ? stateProvider.toJSON()
            : null;

        payload = {
            capturedAt   : new Date().toISOString(),
            format       : 'neo.live.toJSON.v1',
            rootId       : rootComponent.id,
            stateProvider: ArtifactCodec.sanitizeJsonValue(providerJson),
            tree         : ArtifactCodec.sanitizeJsonValue(tree)
        };

        return JSON.stringify(payload, null, 2)
    }

    /**
     * @summary Compiles a live-state surface snapshot into Neo's native `{modules, items}` JSON Blueprint format
     * consumable by `Neo.container.Base#loadItems` / `container.add(blueprint.items)` with zero build step.
     *
     * Strips runtime `id`/`parentId` and internal composite parts so a fresh live copy can mount right beside
     * the original surface without ID collisions, while preserving every live mutated field, badge, sparkline,
     * label, checkbox, and bounded grid store state.
     *
     * @param {Object} snapshot Output from `SurfaceProjector#getSurfaceSnapshot(surfaceId, {includeLiveState: true})`
     * @param {Object} [options={}]
     * @param {Number} [options.maxGridRows=25] Maximum grid rows serialized per Grid store
     * @returns {String} Pretty-printed JSON Blueprint string
     */
    static exportNeoBlueprint(snapshot, {maxGridRows=25}={}) {
        let components          = Array.isArray(snapshot?.components) ? snapshot.components : [],
            byId                = new Map(components.map(def => [def.id, def])),
            modulesSet          = new Set(),
            rootDef             = byId.get(snapshot?.rootId || 'root') || components[0] || null,
            totalGridRows       = 0,
            isUnresolvedBinding = val => Boolean(val && typeof val === 'object' && (val['@path'] || val.path)),
            buildItem           = (def, visited=new Set()) => {
                if (!def || visited.has(def.id)) {
                    return null
                }

                let nextVisited = new Set(visited),
                    entry       = Object.hasOwn(MODULE_IMPORTS, def.type)
                        ? MODULE_IMPORTS[def.type]
                        : MODULE_IMPORTS.Text,
                    props       = def.props || {},
                    item        = {className: entry.className},
                    extraCls    = props.cls ? (Array.isArray(props.cls) ? props.cls.map(String) : [String(props.cls)]) : [];

                nextVisited.add(def.id);
                modulesSet.add(entry.modulePath);

                if (props.flex !== undefined)   item.flex   = ArtifactCodec.sanitizeJsonValue(props.flex);
                if (props.height !== undefined) item.height = ArtifactCodec.sanitizeJsonValue(props.height);
                if (props.width !== undefined)  item.width  = ArtifactCodec.sanitizeJsonValue(props.width);
                if (props.disabled === true)    item.disabled = true;

                if (props.style && typeof props.style === 'object' && !isUnresolvedBinding(props.style)) {
                    item.style = ArtifactCodec.sanitizeJsonValue(props.style)
                }

                switch (def.type) {
                    case 'Column':
                        item.cls    = ['gh-a2ui-column', ...extraCls];
                        item.layout = {align: typeof props.align === 'string' ? props.align : 'stretch', ntype: 'vbox'};
                        break;

                    case 'Row':
                        item.cls    = ['gh-a2ui-row', ...extraCls];
                        item.flex   = item.flex ?? 'none';
                        item.layout = {align: typeof props.align === 'string' ? props.align : 'center', ntype: 'hbox', wrap: 'wrap'};
                        break;

                    case 'Card':
                        item.cls    = ['gh-a2ui-card', ...extraCls];
                        item.flex   = item.flex ?? 'none';
                        item.layout = {align: 'stretch', ntype: 'vbox'};

                        if (props.title && !isUnresolvedBinding(props.title)) {
                            item.headers = [{
                                dock : 'top',
                                items: [{ntype: 'label', text: String(props.title)}]
                            }]
                        }
                        break;

                    case 'Tabs':
                        item.cls         = ['gh-a2ui-tabs', ...extraCls];
                        item.activeIndex = Number.isInteger(props.activeIndex) ? props.activeIndex : 0;
                        break;

                    case 'Text': {
                        let variant = typeof props.variant === 'string' ? props.variant : 'body';
                        item.cls  = ['gh-a2ui-text', `gh-text-${variant}`, ...extraCls];
                        item.flex = item.flex ?? 'none';
                        item.text = !isUnresolvedBinding(props.text) && props.text != null ? String(props.text) : '';
                        break
                    }

                    case 'Button':
                        item.cls  = ['gh-a2ui-button', ...extraCls];
                        item.flex = item.flex ?? 'none';
                        item.text = !isUnresolvedBinding(props.label ?? props.text) && (props.label ?? props.text) != null
                            ? String(props.label ?? props.text)
                            : '';
                        if (typeof props.iconCls === 'string' && props.iconCls) item.iconCls = props.iconCls;
                        if (typeof props.ui === 'string' && props.ui)           item.ui      = props.ui;
                        break;

                    case 'TextField':
                        item.cls  = ['gh-a2ui-textfield', ...extraCls];
                        item.flex = item.flex ?? 'none';
                        if (props.labelWidth !== undefined) item.labelWidth = ArtifactCodec.sanitizeJsonValue(props.labelWidth);
                        if (typeof props.clearable === 'boolean') item.clearable = props.clearable;
                        if (props.label !== undefined && !isUnresolvedBinding(props.label)) item.labelText = String(props.label);
                        if (props.placeholder !== undefined && !isUnresolvedBinding(props.placeholder)) item.placeholderText = String(props.placeholder);
                        if (Object.hasOwn(props, 'value') && !isUnresolvedBinding(props.value) && props.value !== undefined) {
                            item.value = String(props.value)
                        }
                        break;

                    case 'NumberField':
                        item.cls  = ['gh-a2ui-numberfield', ...extraCls];
                        item.flex = item.flex ?? 'none';
                        if (props.labelWidth !== undefined) item.labelWidth = ArtifactCodec.sanitizeJsonValue(props.labelWidth);
                        if (props.label !== undefined && !isUnresolvedBinding(props.label)) item.labelText = String(props.label);
                        if (Number.isFinite(props.minValue)) item.minValue = props.minValue;
                        if (Number.isFinite(props.maxValue)) item.maxValue = props.maxValue;
                        if (Number.isFinite(props.stepSize)) item.stepSize = props.stepSize;
                        if (Object.hasOwn(props, 'value') && !isUnresolvedBinding(props.value) && props.value !== undefined) {
                            if (props.value === null || props.value === '') {
                                item.value = null
                            } else {
                                let num = Number(props.value);
                                if (Number.isFinite(num)) item.value = num
                            }
                        }
                        break;

                    case 'CheckBox':
                        item.cls        = ['gh-a2ui-checkbox', ...extraCls];
                        item.flex       = item.flex ?? 'none';
                        item.labelWidth = props.labelWidth ?? 'auto';
                        if (props.label !== undefined && !isUnresolvedBinding(props.label)) item.labelText = String(props.label);
                        if (Object.hasOwn(props, 'checked') && !isUnresolvedBinding(props.checked)) {
                            item.checked = Boolean(props.checked)
                        } else if (Object.hasOwn(props, 'value') && !isUnresolvedBinding(props.value)) {
                            item.checked = Boolean(props.value)
                        }
                        break;

                    case 'Badge':
                    case 'StatusBadge': {
                        let rawState = !isUnresolvedBinding(props.state) ? String(props.state || 'neutral') : 'neutral',
                            state    = STATUS_STATES.has(rawState) ? rawState : 'neutral',
                            labelKey = `label${state[0].toUpperCase()}${state.slice(1)}`;

                        item.cls   = ['gh-a2ui-badge', ...extraCls];
                        item.flex  = item.flex ?? 'none';
                        item.state = state;

                        ['labelAlert', 'labelError', 'labelInfo', 'labelNeutral', 'labelSuccess'].forEach(key => {
                            if (typeof props[key] === 'string' && props[key].length > 0) {
                                item[key] = props[key]
                            }
                        });

                        if (!item[labelKey] && !isUnresolvedBinding(props.label ?? props.text) && (props.label ?? props.text) != null) {
                            item[labelKey] = String(props.label ?? props.text)
                        }
                        break
                    }

                    case 'Sparkline': {
                        let vals = Array.isArray(props.values) ? props.values.map(Number).filter(Number.isFinite) : [];
                        item.cls           = ['gh-a2ui-sparkline', ...extraCls];
                        item.flex          = item.flex ?? 'none';
                        item.usePulse      = Boolean(props.usePulse);
                        item.useTransition = Boolean(props.useTransition);
                        item.values        = vals;
                        break
                    }

                    case 'Grid': {
                        let {columns, rowHeight, store, totalRows} = ArtifactCodec.buildGridSpec(props, maxGridRows);

                        totalGridRows  = totalRows;
                        item.cls       = ['gh-a2ui-grid', ...extraCls];
                        item.columns   = columns;
                        item.rowHeight = rowHeight;
                        item.store     = store;
                        break
                    }

                    default:
                        item.cls  = ['gh-a2ui-fallback', ...extraCls];
                        item.text = `[${def.catalogId || 'custom'}:${def.type}]`;
                        break
                }

                if (Array.isArray(props.children) && props.children.length > 0) {
                    let childItems = props.children
                        .map(childId => byId.get(childId))
                        .filter(childDef => childDef && !nextVisited.has(childDef.id))
                        .map(childDef => buildItem(childDef, nextVisited))
                        .filter(Boolean);

                    if (childItems.length > 0) {
                        item.items = childItems
                    }
                }

                return ArtifactCodec.sanitizeJsonValue(item)
            },
            rootItem            = rootDef ? buildItem(rootDef) : null,
            blueprint           = {
                modules: [...modulesSet].sort((a, b) => a.localeCompare(b)),
                items  : rootItem ? [rootItem] : [],
                meta   : {
                    capturedAt      : snapshot?.capturedAt || new Date().toISOString(),
                    format          : 'neo.json-blueprint.v1',
                    includeLiveState: Boolean(snapshot?.includeLiveState),
                    surfaceId       : String(snapshot?.surfaceId || 'surface'),
                    totalGridRows
                }
            };

        return JSON.stringify(blueprint, null, 2)
    }

    /**
     * @summary Compiles a projected surface snapshot (including live mutated state when present) into a
     * standalone ESM `Neo.setupClass` component module.
     * @param {Object} snapshot Output from `SurfaceProjector#getSurfaceSnapshot`
     * @param {Object} [options={}]
     * @param {String} [options.className='MyApp.view.ExportedSurface']
     * @param {Number} [options.maxGridRows=25] Maximum grid rows serialized per Grid store
     * @param {String} [options.symbolName='ExportedSurface']
     * @returns {String}
     */
    static exportNeoModule(snapshot, {className='MyApp.view.ExportedSurface', maxGridRows=25, symbolName='ExportedSurface'}={}) {
        let safeClass     = typeof className === 'string' && DOTTED_IDENT_RE.test(className) ? className : 'MyApp.view.ExportedSurface',
            safeSymbol    = typeof symbolName === 'string' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(symbolName) ? symbolName : 'ExportedSurface',
            surfaceId     = String(snapshot?.surfaceId || 'surface'),
            components    = Array.isArray(snapshot?.components) ? snapshot.components : [],
            byId          = new Map(components.map(def => [def.id, def])),
            importsMap    = new Map([['Container', 'neo.mjs/src/container/Base.mjs']]),
            rootDef       = byId.get(snapshot?.rootId || 'root') || components[0] || null,
            buildItemExpr = (def, depth=2, visited=new Set()) => {
                if (!def || visited.has(def.id)) {
                    return '{}'
                }

                let nextVisited = new Set(visited),
                    imp         = Object.hasOwn(MODULE_IMPORTS, def.type)
                        ? MODULE_IMPORTS[def.type]
                        : {alias: 'Label', path: 'neo.mjs/src/component/Label.mjs'},
                    indent      = '    '.repeat(depth),
                    inner       = '    '.repeat(depth + 1),
                    lines       = [`${inner}module: ${imp.alias}`];

                nextVisited.add(def.id);
                importsMap.set(imp.alias, imp.path);

                if (def.type === 'Column') {
                    lines.push(`${inner}layout: {ntype: 'vbox', align: 'stretch'}`)
                } else if (def.type === 'Row') {
                    lines.push(`${inner}layout: {ntype: 'hbox', align: 'center'}`)
                }

                Object.entries(def.props || {}).forEach(([key, val]) => {
                    if (key === 'children' || key === 'rows' || key === 'data' || key === 'totalRows' || key === 'action' || FORBIDDEN_KEYS.has(key)) {
                        return
                    }

                    if (def.type === 'Grid' && (key === 'columns' || key === 'rowHeight')) {
                        return
                    }

                    if (key === 'disabled' && val === false) {
                        return
                    }

                    if (val && typeof val === 'object' && (val['@path'] || val.path)) {
                        return
                    }

                    if (typeof val === 'function' || val === undefined) {
                        return
                    }

                    let mappedKey = key === 'label' && (def.type === 'TextField' || def.type === 'NumberField' || def.type === 'CheckBox')
                            ? 'labelText'
                            : key === 'placeholder' && def.type === 'TextField'
                                ? 'placeholderText'
                                : key === 'label' && def.type === 'Button'
                                    ? 'text'
                                    : key,
                        safeVal   = ArtifactCodec.sanitizeJsonValue(val);

                    lines.push(`${inner}${JSON.stringify(mappedKey)}: ${JSON.stringify(safeVal)}`)
                });

                if (def.type === 'Grid') {
                    let {columns, rowHeight, store} = ArtifactCodec.buildGridSpec(def.props, maxGridRows);
                    lines.push(`${inner}"columns": ${JSON.stringify(columns)}`);
                    lines.push(`${inner}"rowHeight": ${JSON.stringify(rowHeight)}`);
                    lines.push(`${inner}"store": ${JSON.stringify(store)}`)
                }

                if (Array.isArray(def.props?.children) && def.props.children.length > 0) {
                    let childBlocks = def.props.children
                        .map(childId => byId.get(childId))
                        .filter(childDef => childDef && !nextVisited.has(childDef.id))
                        .map(childDef => buildItemExpr(childDef, depth + 2, nextVisited));

                    if (childBlocks.length > 0) {
                        lines.push(`${inner}items: [\n${childBlocks.join(',\n')}\n${inner}]`)
                    }
                }

                return `${indent}{\n${lines.join(',\n')}\n${indent}}`
            },
            itemsSource   = rootDef ? `[\n${buildItemExpr(rootDef, 3)}\n        ]` : '[]',
            importLines   = [...importsMap.entries()]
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

    /**
     * @summary Exports the live persistent `vdom` and `vnode` JSON trees from `ComponentService#getVdomVnode({rootId})`.
     * @param {Neo.component.Base} rootComponent
     * @param {Object} [options={}]
     * @param {Object} [options.aiClient] Live `Neo.ai.Client` singleton exposing `services.component`
     * @param {Number} [options.depth] Optional max VDOM/VNode tree depth
     * @returns {String}
     */
    static exportVdomVnode(rootComponent, {aiClient=null, depth}={}) {
        if (!rootComponent || rootComponent.isDestroyed) {
            throw new Error('exportVdomVnode requires a live rootComponent')
        }

        let componentService = aiClient?.services?.component,
            vdom, vnode, payload;

        if (!componentService || typeof componentService.getVdomVnode !== 'function') {
            throw new Error('exportVdomVnode requires an initialized aiClient.services.component')
        }

        ({vdom, vnode} = componentService.getVdomVnode({depth, rootId: rootComponent.id}));

        payload = {
            capturedAt: new Date().toISOString(),
            format    : 'neo.live.vdom-vnode.v1',
            rootId    : rootComponent.id,
            vdom      : ArtifactCodec.sanitizeJsonValue(vdom),
            vnode     : ArtifactCodec.sanitizeJsonValue(vnode)
        };

        return JSON.stringify(payload, null, 2)
    }

    /**
     * @summary Parses and validates a JSON Blueprint (`{modules, items}`) for safe mounting into a live container.
     *
     * Strips forbidden keys, enforces the allowlisted Neo component `className` set, forwards `appName` onto
     * root items, and optionally attaches safe HTML-escaping cell renderers onto `Neo.grid.Container` columns.
     *
     * @param {String|Object} blueprintInput
     * @param {Object} [options={}]
     * @param {String|null} [options.appName=null]
     * @param {Function|null} [options.gridCellRenderer=null]
     * @param {Function|null} [options.gridStatusRenderer=null]
     * @returns {{items: Object[], meta: Object|null, modules: String[]}}
     */
    static prepareBlueprintForMount(blueprintInput, {appName=null, gridCellRenderer=null, gridStatusRenderer=null}={}) {
        let parsed = typeof blueprintInput === 'string' ? JSON.parse(blueprintInput) : blueprintInput,
            sanitizeItem;

        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) {
            throw new Error('Invalid Neo JSON Blueprint: expected an object with an items array')
        }

        sanitizeItem = (raw, isRoot=false) => {
            if (!raw || typeof raw !== 'object') {
                return null
            }

            if (!BLUEPRINT_CLASS_ALLOWLIST.has(raw.className)) {
                throw new Error(`Disallowed blueprint className: ${String(raw.className)}`)
            }

            let item = ArtifactCodec.sanitizeJsonValue(raw);

            if (isRoot && appName) {
                item.appName = appName
            }

            if (item.className === 'Neo.grid.Container' && Array.isArray(item.columns)) {
                item.columns = item.columns.map(col => {
                    let next = {...col};
                    if (next.dataField === 'status' && typeof gridStatusRenderer === 'function') {
                        next.renderer = gridStatusRenderer
                    } else if (typeof gridCellRenderer === 'function') {
                        next.renderer = gridCellRenderer
                    }
                    return next
                })
            }

            if (Array.isArray(item.items)) {
                item.items = item.items.map(child => sanitizeItem(child, false)).filter(Boolean)
            }

            return item
        };

        return {
            items  : parsed.items.map(raw => sanitizeItem(raw, true)).filter(Boolean),
            meta   : ArtifactCodec.sanitizeJsonValue(parsed.meta || null),
            modules: Array.isArray(parsed.modules) ? parsed.modules.map(String) : []
        }
    }
}

export default Neo.setupClass(ArtifactCodec);
