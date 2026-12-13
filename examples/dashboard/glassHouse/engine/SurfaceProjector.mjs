import A2uiProtocol  from './A2uiProtocol.mjs';
import Base          from '../../../../src/core/Base.mjs';
import Button        from '../../../../src/button/Base.mjs';
import CheckBox      from '../../../../src/form/field/CheckBox.mjs';
import Container     from '../../../../src/container/Base.mjs';
import GridContainer from '../../../../src/grid/Container.mjs';
import Label         from '../../../../src/component/Label.mjs';
import NeoArray      from '../../../../src/util/Array.mjs';
import NumberField   from '../../../../src/form/field/Number.mjs';
import Panel         from '../../../../src/container/Panel.mjs';
import Sparkline     from '../../../../src/component/Sparkline.mjs';
import StateProvider from '../../../../src/state/Provider.mjs';
import StatusBadge   from '../../../../src/component/StatusBadge.mjs';
import Store         from '../../../../src/data/Store.mjs';
import StringUtil    from '../../../../src/util/String.mjs';
import SurfaceRecord from './SurfaceRecord.mjs';
import TabContainer  from '../../../../src/tab/Container.mjs';
import TextField     from '../../../../src/form/field/Text.mjs';

const
    CONTAINER_TYPES  = new Set(['Card', 'Column', 'Row', 'Tabs']),
    SAFE_COLUMN_KEYS = new Set(['cellAlign', 'dataField', 'flex', 'headerAlign', 'maxWidth', 'minWidth', 'sortable', 'text', 'width']),
    STATUS_STATES    = new Set(['alert', 'error', 'info', 'neutral', 'success']);

/**
 * @summary Projects A2UI 1.0 Basic Catalog and Neo Enterprise Catalog (`@catalogId: 'neo'`) envelopes
 * onto live, object-permanent Neo.mjs components, reactive `Neo.state.Provider`s, and `Neo.data.Store`s.
 *
 * Updates existing component IDs in place via `set()` without remounting untouched siblings or dropping
 * unrelated input field values.
 *
 * @class Neo.examples.dashboard.glassHouse.engine.SurfaceProjector
 * @extends Neo.core.Base
 */
class SurfaceProjector extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.dashboard.glassHouse.engine.SurfaceProjector'
         * @protected
         */
        className: 'Neo.examples.dashboard.glassHouse.engine.SurfaceProjector',
        /**
         * Owning Neo app name forwarded to projected components.
         * @member {String|null} appName=null
         */
        appName: null,
        /**
         * Live host container into which projected A2UI surface roots mount.
         * @member {Neo.container.Base|null} hostContainer=null
         */
        hostContainer: null,
        /**
         * Deterministic Neo component ID prefix for projected surfaces and nodes.
         * @member {String} idPrefix='gh-surface'
         */
        idPrefix: 'gh-surface',
        /**
         * Optional callback invoked when a projected `Button` triggers an A2UI `action`.
         * @member {Function|null} onAction=null
         */
        onAction: null,
        /**
         * Optional protocol instance; defaults to a fresh `A2uiProtocol`.
         * @member {Neo.examples.dashboard.glassHouse.engine.A2uiProtocol|null} protocol=null
         */
        protocol: null
    }

    /**
     * @summary The classes this projector authored per live instance (the type class plus `props.cls`).
     * Updates add and remove only the difference, so classes owned by the component itself, like
     * StatusBadge's `neo-state-*` token, or added by anyone else survive a projected update.
     * @member {WeakMap<Neo.component.Base, String[]>} #authoredCls
     * @private
     */
    #authoredCls = new WeakMap()

    /**
     * @summary Escapes grid cell values to plain HTML-safe text so untrusted stream rows never inject markup.
     * @param {Object} data
     * @param {*} data.value
     * @returns {String}
     */
    static escapeCellRenderer({value}) {
        return value === null || value === undefined ? '' : StringUtil.escapeHtml(String(value))
    }

    /**
     * @summary Renders allowlisted grid status values (`success`/`info`/`alert`/`error`/`neutral`) with state classes while keeping cell HTML strictly escaped.
     * @param {Object} data
     * @param {*} data.value
     * @returns {Object|String}
     */
    static statusCellRenderer({value}) {
        let raw     = value === null || value === undefined ? '' : String(value),
            escaped = StringUtil.escapeHtml(raw);

        if (!STATUS_STATES.has(raw)) {
            return escaped
        }

        return {
            cls : ['gh-grid-state-cell', `gh-grid-state-${raw}`],
            html: escaped
        }
    }

    /**
     * Active projected surfaces keyed by `surfaceId`.
     * @member {Map<String, Object>} surfaces
     * @default new Map()
     * @protected
     */
    surfaces = new Map()

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        if (!this.protocol) {
            this.protocol = Neo.create(A2uiProtocol)
        }
    }

    /**
     * @summary Applies one normalized A2UI envelope onto the live surface graph.
     * @param {Object} envelope
     * @returns {Object} Summary of applied mutation
     */
    applyEnvelope(envelope) {
        let me = this;

        if (!envelope || !envelope.kind) {
            return {applied: false, reason: 'invalid-envelope'}
        }

        switch (envelope.kind) {
            case 'createSurface':
                return me.handleCreateSurface(envelope);
            case 'updateComponents':
                return me.handleUpdateComponents(envelope);
            case 'updateDataModel':
                return me.handleUpdateDataModel(envelope);
            case 'deleteSurface':
                return me.handleDeleteSurface(envelope);
            default:
                return {applied: false, reason: `unsupported-envelope:${envelope.kind}`}
        }
    }

    /**
     * @summary Parses and applies a raw A2UI JSONL string, single envelope, or envelope array.
     * @param {String|Object|Object[]} input
     * @returns {{appliedCount: Number, diagnostics: Object[], results: Object[]}}
     */
    applyJsonl(input) {
        let me                       = this,
            {diagnostics, envelopes} = me.protocol.parseJsonl(input),
            results                  = envelopes.map(envelope => me.applyEnvelope(envelope));

        results.forEach(item => {
            if (item?.diagnostic) {
                diagnostics.push(item.diagnostic)
            }
        });

        return {
            appliedCount: results.filter(item => item.applied).length,
            diagnostics,
            results
        }
    }

    /**
     * @summary Translates one normalized A2UI component definition into a Neo config patch (and optional Store).
     * @param {Object} data
     * @param {Object} data.def
     * @param {Boolean} data.isUpdate
     * @param {Object} data.surface
     * @returns {Object}
     * @protected
     */
    buildComponentSpec({def, isUpdate, surface}) {
        let me    = this,
            props = def.props || {},
            data  = surface.dataModel,
            neoId = me.toNeoId(surface.surfaceId, def.id),
            base  = isUpdate ? {} : {appName: me.appName, id: neoId},
            cfg   = {...base};

        if (props.cls) {
            cfg.cls = Array.isArray(props.cls) ? [...props.cls] : [props.cls]
        }

        if (props.flex !== undefined) {
            cfg.flex = props.flex
        }

        if (props.height !== undefined) {
            cfg.height = props.height
        }

        if (props.width !== undefined) {
            cfg.width = props.width
        }

        if (Object.hasOwn(props, 'disabled')) {
            let resolvedDisabled = me.protocol.resolveValue({dataModel: data, value: props.disabled});
            if (typeof resolvedDisabled === 'boolean') {
                cfg.disabled = resolvedDisabled
            }
        }

        if (props.style && typeof props.style === 'object') {
            cfg.style = {...props.style}
        }

        switch (def.type) {
            case 'Column':
                return {
                    config: {
                        ...cfg,
                        cls   : ['gh-a2ui-column', ...(cfg.cls || [])],
                        layout: {align: props.align || 'stretch', ntype: 'vbox'}
                    },
                    module: Container
                };

            case 'Row':
                return {
                    config: {
                        ...cfg,
                        cls   : ['gh-a2ui-row', ...(cfg.cls || [])],
                        flex  : props.flex ?? 'none',
                        layout: {align: props.align || 'center', ntype: 'hbox', wrap: 'wrap'}
                    },
                    module: Container
                };

            case 'Card': {
                let title   = props.title !== undefined ? me.protocol.resolveValue({dataModel: data, value: props.title}) : undefined,
                    cardCfg = {
                        ...cfg,
                        cls   : ['gh-a2ui-card', ...(cfg.cls || [])],
                        flex  : props.flex ?? 'none',
                        layout: {align: 'stretch', ntype: 'vbox'}
                    };

                if (!isUpdate && title) {
                    cardCfg.headers = [{
                        dock : 'top',
                        items: [{ntype: 'label', text: String(title)}]
                    }]
                }

                return {config: cardCfg, module: Panel}
            }

            case 'Tabs':
                return {
                    config: {
                        ...cfg,
                        activeIndex: props.activeIndex ?? 0,
                        cls        : ['gh-a2ui-tabs', ...(cfg.cls || [])]
                    },
                    module: TabContainer
                };

            case 'Text': {
                let text    = me.protocol.resolveValue({dataModel: data, value: props.text}),
                    variant = props.variant || 'body';

                return {
                    config: {
                        ...cfg,
                        cls : ['gh-a2ui-text', `gh-text-${variant}`, ...(cfg.cls || [])],
                        flex: props.flex ?? 'none',
                        text: text === undefined ? '' : String(text)
                    },
                    module: Label
                }
            }

            case 'Button': {
                let label  = me.protocol.resolveValue({dataModel: data, value: props.label ?? props.text}),
                    btnCfg = {
                        ...cfg,
                        cls : ['gh-a2ui-button', ...(cfg.cls || [])],
                        flex: props.flex ?? 'none',
                        text: label === undefined ? '' : String(label)
                    };

                if (props.iconCls) {
                    btnCfg.iconCls = props.iconCls
                }

                if (props.ui) {
                    btnCfg.ui = props.ui
                }

                if (!isUpdate && props.action && typeof me.onAction === 'function') {
                    btnCfg.handler = () => me.onAction({
                        action   : me.protocol.resolveValue({dataModel: surface.dataModel, value: props.action}),
                        component: surface.instances.get(def.id),
                        surfaceId: surface.surfaceId
                    })
                }

                return {config: btnCfg, module: Button}
            }

            case 'TextField': {
                let label       = props.label !== undefined ? me.protocol.resolveValue({dataModel: data, value: props.label}) : undefined,
                    placeholder = props.placeholder !== undefined ? me.protocol.resolveValue({dataModel: data, value: props.placeholder}) : undefined,
                    fieldCfg    = {
                        ...cfg,
                        cls : ['gh-a2ui-textfield', ...(cfg.cls || [])],
                        flex: props.flex ?? 'none'
                    };

                if (props.labelWidth !== undefined) {
                    fieldCfg.labelWidth = props.labelWidth
                }

                if (props.clearable !== undefined) {
                    fieldCfg.clearable = props.clearable
                }

                if (label !== undefined) {
                    fieldCfg.labelText = String(label)
                }

                if (placeholder !== undefined) {
                    fieldCfg.placeholderText = String(placeholder)
                }

                if (Object.hasOwn(props, 'value')) {
                    let resolved = me.protocol.resolveValue({dataModel: data, value: props.value});
                    if (resolved !== undefined) {
                        fieldCfg.value = String(resolved)
                    }
                }

                return {config: fieldCfg, module: TextField}
            }

            case 'CheckBox': {
                let label  = props.label !== undefined ? me.protocol.resolveValue({dataModel: data, value: props.label}) : undefined,
                    boxCfg = {
                        ...cfg,
                        cls       : ['gh-a2ui-checkbox', ...(cfg.cls || [])],
                        flex      : props.flex ?? 'none',
                        labelWidth: props.labelWidth ?? 'auto'
                    };

                if (label !== undefined) {
                    boxCfg.labelText = String(label)
                }

                if (Object.hasOwn(props, 'value') || Object.hasOwn(props, 'checked')) {
                    let raw = Object.hasOwn(props, 'checked') ? props.checked : props.value;
                    boxCfg.checked = Boolean(me.protocol.resolveValue({dataModel: data, value: raw}))
                }

                return {config: boxCfg, module: CheckBox}
            }

            case 'Badge':
            case 'StatusBadge': {
                let rawState = String(me.protocol.resolveValue({dataModel: data, value: props.state}) || 'neutral'),
                    state    = STATUS_STATES.has(rawState) ? rawState : 'neutral',
                    label    = me.protocol.resolveValue({dataModel: data, value: props.label ?? props.text}),
                    badgeCfg = {
                        ...cfg,
                        cls : ['gh-a2ui-badge', ...(cfg.cls || [])],
                        flex: props.flex ?? 'none',
                        state,
                        text: label != null ? String(label) : null
                    };

                return {config: badgeCfg, module: StatusBadge}
            }

            case 'NumberField': {
                let label  = props.label !== undefined ? me.protocol.resolveValue({dataModel: data, value: props.label}) : undefined,
                    numCfg = {
                        ...cfg,
                        cls : ['gh-a2ui-numberfield', ...(cfg.cls || [])],
                        flex: props.flex ?? 'none'
                    };

                if (props.labelWidth !== undefined) {
                    numCfg.labelWidth = props.labelWidth
                }

                if (label !== undefined) {
                    numCfg.labelText = String(label)
                }

                if (Object.hasOwn(props, 'value')) {
                    let num = me.protocol.resolveValue({dataModel: data, value: props.value});
                    if (num === null || num === '') {
                        numCfg.value = null
                    } else if (num !== undefined) {
                        let parsed = Number(num);
                        if (Number.isFinite(parsed)) {
                            numCfg.value = parsed
                        }
                    }
                }

                if (props.minValue !== undefined) numCfg.minValue = props.minValue;
                if (props.maxValue !== undefined) numCfg.maxValue = props.maxValue;
                if (props.stepSize !== undefined) numCfg.stepSize = props.stepSize;

                // Opt into localized NumberField formatting only when supported by the loaded Engine build.
                if (props.useLocalizedFormat && Object.hasOwn(NumberField.config, 'useLocalizedFormat')) {
                    numCfg.useLocalizedFormat = true;
                    if (props.locale) {
                        numCfg.locale = props.locale
                    }
                }

                return {config: numCfg, module: NumberField}
            }

            case 'Sparkline': {
                let values = me.protocol.resolveValue({dataModel: data, value: props.values});
                return {
                    config: {
                        ...cfg,
                        cls          : ['gh-a2ui-sparkline', ...(cfg.cls || [])],
                        flex         : props.flex ?? 'none',
                        usePulse     : props.usePulse ?? false,
                        useTransition: props.useTransition ?? false,
                        values       : Array.isArray(values) ? values.map(Number) : []
                    },
                    module: Sparkline
                }
            }

            case 'Grid': {
                let rows    = me.protocol.resolveValue({dataModel: data, value: props.rows ?? props.data}),
                    rowData = Array.isArray(rows) ? rows : [],
                    store   = surface.stores.get(def.id);

                if (!store) {
                    store = Neo.create(Store, {
                        data : rowData,
                        id   : `${neoId}-store`,
                        model: SurfaceRecord
                    });
                    surface.stores.set(def.id, store)
                } else {
                    store.data = rowData
                }

                let sanitizeColumn = col => {
                    let isStatus = col?.dataField === 'status',
                        clean    = {renderer: isStatus ? SurfaceProjector.statusCellRenderer : SurfaceProjector.escapeCellRenderer};

                    if (col && typeof col === 'object') {
                        Object.entries(col).forEach(([key, val]) => {
                            if (SAFE_COLUMN_KEYS.has(key)) {
                                clean[key] = val
                            }
                        })
                    }

                    return clean
                };

                let columns = Array.isArray(props.columns) && props.columns.length > 0
                        ? props.columns.map(sanitizeColumn)
                        : [
                            {dataField: 'service',   renderer: SurfaceProjector.escapeCellRenderer, text: 'Service'},
                            {dataField: 'region',    renderer: SurfaceProjector.escapeCellRenderer, text: 'Region'},
                            {dataField: 'latencyMs', renderer: SurfaceProjector.escapeCellRenderer, text: 'Latency (ms)'},
                            {dataField: 'status',    renderer: SurfaceProjector.escapeCellRenderer, text: 'Status'}
                        ],
                    gridCfg = {
                        ...cfg,
                        cls      : ['gh-a2ui-grid', ...(cfg.cls || [])],
                        columns,
                        rowHeight: props.rowHeight ?? 32
                    };

                if (!isUpdate) {
                    gridCfg.store = store
                }

                return {config: gridCfg, module: GridContainer, store}
            }

            default:
                return {
                    config: {
                        ...cfg,
                        cls : ['gh-a2ui-fallback', ...(cfg.cls || [])],
                        text: `[${def.catalogId}:${def.type}]`
                    },
                    module: Label
                }
        }
    }

    /**
     * @summary Reads a non-mutating live-state property overlay from one mounted projected component instance.
     *
     * Reads live public configs and `store` records into fresh plain values without mutating any live
     * `toJSON()`, `vdom`, or `itemDefaults` references owned by the running instance.
     *
     * @param {Object} data
     * @param {Object} data.def Cloned normalized A2UI definition
     * @param {Neo.component.Base} data.inst Live mounted instance
     * @param {Number} [data.maxGridRows=25]
     * @param {Object} data.surface
     * @returns {Object} Fresh overlay props map
     * @protected
     */
    captureLiveComponentProps({def, inst, maxGridRows=25, surface}) {
        let live = {};

        if (!inst || inst.isDestroyed) {
            return live
        }

        if (typeof inst.disabled === 'boolean') {
            live.disabled = inst.disabled
        }

        switch (def.type) {
            case 'Text':
                live.text = inst.text == null ? '' : String(inst.text);
                break;

            case 'Button':
                live.label = inst.text == null ? '' : String(inst.text);
                if (inst.iconCls) live.iconCls = String(inst.iconCls);
                if (inst.ui)      live.ui      = String(inst.ui);
                break;

            case 'TextField':
                live.value = inst.value == null ? '' : String(inst.value);
                if (inst.labelText != null)       live.label       = String(inst.labelText);
                if (inst.placeholderText != null) live.placeholder = String(inst.placeholderText);
                if (inst.labelWidth !== undefined && inst.labelWidth !== null) live.labelWidth = inst.labelWidth;
                if (typeof inst.clearable === 'boolean') live.clearable = inst.clearable;
                break;

            case 'NumberField':
                if (inst.value === undefined || inst.value === null || inst.value === '') {
                    live.value = null
                } else {
                    let num = Number(inst.value);
                    live.value = Number.isFinite(num) ? num : null
                }
                if (inst.labelText != null) live.label = String(inst.labelText);
                if (inst.labelWidth !== undefined && inst.labelWidth !== null) live.labelWidth = inst.labelWidth;
                if (Number.isFinite(inst.minValue)) live.minValue = inst.minValue;
                if (Number.isFinite(inst.maxValue)) live.maxValue = inst.maxValue;
                if (Number.isFinite(inst.stepSize)) live.stepSize = inst.stepSize;
                break;

            case 'CheckBox':
                live.checked = Boolean(inst.checked);
                if (inst.labelText != null) live.label = String(inst.labelText);
                if (inst.labelWidth !== undefined && inst.labelWidth !== null) live.labelWidth = inst.labelWidth;
                break;

            case 'Badge':
            case 'StatusBadge': {
                let state = STATUS_STATES.has(inst.state) ? inst.state : 'neutral';

                live.state = state;
                live.label = inst.text !== null ? String(inst.text) : null;
                break
            }

            case 'Sparkline':
                live.values        = Array.isArray(inst.values) ? inst.values.map(Number).filter(Number.isFinite) : [];
                live.usePulse      = Boolean(inst.usePulse);
                live.useTransition = Boolean(inst.useTransition);
                break;

            case 'Tabs':
                if (Number.isInteger(inst.activeIndex)) {
                    live.activeIndex = inst.activeIndex
                }
                break;

            case 'Card': {
                let headerLabel = inst.headers?.[0]?.items?.[0]?.text;
                if (typeof headerLabel === 'string' && headerLabel.length > 0) {
                    live.title = headerLabel
                }
                break
            }

            case 'Grid': {
                let store = surface.stores.get(def.id) || inst.store,
                    limit = Number.isInteger(maxGridRows) && maxGridRows >= 0 ? maxGridRows : 25;

                if (store) {
                    let sourceItems = Array.isArray(store.items) ? store.items : [];
                    live.totalRows = store.count ?? sourceItems.length;
                    live.rows      = sourceItems.slice(0, limit).map(record => {
                        let raw = typeof record?.toJSON === 'function' ? record.toJSON() : record,
                            row = {};

                        if (raw && typeof raw === 'object') {
                            SurfaceRecord.config.fields.forEach(({name}) => {
                                if (Object.hasOwn(raw, name) && raw[name] !== undefined) {
                                    row[name] = raw[name]
                                }
                            })
                        }

                        return row
                    })
                }

                if (Number.isFinite(inst.rowHeight)) {
                    live.rowHeight = inst.rowHeight
                }
                break
            }
        }

        return live
    }

    /**
     * @summary Destroys all projected surfaces, state providers, stores, and components cleanly.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        [...me.surfaces.keys()].forEach(surfaceId => me.handleDeleteSurface({surfaceId}));
        me.protocol?.destroy?.();

        super.destroy(...args)
    }

    /**
     * @summary Forgets `instance` and all live descendant instances from `surface` tracking maps before destruction.
     * @param {Object} surface
     * @param {Neo.component.Base} instance
     * @protected
     */
    forgetSubtreeInstances(surface, instance) {
        let doomedNeoIds = new Set(),
            walk         = node => {
                if (!node) {
                    return
                }

                if (node.id) {
                    doomedNeoIds.add(node.id)
                }

                if (Array.isArray(node.items)) {
                    node.items.forEach(walk)
                }
            };

        walk(instance);

        [...surface.instances.entries()].forEach(([a2uiId, tracked]) => {
            if (tracked === instance || doomedNeoIds.has(tracked?.id)) {
                surface.instances.delete(a2uiId);
                surface.types.delete(a2uiId);

                let store = surface.stores.get(a2uiId);
                if (store) {
                    !store.isDestroyed && store.destroy();
                    surface.stores.delete(a2uiId)
                }
            }
        })
    }

    /**
     * @summary Returns the live Neo component instance for `(surfaceId, a2uiId)` if projected.
     * @param {String} surfaceId
     * @param {String} a2uiId
     * @returns {Neo.component.Base|null}
     */
    getComponent(surfaceId, a2uiId) {
        return this.surfaces.get(surfaceId)?.instances.get(a2uiId) ?? null
    }

    /**
     * @summary Returns the live surface record for `surfaceId`.
     * @param {String} surfaceId
     * @returns {Object|null}
     */
    getSurface(surfaceId) {
        return this.surfaces.get(surfaceId) ?? null
    }

    /**
     * @summary Returns a serializable snapshot of a surface's normalized definitions, data model, and live IDs.
     *
     * When `includeLiveState` is `true`, overlays current live mutated values from every mounted instance
     * (covering visitor form typing, Neural Link `set_instance_properties`, and `TransactionService` undo/redo)
     * without mutating any live component or `toJSON()` references.
     *
     * @param {String} surfaceId
     * @param {Object} [options={}]
     * @param {Boolean} [options.includeLiveState=false]
     * @param {Number} [options.maxGridRows=25]
     * @returns {Object|null}
     */
    getSurfaceSnapshot(surfaceId, {includeLiveState=false, maxGridRows=25}={}) {
        let me      = this,
            surface = me.surfaces.get(surfaceId);

        if (!surface) {
            return null
        }

        let components = [...surface.definitions.values()].map(def => {
            let cloned = structuredClone(def);

            if (includeLiveState) {
                let inst = surface.instances.get(def.id),
                    live = me.captureLiveComponentProps({def: cloned, inst, maxGridRows, surface});

                cloned.props = {...(cloned.props || {}), ...live};

                // Remove stale alias keys when live state uses canonical keys.
                if (cloned.type === 'CheckBox' && Object.hasOwn(live, 'checked')) {
                    delete cloned.props.value
                } else if (cloned.type === 'Button' && Object.hasOwn(live, 'label')) {
                    delete cloned.props.text
                } else if ((cloned.type === 'Badge' || cloned.type === 'StatusBadge') && Object.hasOwn(live, 'label')) {
                    delete cloned.props.text;
                    if (live.label === null) {
                        delete cloned.props.label
                    }
                } else if (cloned.type === 'Grid' && Object.hasOwn(live, 'rows')) {
                    delete cloned.props.data
                }
            }

            return cloned
        });

        let snapshot = {
            catalogId      : surface.catalogId,
            components,
            dataModel      : structuredClone(surface.dataModel),
            neoIds         : Object.fromEntries([...surface.instances.entries()].map(([a2uiId, inst]) => [a2uiId, inst.id])),
            rootComponentId: surface.surfaceContainer?.id || null,
            rootId         : surface.rootId,
            stateProviderId: surface.stateProvider.id,
            surfaceId      : surface.surfaceId
        };

        if (includeLiveState) {
            let rawProviderData = surface.stateProvider?.toJSON?.()?.data ?? surface.dataModel ?? {};
            snapshot.capturedAt        = new Date().toISOString();
            snapshot.includeLiveState  = true;
            snapshot.stateProviderData = JSON.parse(JSON.stringify(rawProviderData))
        }

        return snapshot
    }

    /**
     * @summary Handles `createSurface`, initializing a surface container + `Neo.state.Provider`.
     * @param {Object} envelope
     * @returns {Object}
     * @protected
     */
    handleCreateSurface(envelope) {
        let me = this;

        if (me.surfaces.has(envelope.surfaceId)) {
            let existing = me.surfaces.get(envelope.surfaceId);
            existing.catalogId = envelope.catalogId || existing.catalogId;
            existing.rootId    = envelope.rootId || existing.rootId;
            return {applied: true, created: false, surfaceId: envelope.surfaceId}
        }

        let stateProvider = Neo.create(StateProvider, {
                data: {},
                id  : `${me.idPrefix}-${envelope.surfaceId}-state`
            }),
            surfaceContainer = Neo.create(Container, {
                appName: me.appName,
                cls    : ['gh-a2ui-surface'],
                id     : `${me.idPrefix}-${envelope.surfaceId}`,
                layout : {align: 'stretch', ntype: 'vbox'},
                stateProvider
            });

        me.hostContainer?.add(surfaceContainer);

        me.surfaces.set(envelope.surfaceId, {
            bindings   : new Map(),
            catalogId  : envelope.catalogId || A2uiProtocol.CATALOG_BASIC,
            dataModel  : {},
            definitions: new Map(),
            instances  : new Map(),
            rootId     : envelope.rootId || 'root',
            stateProvider,
            stores     : new Map(),
            surfaceContainer,
            surfaceId  : envelope.surfaceId,
            types      : new Map()
        });

        return {
            applied         : true,
            created         : true,
            stateProviderId : stateProvider.id,
            surfaceContainer: surfaceContainer.id,
            surfaceId       : envelope.surfaceId
        }
    }

    /**
     * @summary Handles `deleteSurface`, destroying all tracked components (attached or detached), stores, and the state provider.
     * @param {Object} envelope
     * @returns {Object}
     * @protected
     */
    handleDeleteSurface(envelope) {
        let me      = this,
            surface = me.surfaces.get(envelope.surfaceId);

        if (!surface) {
            return {applied: false, reason: 'unknown-surface', surfaceId: envelope.surfaceId}
        }

        me.surfaces.delete(envelope.surfaceId);

        surface.stores.forEach(store => !store.isDestroyed && store.destroy());
        surface.stores.clear();

        if (me.hostContainer && surface.surfaceContainer && me.hostContainer.items?.includes(surface.surfaceContainer)) {
            me.hostContainer.remove(surface.surfaceContainer, true)
        } else if (surface.surfaceContainer && !surface.surfaceContainer.isDestroyed) {
            surface.surfaceContainer.destroy(true)
        }

        surface.instances.forEach(inst => {
            if (inst && !inst.isDestroyed) {
                inst.destroy(true)
            }
        });
        surface.instances.clear();
        surface.types.clear();
        surface.definitions.clear();
        surface.bindings.clear();

        surface.stateProvider && !surface.stateProvider.isDestroyed && surface.stateProvider.destroy();

        return {applied: true, deleted: true, surfaceId: envelope.surfaceId}
    }

    /**
     * @summary Handles `updateComponents`, creating new Neo instances and patching existing ones in place.
     * @param {Object} envelope
     * @returns {Object}
     * @protected
     */
    handleUpdateComponents(envelope) {
        let me = this;

        if (!me.surfaces.has(envelope.surfaceId)) {
            me.handleCreateSurface({
                catalogId: A2uiProtocol.CATALOG_BASIC,
                kind     : 'createSurface',
                rootId   : 'root',
                surfaceId: envelope.surfaceId
            })
        }

        let surface = me.surfaces.get(envelope.surfaceId),
            created = [],
            updated = [];

        envelope.components.forEach(def => {
            let prevDef = surface.definitions.get(def.id),
                merged  = prevDef && prevDef.type === def.type
                    ? {...def, props: {...prevDef.props, ...def.props}}
                    : def;

            surface.definitions.set(def.id, merged);
            surface.bindings.set(def.id, me.protocol.collectBindingPaths(merged.props));

            let existing = surface.instances.get(def.id),
                sameType = existing && !existing.isDestroyed && surface.types.get(def.id) === merged.type;

            if (sameType) {
                let {config} = me.buildComponentSpec({def: merged, isUpdate: true, surface});

                // Never overwrite a user's live input draft if this update did not supply a new value.
                if ((merged.type === 'TextField' || merged.type === 'NumberField') && !Object.hasOwn(def.props, 'value')) {
                    delete config.value
                }

                me.patchInstance(existing, config);
                updated.push(def.id)
            } else {
                if (existing) {
                    let parentContainer = existing.parentId ? Neo.getComponent(existing.parentId) : null;
                    if (parentContainer && !parentContainer.isDestroyed && typeof parentContainer.remove === 'function') {
                        parentContainer.remove(existing, false)
                    }

                    me.forgetSubtreeInstances(surface, existing);
                    !existing.isDestroyed && existing.destroy(true)
                }

                let {config, module} = me.buildComponentSpec({def: merged, isUpdate: false, surface}),
                    instance         = Neo.create(module, config);

                config.cls && me.#authoredCls.set(instance, [...config.cls]);

                surface.instances.set(def.id, instance);
                surface.types.set(def.id, merged.type);
                created.push(def.id)
            }
        });

        me.reconcileTree(surface);

        return {
            applied  : true,
            created,
            surfaceId: envelope.surfaceId,
            updated
        }
    }

    /**
     * @summary Handles `updateDataModel`, updating the surface data model, `Neo.state.Provider`, and bound components in place.
     * @param {Object} envelope
     * @returns {Object}
     * @protected
     */
    handleUpdateDataModel(envelope) {
        let me = this;

        if (!me.surfaces.has(envelope.surfaceId)) {
            me.handleCreateSurface({
                catalogId: A2uiProtocol.CATALOG_BASIC,
                kind     : 'createSurface',
                rootId   : 'root',
                surfaceId: envelope.surfaceId
            })
        }

        let surface  = me.surfaces.get(envelope.surfaceId),
            mutation = me.protocol.mutatePointer({data: surface.dataModel, pointer: envelope.path, value: envelope.value});

        if (!mutation.ok) {
            return {
                applied   : false,
                diagnostic: mutation.diagnostic,
                path      : envelope.path,
                surfaceId : envelope.surfaceId
            }
        }

        surface.dataModel = mutation.data;
        surface.stateProvider.setData(structuredClone(surface.dataModel));

        let refreshed = [];

        surface.definitions.forEach((def, a2uiId) => {
            let paths = surface.bindings.get(a2uiId) || [];

            if (!paths.some(path => me.protocol.pointerIntersects(envelope.path, path))) {
                return
            }

            let existing = surface.instances.get(a2uiId);

            if (!existing || existing.isDestroyed) {
                return
            }

            let {config} = me.buildComponentSpec({def, isUpdate: true, surface});
            me.patchInstance(existing, config);
            refreshed.push(a2uiId)
        });

        return {
            applied  : true,
            path     : envelope.path,
            refreshed,
            surfaceId: envelope.surfaceId
        }
    }

    /**
     * @summary Applies an update config to a live instance in place, changing only the projector's own classes.
     * Replacing the whole `cls` list would drop classes the component holds itself, e.g. StatusBadge's
     * `neo-state-*` token when only the label changes. The class difference is applied first, inside a silent
     * scope, so the following `set()` renders it together with the other configs in one VDOM update.
     * @param {Neo.component.Base} instance
     * @param {Object} config
     * @protected
     */
    patchInstance(instance, config) {
        let me             = this,
            {cls, ...rest} = config;

        if (cls) {
            let previous = me.#authoredCls.get(instance) || [],
                current  = instance.cls || [],
                removed  = NeoArray.difference(previous, cls),
                // A requested class the instance already carries belongs to someone else (the
                // component's own state token, or code that called addCls()). The projector does
                // not claim it, so a later clear cannot remove a class it never added.
                added    = NeoArray.difference(cls, previous).filter(token => !current.includes(token));

            if (removed.length > 0 || added.length > 0) {
                instance.silentVdomUpdate = true;

                try {
                    instance.removeAddCls(removed, added)
                } finally {
                    !instance.isDestroyed && (instance.silentVdomUpdate = false)
                }
            }

            me.#authoredCls.set(instance, [...previous.filter(token => cls.includes(token)), ...added])
        }

        instance.set(rest)
    }

    /**
     * @summary Wires parent/child container relationships without destroying or remounting unchanged children.
     * @param {Object} surface
     * @protected
     */
    reconcileTree(surface) {
        surface.definitions.forEach((def, a2uiId) => {
            if (!CONTAINER_TYPES.has(def.type)) {
                return
            }

            let parent   = surface.instances.get(a2uiId),
                children = Array.isArray(def.props.children) ? def.props.children : [];

            if (!parent || parent.isDestroyed || typeof parent.add !== 'function') {
                return
            }

            let desiredInstances = new Set(
                children
                    .map(childId => surface.instances.get(childId))
                    .filter(child => child && !child.isDestroyed)
            );

            if (Array.isArray(parent.items) && typeof parent.remove === 'function') {
                [...parent.items].forEach(existingChild => {
                    let isPanelHeader = existingChild?.cls?.includes('neo-panel-header-toolbar') ||
                        parent.headers?.includes(existingChild);

                    if (!isPanelHeader && !desiredInstances.has(existingChild)) {
                        parent.remove(existingChild, false)
                    }
                })
            }

            children.forEach(childId => {
                let child = surface.instances.get(childId);

                if (child && !child.isDestroyed && child.parentId !== parent.id) {
                    parent.add(child)
                }
            })
        });

        let rootInstance = surface.instances.get(surface.rootId);

        if (Array.isArray(surface.surfaceContainer?.items) && typeof surface.surfaceContainer.remove === 'function') {
            [...surface.surfaceContainer.items].forEach(existingRoot => {
                if (existingRoot !== rootInstance) {
                    surface.surfaceContainer.remove(existingRoot, false)
                }
            })
        }

        if (rootInstance && !rootInstance.isDestroyed && rootInstance.parentId !== surface.surfaceContainer.id) {
            surface.surfaceContainer.add(rootInstance)
        }
    }

    /**
     * @summary Builds the deterministic Neo component ID for `(surfaceId, a2uiId)`.
     * @param {String} surfaceId
     * @param {String} a2uiId
     * @returns {String}
     */
    toNeoId(surfaceId, a2uiId) {
        return `${this.idPrefix}-${surfaceId}-${a2uiId}`
    }
}

export default Neo.setupClass(SurfaceProjector);
