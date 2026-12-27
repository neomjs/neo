import Base             from '../../core/Base.mjs';
import Catalog          from '../../localization/Catalog.mjs';
import ComponentManager from '../../manager/Component.mjs';

const
    disallowedI18nSlotKeys = new Set(['__proto__', 'cn', 'componentId', 'constructor', 'i18n', 'id', 'prototype', 'static', 'tag']),
    reservedI18nMetaKeys   = new Set(['context', 'count', 'defaults', 'overrides', 'owner', 'params']);

/**
 * @summary A singleton utility that recursively builds VDOM and VNode trees, expanding component references selectively.
 *
 * A singleton utility class responsible for recursively building VDOM and VNode trees.
 * It can expand component references within a tree structure into their full VDOM/VNode representations,
 * supporting selective (asymmetric) tree expansion for optimized updates and pre-handoff App-Worker
 * VDOM `i18n` resolution.
 * @class Neo.util.vdom.TreeBuilder
 * @extends Neo.core.Base
 * @singleton
 */
class TreeBuilder extends Base {
    static config = {
        /**
         * @member {String} className='Neo.util.vdom.TreeBuilder'
         * @protected
         */
        className: 'Neo.util.vdom.TreeBuilder',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Resolves a VDOM node's reserved `i18n` pseudo-attribute on the cloned App-Worker render snapshot,
     * registers the owning component with its locale provider, and emits a development diagnostic if
     * the node sits on or beneath a `static: true` ancestor.
     * @param {Object}                  data
     * @param {Object}                  data.i18n            Raw `node.i18n` declaration object
     * @param {Boolean}                 data.inStaticSubtree True when this node or an ancestor sets `static: true`
     * @param {Object}                  data.output          Shallow-cloned VDOM snapshot node (already stripped of `i18n`)
     * @param {Neo.component.Base|null} data.ownerComponent  Component owning this VDOM subtree
     * @protected
     */
    applyVdomI18n({i18n, inStaticSubtree, output, ownerComponent}={}) {
        if (!Neo.isObject(i18n)) {
            return
        }

        ownerComponent?.markVdomI18n?.();

        let provider       = ownerComponent?.getLocaleProvider?.() || null,
            ownerOverrides = ownerComponent?.i18nOverrides || null,
            ownerDefaults  = ownerComponent?.constructor?.i18n || null,
            ownerName      = i18n.owner ?? ownerComponent?.className ?? ownerComponent?.id ?? null,
            entries        = Object.entries(i18n),
            slotKeys       = [],
            i              = 0,
            len            = entries.length,
            slot, rawSpec, key, params, count, defValue, override, overrides, resolved;

        for (; i < len; i++) {
            [slot, rawSpec] = entries[i];

            if (reservedI18nMetaKeys.has(slot) || disallowedI18nSlotKeys.has(slot)) {
                continue
            }

            if (typeof rawSpec === 'string') {
                key      = rawSpec;
                params   = i18n.params ?? null;
                count    = i18n.count;
                defValue = i18n.defaults?.[key];
                override = i18n.overrides?.[key]
            } else if (Neo.isObject(rawSpec) && typeof rawSpec.key === 'string') {
                key      = rawSpec.key;
                params   = rawSpec.params ?? i18n.params ?? null;
                count    = rawSpec.count ?? i18n.count;
                defValue = rawSpec.default ?? i18n.defaults?.[key];
                override = rawSpec.override ?? i18n.overrides?.[key]
            } else {
                continue
            }

            slotKeys.push(key);
            overrides = ownerOverrides || i18n.overrides ? {...ownerOverrides, ...i18n.overrides} : null;

            let formatOpts = {
                count,
                default: defValue,
                override,
                overrides,
                owner  : ownerName,
                ownerDefaults,
                params
            };

            resolved     = provider ? provider.format(key, formatOpts) : Catalog.format(key, formatOpts);
            output[slot] = resolved
        }

        if (inStaticSubtree && slotKeys.length > 0) {
            let diagnostic = {
                code   : 'I18N_STATIC_ANCESTOR',
                key    : slotKeys[0],
                keys   : slotKeys,
                locale : provider?.getLocale() ?? (Catalog.normalizeLocale(Neo.config.locale) || 'en'),
                message: `VDOM i18n declaration (${slotKeys.join(', ')}) lies under a static: true ancestor and will not receive live locale updates.`,
                nodeId : output.id ?? null,
                owner  : ownerName
            };

            provider ? provider.emitDiagnostic(diagnostic) : Catalog.warn(diagnostic)
        }
    }

    /**
     * Private helper to recursively build a tree, abstracting the child node key.
     * @param {Object}                  node            The vdom or vnode to process.
     * @param {Number}                  depth           The current recursion depth.
     * @param {Set<String>|null}        mergedChildIds  A set of component IDs to selectively expand.
     * @param {String}                  childKey        The property name for child nodes ('cn' or 'childNodes').
     * @param {Set<String>|null}        boundaryIds     Components that carry their own payload: never expanded.
     * @param {Neo.component.Base|null} ownerComponent  Component owning the current VDOM subtree.
     * @param {Boolean}                 inStaticSubtree True when an ancestor sets `static: true`.
     * @returns {Object}
     * @private
     */
    #buildTree(node, depth, mergedChildIds, childKey, boundaryIds, ownerComponent, inStaticSubtree) {
        // We can not use Neo.isObject() here, since inside unit-test scenarios, we will import vdom.Helper into main threads.
        // Inside this scenario, Neo.isObject() returns false for VNode instances
        if (typeof node !== 'object' || node === null) {
            return node
        }

        // JIT ID Generation (App Authority)
        // If we are processing a VDOM tree (childKey === 'cn') and the node has no ID,
        // we must generate one now to ensure deterministic identity before the VDOM leaves the App Worker.
        if (childKey === 'cn' && !node.id) {
            node.id = Neo.getId(node.vtype === 'text' ? 'vtext' : 'vnode')
        }

        let output = {...node}, // Shallow copy
            nextStatic = inStaticSubtree || node.static === true;

        if (childKey === 'cn' && Object.hasOwn(output, 'i18n')) {
            let rawI18n = output.i18n;
            delete output.i18n;
            this.applyVdomI18n({i18n: rawI18n, inStaticSubtree: nextStatic, output, ownerComponent})
        }

        if (node[childKey]) {
            output[childKey] = [];

            for (let i = 0, len = node[childKey].length; i < len; i++) {
                let item        = node[childKey][i],
                    currentItem = item,
                    childOwner  = ownerComponent,
                    childDepth;

                // A missing child (a hole in a sparse array, null or undefined) renders nothing, as in vdom.Helper#createVnode
                if (item == null) {
                    continue
                }

                if (currentItem.componentId) {
                    const component = ComponentManager.get(currentItem.componentId);

                    // Another root of the same batch diffs this subtree; expanding it here would diff it twice.
                    if (boundaryIds?.has(currentItem.componentId)) {
                        output[childKey].push({...currentItem, neoIgnore: true});
                        continue
                    }

                    // Sparse Tree Generation & Scoped Updates
                    // We prune the branch (send a placeholder) if:
                    // 1. We are at the depth boundary (depth === 1) AND it's not a merged update.
                    // 2. We are in a Merged Update (mergedChildIds exists) AND this component is not in the AllowList (not dirty/bridge).
                    // Exception: We never prune if depth is -1 (Full Tree) or if the component is not mounted yet.
                    if (depth !== -1 && component?.vnode) {
                        const isExpandable = mergedChildIds?.has(currentItem.componentId);

                        if ((depth === 1 && !isExpandable) || (mergedChildIds && !isExpandable)) {
                            output[childKey].push({...currentItem, neoIgnore: true});
                            continue // Stop processing this branch, move to next item
                        }
                    }

                    // Expand the branch if it's part of a merged update, or if the depth requires it, OR if the vnode is missing
                    if (depth > 1 || depth === -1 || mergedChildIds?.has(currentItem.componentId) || !component?.vnode) {
                        // Use the correct tree type based on the childKey
                        const componentTree = childKey === 'cn' ? component?.vdom : component?.vnode;
                        if (componentTree) {
                            currentItem = componentTree;
                            childOwner  = component || ownerComponent
                        }
                    }
                }

                if (item.componentId) {
                    childDepth = (depth === -1) ? -1 : Math.max(0, depth - 1)
                } else {
                    childDepth = depth
                }

                output[childKey].push(this.#buildTree(currentItem, childDepth, mergedChildIds, childKey, boundaryIds, childOwner, nextStatic))
            }
        }

        return output
    }


    /**
     * @summary The length of the longest chain of nested components rooted at the given component, counting the
     * component itself as 1. A component with no child components is 1; one whose vdom references a
     * child which itself references another is 3.
     *
     * This is the inverse of the pruning `#buildTree` performs, and lives beside it so the two read the
     * same structure: a caller that needs a tree fully expanded down to `component` can pass
     * `distanceToComponent + getComponentDepth(component)` as its depth instead of a literal, which
     * would silently become a snapshot of whatever nesting happened to ship.
     *
     * @param {Neo.component.Base} component
     * @returns {Number}
     */
    getComponentDepth(component) {
        let depth = 1;

        const scan = node => {
            if (typeof node !== 'object' || node === null) {
                return
            }

            if (node.componentId) {
                const child = ComponentManager.get(node.componentId);

                if (child) {
                    depth = Math.max(depth, 1 + this.getComponentDepth(child));
                    return
                }
            }

            node.cn && node.cn.forEach(scan)
        };

        component?.vdom && scan(component.vdom);

        return depth
    }

    /**
     * @summary The components a payload shows: the given one, and each descendant `#buildTree` expands into it. What has
     * no vnode yet is always expanded, what `removeDom` keeps away from the DOM is left out.
     * @param {Object}             data
     * @param {Set<String>|null}   [data.boundaryIds=null]    Components the payload leaves as references
     * @param {Neo.component.Base} data.component
     * @param {Number}             data.depth
     * @param {Set<String>|null}   [data.mergedChildIds=null]
     * @returns {Neo.component.Base[]}
     */
    getShownComponents({boundaryIds=null, component, depth, mergedChildIds=null}) {
        let me     = this,
            {vdom} = component,
            shown  = [component],
            scan   = node => {
                if (!node || node.removeDom) {
                    return
                }

                let child = node.componentId && ComponentManager.get(node.componentId);

                if (!child) {
                    node.cn && node.cn.forEach(scan)
                } else if (!child.vdom.removeDom && !boundaryIds?.has(child.id) && (
                    depth === -1 || !child.vnode || (mergedChildIds ? mergedChildIds.has(child.id) : depth > 1)
                )) {
                    shown.push(...me.getShownComponents({
                        boundaryIds, component: child, depth: depth === -1 ? -1 : Math.max(0, depth - 1), mergedChildIds
                    }))
                }
            };

        if (!vdom.removeDom && vdom.cn) {
            vdom.cn.forEach(scan)
        }

        return shown
    }

    /**
     * Copies a given vdom tree, resolves and strips VDOM `i18n` pseudo-attributes on the App Worker
     * snapshot before any optional VDom Worker handoff, and replaces child component references with their vdom.
     * @param {Object}                  vdom
     * @param {Number}                  [depth=-1]
     * @param {Set<String>|null}        [mergedChildIds=null]
     * @param {Set<String>|null}        [boundaryIds=null] Components left as `neoIgnore` references at any depth.
     * Pass the same set to {@link #getVnodeTree}: the diff needs both trees cut at the same nodes.
     * @param {Neo.component.Base|null} [ownerComponent=null] Component owning the root `vdom` tree.
     * @returns {Object}
     */
    getVdomTree(vdom, depth=-1, mergedChildIds=null, boundaryIds=null, ownerComponent=null) {
        let resolvedOwner = ownerComponent || (vdom?.id ? ComponentManager.get(vdom.id) || null : null);

        return this.#buildTree(vdom, depth, mergedChildIds, 'cn', boundaryIds, resolvedOwner, false)
    }

    /**
     * Copies a given vnode tree and replaces child component references with their vnode.
     * @param {Object} vnode
     * @param {Number} [depth=-1]
     * @param {Set<String>|null} [mergedChildIds=null]
     * @param {Set<String>|null} [boundaryIds=null] Components left as `neoIgnore` references at any depth.
     * @returns {Object}
     */
    getVnodeTree(vnode, depth=-1, mergedChildIds=null, boundaryIds=null) {
        return this.#buildTree(vnode, depth, mergedChildIds, 'childNodes', boundaryIds, null, false)
    }
}

export default Neo.setupClass(TreeBuilder);
