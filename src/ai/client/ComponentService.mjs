import Service                 from './Service.mjs';
import TreeBuilder             from '../../util/vdom/TreeBuilder.mjs';
import VdomUtil                from '../../util/VDom.mjs';
import {loadThemeHookManifest} from '../../util/Theme.mjs';

/**
 * @summary Registers the JSON-RPC method prefixes one ComponentService instance answers.
 * @param {Object} serviceMap Mutable Client prefix map.
 * @param {ComponentService} service Owning service instance.
 * @returns {Object} The same map after registration.
 */
export function registerComponentServiceMethods(serviceMap, service) {
    return Object.assign(serviceMap, {
        get_component      : service,
        get_computed_styles: service,
        get_dom_rect       : service,
        get_vdom           : service,
        get_vdom_vnode     : service,
        get_vnode          : service,
        highlight_component: service,
        observe_motion     : service,
        query_component    : service,
        query_vdom         : service,
        verify_component   : service
    })
}

/**
 * @summary JSON-RPC service exposing component inspection: computed styles, DOM rects, component, VDOM and VNode trees, and motion or consistency checks.
 *
 * Handles component-related Neural Link requests.
 * @class Neo.ai.client.ComponentService
 * @extends Neo.ai.client.Service
 */
class ComponentService extends Service {
    static config = {
        /**
         * @member {String} className='Neo.ai.client.ComponentService'
         * @protected
         */
        className: 'Neo.ai.client.ComponentService'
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
     * @param {Object}  params
     * @param {Number}  [params.depth]
     * @param {Boolean} [params.lean=true]
     * @param {String}  [params.rootId]
     * @returns {Object}
     */
    getComponentTree({depth, lean=true, rootId}) {
        return {
            tree: this.serializeComponent({
                component: this.getComponentRoot(rootId),
                lean,
                maxDepth : depth || -1
            })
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
    getVnodeTree({depth, rootId}) {
        let component = this.getComponentRoot(rootId);
        if (!component) throw new Error('Root component not found');
        return {vnode: TreeBuilder.getVnodeTree(component.vnode, depth)}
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
     * @param {Object}   params
     * @param {String}   [params.rootId]
     * @param {Object}   params.selector
     * @param {String[]} [params.returnProperties] Property paths, read like `get_instance_properties` reads them: a
     * dotted path reaches a nested value (`store.count`), and one that resolves to nothing returns `null`, so the key
     * stays visible
     * @returns {Object}
     */
    queryComponent({rootId, selector, returnProperties}) {
        let matches;

        if (rootId) {
            let component = Neo.getComponent(rootId);
            if (!component) throw new Error(`Root component not found: ${rootId}`);
            matches = component.down(selector, false)
        } else {
            matches = Neo.manager.Component.find(selector)
        }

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
     * @summary Serializes a component hierarchy while preserving direct parent-child structure.
     * @param {Object} data
     * @param {Neo.component.Base} data.component
     * @param {Number}             [data.currentDepth=1]
     * @param {Boolean}            [data.lean=true]
     * @param {Number}             [data.maxDepth=-1]
     * @returns {Object}
     */
    serializeComponent({component, currentDepth=1, lean=true, maxDepth=-1}) {
        if (!component) return null;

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

            if (children && children.length > 0) {
                result.items = children.map(child => this.serializeComponent({
                    component   : child,
                    currentDepth: currentDepth + 1,
                    lean,
                    maxDepth
                }))
            }
        }

        return result
    }
}

export default Neo.setupClass(ComponentService);
