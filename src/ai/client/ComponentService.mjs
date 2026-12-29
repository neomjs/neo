import Blueprint               from '../../core/Blueprint.mjs';
import EffectManager           from '../../core/EffectManager.mjs';
import Service                 from './Service.mjs';
import TreeBuilder             from '../../util/vdom/TreeBuilder.mjs';
import VdomUtil                from '../../util/VDom.mjs';
import {loadThemeHookManifest} from '../../util/Theme.mjs';

/**
 * @summary JSON-RPC service exposing component inspection: computed styles, DOM rects, component, VDOM and VNode trees, and motion or consistency checks.
 *
 * Handles component-related Neural Link requests.
 * @class Neo.ai.client.ComponentService
 * @extends Neo.ai.client.Service
 */
class ComponentService extends Service {
    /**
     * JSON-RPC method prefixes answered by this service.
     * @member {String[]} methodPrefixes
     * @protected
     * @static
     */
    static methodPrefixes = [
        'get_component',
        'get_computed_styles',
        'get_dom_rect',
        'get_vdom',
        'get_vdom_vnode',
        'get_vnode',
        'highlight_component',
        'observe_motion',
        'query_component',
        'query_vdom',
        'verify_component'
    ]

    static config = {
        /**
         * @member {String} className='Neo.ai.client.ComponentService'
         * @protected
         */
        className: 'Neo.ai.client.ComponentService'
    }

    /**
     * Pure differ for the three child-order surfaces. Static for direct unit coverage.
     * @param {Object}        data
     * @param {String}        data.componentId
     * @param {String[]|null} data.domIds null when the root node was not found in the DOM
     * @param {String[]}      data.itemIds
     * @param {String[]}      data.vdomIds
     * @param {String[]}      [data.withheldIds=[]] vdom ids whose DOM node is withheld by contract: expected absent
     * @returns {Object}
     */
    static diffChildSurfaces({componentId, domIds, itemIds, vdomIds, withheldIds = []}) {
        let
            mismatches  = [],
            dupes       = ids => ids.filter((id, index) => id && ids.indexOf(id) !== index),
            withheld    = new Set(withheldIds),
            rendered    = withheldIds.filter(id => domIds?.includes(id)),
            expectedDom = vdomIds.filter(id => !withheld.has(id));

        if (domIds === null) {
            mismatches.push({type: 'dom-root-missing'})
        }

        [['items', itemIds], ['vdom', vdomIds], ['dom', domIds || []]].forEach(([surface, ids]) => {
            let duplicates = dupes(ids);

            if (duplicates.length > 0) {
                mismatches.push({type: 'duplicates', surface, ids: duplicates})
            }
        });

        if (itemIds.join() !== vdomIds.join()) {
            mismatches.push({type: 'order-or-membership', surfaces: ['items', 'vdom'], a: itemIds, b: vdomIds})
        }

        if (rendered.length > 0) {
            mismatches.push({type: 'withheld-node-rendered', ids: rendered})
        }

        // A rendered withheld node is reported above once; the order comparison runs on the DOM without it
        if (domIds !== null && expectedDom.join() !== domIds.filter(id => !rendered.includes(id)).join()) {
            mismatches.push({type: 'order-or-membership', surfaces: ['vdom', 'dom'], a: expectedDom, b: domIds})
        }

        return {
            componentId,
            consistent: mismatches.length === 0,
            counts    : {dom: domIds === null ? null : domIds.length, items: itemIds.length, vdom: vdomIds.length},
            domIds,
            itemIds,
            mismatches,
            vdomIds,
            withheldIds
        }
    }

    /**
     * @param {*} ids
     * @param {String} name
     * @returns {String[]}
     * @protected
     */
    static normalizeIdArray(ids, name) {
        if (ids === undefined || ids === null) {
            return []
        }

        if (!Array.isArray(ids)) {
            throw new Error(`${name} must be an array`)
        }

        ids.forEach(id => {
            if (typeof id !== 'string' || id.length === 0) {
                throw new Error(`${name} must contain non-empty strings`)
            }
        });

        return [...ids]
    }

    /**
     * @param {Object|null|undefined} rect
     * @returns {Object|null}
     * @protected
     */
    static serializeMotionRect(rect) {
        return typeof rect?.left === 'number' ?
            {left: rect.left, top: rect.top, width: rect.width, height: rect.height} :
            null
    }

    /**
     * @summary Finds hook names for the component's own, inherited and additional Engine CSS sheets.
     * @param {Neo.component.Base} component Target instance.
     * @returns {Promise<String[]>} Unique names to resolve on the live DOM node.
     * @protected
     */
    async discoverThemeHookNames(component) {
        let   config   = Neo.windowConfigs?.[component.windowId] || Neo.config,
              manifest = await loadThemeHookManifest(config);

        if (!manifest) return [];

        let   classes = new Set(),
              names   = new Set();

        for (let proto = component; proto?.className; proto = Object.getPrototypeOf(proto)) {
            classes.add(proto.className);
            proto.additionalThemeFiles?.forEach(name => classes.add(name))
        }

        for (const className of classes) {
            if (!className.startsWith('Neo.')) continue;

            let file = className.slice(4).replaceAll('.', '/') + '.css';

            manifest.components?.[file]?.forEach(hook => names.add(hook.name))
        }

        return [...names].sort()
    }

    /**
     * @param {String} [rootId]
     * @returns {Neo.component.Base|null}
     */
    getComponentRoot(rootId) {
        if (rootId) {
            return Neo.getComponent(rootId)
        }

        let apps = Object.values(Neo.apps || {});

        if (apps.length > 0) {
            return apps[0].mainView
        }

        return null
    }

    /**
     * @summary Serialize the requested component tree within the caller's admitted branches.
     * @param {Object}  params
     * @param {Number}  [params.depth]     Maximum depth to walk (root is 1; omitted or -1 is unbounded)
     * @param {String}  [params.detail]    `'config'` reads each component's `toConfig()` with its live `id` and authored `items`, omits store `data` rows before reading them, and reports `missing` paths and `storeRowCounts` when non-empty; absent keeps `lean` unchanged
     * @param {Boolean} [params.lean=true] When `detail` is omitted, `true` returns `{className, id}` and `false` returns `toJSON()`
     * @param {String}  [params.rootId]    Optional starting component id (defaults to the first app's `mainView`)
     * @param {Object}  [context]          Admitted component identities for a browser request
     * @returns {Object} `{tree}` (plus `missing: String[]` and `storeRowCounts: Object` when `detail === 'config'` finds them)
     */
    getComponentTree({depth, detail, lean=true, rootId}, context) {
        let me       = this,
            admitted = context?.webMcpComponents,
            maxDepth = depth || -1;

        if (detail === 'config') {
            let missing        = [],
                storeRowCounts = {},
                tree;

            EffectManager.pauseTracking();

            try {
                tree = me.serializeConfigComponent({
                    admitted,
                    component: me.getComponentRoot(rootId),
                    maxDepth,
                    missing,
                    storeRowCounts
                })
            } finally {
                EffectManager.resumeTracking()
            }

            let result = {tree};

            if (missing.length > 0) {
                result.missing = missing
            }

            if (Object.keys(storeRowCounts).length > 0) {
                result.storeRowCounts = storeRowCounts
            }

            return result
        }

        return {
            tree: me.serializeComponent({
                admitted,
                component: me.getComponentRoot(rootId),
                lean,
                maxDepth
            })
        }
    }

    /**
     * @summary Reads named computed styles, or discovers and reads Engine hooks for an empty list.
     * @param {Object}   params
     * @param {String}   params.componentId
     * @param {String[]} params.variables
     * @returns {Object}
     */
    async getComputedStyles({componentId, variables}) {
        let component = Neo.getComponent(componentId);

        if (!component) {
            throw new Error(`Component not found: ${componentId}`)
        }

        if (Array.isArray(variables) && !variables.length) {
            variables = await this.discoverThemeHookNames(component);

            if (!variables.length) return {styles: {}}
        }

        let styles = await Neo.main.DomAccess.getComputedStyle({
            id      : component.id,
            style   : variables,
            windowId: component.windowId
        });

        return {styles}
    }

    /**
     * @param {Object}   params
     * @param {String[]} params.componentIds
     * @returns {Object}
     */
    async getDomRect({componentIds}) {
        if (!Array.isArray(componentIds) || componentIds.length === 0) {
            throw new Error('componentIds must be a non-empty array')
        }

        // Use the first component to resolve the windowId context
        let component = Neo.getComponent(componentIds[0]);

        if (!component) {
            throw new Error(`Component not found: ${componentIds[0]}`)
        }

        let rects = await component.getDomRect(componentIds);

        return {
            rects: Array.isArray(rects) ? rects : [rects]
        }
    }

    /**
     * @param {Object} params
     * @param {Number} [params.depth]
     * @param {String} [params.rootId]
     * @returns {Object}
     */
    getVdomTree({depth, rootId}) {
        let component = this.getComponentRoot(rootId);
        if (!component) throw new Error('Root component not found');
        return {vdom: TreeBuilder.getVdomTree(component.vdom, depth)}
    }

    /**
     * @param {Object} params
     * @param {Number} [params.depth]
     * @param {String} [params.rootId]
     * @returns {Object}
     */
    getVdomVnode({depth, rootId}) {
        let component = this.getComponentRoot(rootId);
        if (!component) throw new Error('Root component not found');
        return {
            vdom : TreeBuilder.getVdomTree(component.vdom, depth),
            vnode: TreeBuilder.getVnodeTree(component.vnode, depth)
        }
    }

    /**
     * @param {Object} params
     * @param {Number} [params.depth]
     * @param {String} [params.rootId]
     * @returns {Object}
     */
    getVnodeTree({depth, rootId}) {
        let component = this.getComponentRoot(rootId);
        if (!component) throw new Error('Root component not found');
        return {vnode: TreeBuilder.getVnodeTree(component.vnode, depth)}
    }

    /**
     * @summary Points a person at a component with a light that is drawn beside the app, so the component's own `style`
     * stays the app's. While the app shows who acts ({@link Neo.ai.AgentLight}), the light has the agent's color and name.
     * @param {Object} params
     * @param {String} params.componentId
     * @param {Object} [params.options]
     * @param {String} [params.options.color]           The agent's own, or `red` for an agent without one
     * @param {Number} [params.options.duration=2000]   In ms
     * @param {String} [params.options.style='outline'] `outline` draws a frame, `box-shadow` a frame that glows
     * @param {Object|null} [context] The Bridge-stamped agent writer pair (2nd dispatch arg); null/undefined = legacy.
     * @returns {Promise<Object>} `{success}`: false when there is nothing to see, for the component is not in the DOM or out of sight
     */
    async highlightComponent({componentId, options}, context) {
        let component    = Neo.getComponent(componentId),
            {agentLight} = this.client,
            agent        = agentLight.getAgent(context?.agentId),
            {color=agent?.color || 'red', duration=2000, style='outline'} = options || {};

        if (!component) {
            throw new Error(`Component not found: ${componentId}`)
        }

        return {success: await agentLight.light({
            ...agent,
            color,
            duration,
            glow    : style === 'box-shadow',
            id      : componentId,
            windowId: component.windowId
        })}
    }

    /**
     * Samples component and raw DOM-node client rects over a time window, returning a rendered
     * geometry motion trace. The perception side of drag verification: an agent drives the
     * interaction through any dispatch path while this recorder observes where elements actually
     * render per tick. Duration is clamped below the bridge rpc timeout; chain calls for longer
     * windows.
     * @param {Object}         params
     * @param {String[]}       [params.componentIds]
     * @param {{rowId:String}} [params.cellsOf] Expands a row's current child node ids
     * @param {Number}         [params.durationMs=2000] clamped to [100, 8000]
     * @param {Number}         [params.intervalMs=100]  clamped to [16, 1000]
     * @param {String[]}       [params.nodeIds] Raw DOM element ids to sample
     * @param {String}         [params.windowId] Required for deterministic node-only multi-window sampling
     * @returns {Object} {componentIds, nodeIds, targetIds, samples: [{t, rects}]}
     */
    async observeMotion({cellsOf, componentIds, durationMs = 2000, intervalMs = 100, nodeIds, windowId}) {
        componentIds = ComponentService.normalizeIdArray(componentIds, 'componentIds');
        nodeIds      = ComponentService.normalizeIdArray(nodeIds,      'nodeIds');

        let components = componentIds.map(id => {
            let component = Neo.getComponent(id);

            if (!component) {
                throw new Error(`Component not found: ${id}`)
            }

            return component
        });

        windowId ??= components[0]?.windowId;

        if (cellsOf?.rowId) {
            let rowNodeIds = await Neo.main.DomAccess.getChildNodeIds({id: cellsOf.rowId, windowId});

            if (rowNodeIds === null) {
                throw new Error(`Row node not found: ${cellsOf.rowId}`)
            }

            nodeIds.push(...rowNodeIds)
        }

        if (componentIds.length === 0 && nodeIds.length === 0) {
            throw new Error('componentIds, nodeIds, or cellsOf must provide at least one target')
        }

        durationMs = Math.max(100, Math.min(durationMs, 8000));
        intervalMs = Math.max(16,  Math.min(intervalMs, 1000));

        let
            samples   = [],
            start     = Date.now(),
            targetIds = componentIds.concat(nodeIds);

        while (Date.now() - start < durationMs) {
            let
                t     = Date.now() - start,
                rects = componentIds.length > 0 && nodeIds.length === 0 && !cellsOf ?
                    await components[0].getDomRect(componentIds) :
                    await Neo.main.DomAccess.getBoundingClientRect({id: targetIds, windowId});

            samples.push({
                t,
                rects: (Array.isArray(rects) ? rects : [rects]).map(ComponentService.serializeMotionRect)
            });

            await this.timeout(intervalMs)
        }

        return {componentIds, nodeIds, targetIds, samples}
    }

    /**
     * @summary Filter matches to the caller's scope before reading any requested properties.
     * @param {Object}   params
     * @param {String}   [params.rootId]
     * @param {Object}   params.selector
     * @param {String[]} [params.returnProperties] Property paths, read like `get_instance_properties` reads them: a
     * dotted path reaches a nested value (`store.count`), and one that resolves to nothing returns `null`, so the key
     * stays visible
     * @param {Object}   [context] Admitted component identities for a browser request
     * @returns {Object}
     */
    queryComponent({rootId, selector, returnProperties}, context) {
        let matches;

        if (rootId) {
            let component = Neo.getComponent(rootId);
            if (!component) throw new Error(`Root component not found: ${rootId}`);
            matches = component.down(selector, false)
        } else {
            matches = Neo.manager.Component.find(selector)
        }

        if (context?.webMcpComponents) matches = matches.filter(item => context.webMcpComponents.has(item));

        let components = matches.map(c => {
            if (Array.isArray(returnProperties) && returnProperties.length > 0) {
                let props = {};
                returnProperties.forEach(prop => {
                    props[prop] = this.safeSerialize(Neo.ns(prop, false, c)) ?? null
                });

                return {
                    className : c.className,
                    id        : c.id,
                    properties: props
                }
            }

            return c.toJSON()
        });

        return {components}
    }

    /**
     * @param {Object} params
     * @param {String} [params.rootId]
     * @param {Object} params.selector
     * @returns {Object}
     */
    queryVdom({rootId, selector}) {
        let component = this.getComponentRoot(rootId);
        if (!component) throw new Error('Root component not found');

        let result = VdomUtil.find(component.vdom, selector);

        return {
            vdom    : result?.vdom || null,
            index   : result?.index,
            parentId: result?.parentNode?.id
        }
    }

    /**
     * @summary Serializes a component hierarchy while preserving direct parent-child structure.
     * @param {Object} data
     * @param {Set}                [data.admitted] Only follow branches visible to the requesting document
     * @param {Neo.component.Base} data.component
     * @param {Number}             [data.currentDepth=1]
     * @param {Boolean}            [data.lean=true]
     * @param {Number}             [data.maxDepth=-1]
     * @returns {Object}
     */
    serializeComponent({admitted, component, currentDepth=1, lean=true, maxDepth=-1}) {
        if (!component || admitted && !admitted.has(component)) return null;

        let result;

        if (lean) {
            result = {
                className: component.className,
                id       : component.id
            };
        } else {
            result = component.toJSON();
        }

        if (maxDepth === -1 || currentDepth < maxDepth) {
            let children = Neo.manager.Component.getDirectChildren(component.id);

            if (admitted) children = children.filter(child => admitted.has(child));

            if (children && children.length > 0) {
                result.items = children.map(child => this.serializeComponent({
                    admitted,
                    component   : child,
                    currentDepth: currentDepth + 1,
                    lean,
                    maxDepth
                }))
            }
        }

        return result
    }

    /**
     * @summary Serializes a component as its authored `toConfig()` data with its live `id`, walking authored items up to `maxDepth`.
     * @param {Object}             data
     * @param {Set}                [data.admitted]       Only follow branches visible to the requesting document
     * @param {Neo.component.Base} data.component        Live component instance to serialize
     * @param {Number}             [data.currentDepth=1] Current depth in the tree (root is 1)
     * @param {Number}             [data.maxDepth=-1]    Maximum depth to serialize (`-1` for unbounded)
     * @param {String[]}           [data.missing=[]]     Collects paths of values that data cannot express
     * @param {Neo.core.Base[]}    [data.owners=[]]      Ancestor instances already being serialized
     * @param {String}             [data.path='']        Dot/bracket path to this component inside the result
     * @param {Object}             [data.storeRowCounts] Collects `{[path]: count}` for stores whose rows are omitted
     * @returns {Object|null}
     * @protected
     */
    serializeConfigComponent({admitted, component, currentDepth=1, maxDepth=-1, missing=[], owners=[], path='', storeRowCounts}) {
        if (!component || admitted && !admitted.has(component)) return null;

        let me        = this,
            readItems = (owner, {missing: itemMissing, owners: itemOwners, path: itemPath, storeRowCounts: itemStoreRowCounts}) => me.serializeConfigItems({
                admitted,
                component     : owner,
                currentDepth,
                maxDepth,
                missing       : itemMissing,
                owners        : itemOwners,
                path          : itemPath,
                storeRowCounts: itemStoreRowCounts
            });

        return {
            id: component.id,
            ...component.toConfig({missing, owners, path, readItems, storeRowCounts})
        }
    }

    /**
     * @summary Serializes the authored child items of a component within `maxDepth` and `admitted` bounds.
     * @param {Object}             data
     * @param {Set}                [data.admitted]       Only include live children admitted for the requesting document
     * @param {Neo.component.Base} data.component        Parent component whose authored items are read
     * @param {Number}             [data.currentDepth=1] Depth of `component` in the tree
     * @param {Number}             [data.maxDepth=-1]    Maximum depth to serialize (`-1` for unbounded)
     * @param {String[]}           [data.missing=[]]     Collects paths of values that data cannot express
     * @param {Neo.core.Base[]}    [data.owners=[]]      Ancestor instances already being serialized
     * @param {String}             [data.path='']        Dot/bracket path to `component` inside the result
     * @param {Object}             [data.storeRowCounts] Collects `{[path]: count}` for stores whose rows are omitted
     * @returns {Object[]|undefined}
     * @protected
     */
    serializeConfigItems({admitted, component, currentDepth=1, maxDepth=-1, missing=[], owners=[], path='', storeRowCounts}) {
        if (maxDepth !== -1 && currentDepth >= maxDepth) return;

        let children = component.getBlueprintValue('items');

        if (!Array.isArray(children) || children.length === 0) return;

        if (admitted) {
            children = children.filter(child => Neo.typeOf(child) === 'NeoInstance' && admitted.has(child));

            if (children.length === 0) return
        }

        let me        = this,
            itemsPath = path ? `${path}.items` : 'items',
            items     = [];

        children.forEach((child, index) => {
            let childPath = `${itemsPath}[${index}]`,
                data      = Neo.typeOf(child) === 'NeoInstance' && !child.singleton && !owners.includes(child)
                    ? me.serializeConfigComponent({
                        admitted,
                        component   : child,
                        currentDepth: currentDepth + 1,
                        maxDepth,
                        missing,
                        owners,
                        path        : childPath,
                        storeRowCounts
                    })
                    : Blueprint.toData(child, {missing, owners, path: childPath, storeRowCounts});

            if (data !== undefined) {
                items.push(data)
            }
        });

        return items.length > 0 ? items : undefined
    }

    /**
     * Compares a container's three child-order surfaces — logical items, vdom child nodes,
     * and the rendered DOM — and reports mismatches (count, order, membership, duplicates).
     * The duplication detector: a column/item existing twice is a surface disagreement.
     * A vdom node stamped `removeDom` is withheld from the DOM by contract (a withdrawn
     * focus-gated action, a `removeDom`-hidden child), so the DOM is expected to lack it.
     * @param {Object} params
     * @param {String} params.componentId
     * @returns {Object}
     */
    async verifyComponentConsistency({componentId}) {
        let component = Neo.getComponent(componentId);

        if (!component) {
            throw new Error(`Component not found: ${componentId}`)
        }

        let
            itemIds    = (component.items || []).map(item => item?.id).filter(Boolean),
            childNodes = component.getVdomItemsRoot?.()?.cn || component.vdom?.cn || [],
            vdomIds    = childNodes.map(node => node?.componentId || node?.id).filter(Boolean),
            // A child component sits in `cn` as a `{componentId}` placeholder; the marker is stamped on its own vdom root
            withheldIds = childNodes
                .filter(node => node?.removeDom === true || (node?.componentId && Neo.getComponent(node.componentId)?.vdom?.removeDom === true))
                .map(node => node.componentId || node.id).filter(Boolean),
            rootId      = component.getVdomItemsRoot?.()?.id || componentId;

        let domIds = await Neo.main.DomAccess.getChildNodeIds({id: rootId, windowId: component.windowId});

        return ComponentService.diffChildSurfaces({componentId, domIds, itemIds, vdomIds, withheldIds})
    }
}

export default Neo.setupClass(ComponentService);
