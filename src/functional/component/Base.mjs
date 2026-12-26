import Abstract         from '../../component/Abstract.mjs';
import Effect           from '../../core/Effect.mjs';
import NeoArray         from '../../util/Array.mjs';
import VDomUtil         from '../../util/VDom.mjs';
import {isHtmlTemplate} from '../util/html.mjs';

const
    activeDomListenersSymbol = Symbol.for('activeDomListeners'),
    autoIdSymbol             = Symbol.for('vdomAutoId'),
    hookIndexSymbol          = Symbol.for('hookIndex'),
    hooksSymbol              = Symbol.for('hooks'),
    pendingDomEventsSymbol   = Symbol.for('pendingDomEvents'),
    vdomToApplySymbol        = Symbol('vdomToApply');

/**
 * @summary A component whose `createVdom()` returns its `vdom` and runs again when a reactive value it reads changes.
 *
 * Extend it or use `defineComponent()`. `useConfig()` holds local state and `useEvent()` adds DOM listeners.
 * {@link Neo.component.Base} is the class-based counterpart.
 * @class Neo.functional.component.Base
 * @extends Neo.component.Abstract
 */
class FunctionalBase extends Abstract {
    static config = {
        /**
         * @member {String} className='Neo.functional.component.Base'
         * @protected
         */
        className: 'Neo.functional.component.Base',
        /**
         * @member {Boolean} enableHtmlTemplates_=false
         * @reactive
         * Set this to true to enable using tagged template literals for VDOM creation
         * via the render() method. This will lazy load the html parser.
         */
        enableHtmlTemplates_: false,
        /**
         * @member {String} ntype='functional-component'
         * @protected
         */
        ntype: 'functional-component',
        /**
         * The vdom markup for this component.
         * @member {Object} vdom={}
         */
        vdom: {}
    }

    /**
     * Neo component instances, which got defined inside createVdom()
     * @member {Map|null} childComponents=null
     */
    childComponents = null
    /**
     * @member {Neo.functional.util.HtmlTemplateProcessor|null} htmlTemplateProcessor=null
     * @private
     */
    htmlTemplateProcessor = Neo.ns('Neo.functional.util.HtmlTemplateProcessor')
    /**
     * Internal Map to store the next set of components after the createVdom() Effect has run.
     * @member {Map|null} nextChildComponents=null
     * @private
     */
    #nextChildComponents = null

    /**
     * @param {Object} config
     */
    construct(config) {
        let me   = this,
            opts = {configurable: true, enumerable: false, writable: true};

        if (!Object.hasOwn(me, 'vdom') && me.vdom) {
            me.vdom = Neo.clone(me.vdom, true)
        }

        super.construct(config);

        // The build process replaces `render()` with `createVdom()`. Disable runtime
        // templates in non-development builds unless an uncompiled `render()` remains.
        if (me.enableHtmlTemplates && !me.usesRuntimeHtmlTemplates()) {
            me.enableHtmlTemplates = false
        }

        Object.defineProperties(me, {
            [activeDomListenersSymbol]: {...opts, value: []},
            [hookIndexSymbol]         : {...opts, value: 0},
            [hooksSymbol]             : {...opts, value: []},
            [pendingDomEventsSymbol]  : {...opts, value: []},
            [vdomToApplySymbol]       : {...opts, value: null}
        });

        // Creates a reactive effect that re-executes createVdom() when dependencies change.
        me.vdomEffect = new Effect({
            fn: () => {
                me[hookIndexSymbol]        = 0;
                me[pendingDomEventsSymbol] = []; // Clear pending events for new render
                me[vdomToApplySymbol]      = me.createVdom(me)
            },
            componentId: me.id,
            subscriber : {
                id   : me.id,
                fn   : me.onEffectRunStateChange,
                scope: me
            }
        })
    }

    /**
     * Triggered after the isReady config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsReady(value, oldValue) {
        super.afterSetIsReady(value, oldValue);

        let me = this;

        if (value && me.missedReadyState) {
            me.vdomEffect.run();
            delete me.missedReadyState
        }
    }

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (value && oldValue !== undefined) {
            // Initial registration of DOM event listeners when component mounts
            this.applyPendingDomListeners()
        }
    }

    /**
     * Triggered after the windowId config got changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        this.childComponents?.forEach(childData => {
            childData.instance.windowId = value
        })
    }

    /**
     * Applies the pending DOM event listeners and updates the active list.
     * @private
     */
    applyPendingDomListeners() {
        let
            me            = this,
            activeEvents  = me[activeDomListenersSymbol],
            pendingEvents = me[pendingDomEventsSymbol];

        if (pendingEvents.length > 0) {
            if (!Neo.isEqual(activeEvents, pendingEvents)) {
                if (activeEvents?.length > 0) {
                    // Remove old dynamic listeners
                    me.removeDomListeners(me[activeDomListenersSymbol])
                }

                me.addDomListeners([...pendingEvents]);

                me[activeDomListenersSymbol] = [...pendingEvents]
            }

            // Clear pending events for next `createVdom()` Effect run
            me[pendingDomEventsSymbol] = []
        }
    }

    /**
     * A lifecycle hook that runs after a state change has been detected but before the
     * VDOM update is dispatched. It provides a dedicated place for logic that needs to
     * execute before rendering, such as calculating derived data or caching values.
     *
     * You can prevent the VDOM update by returning `false` from this method. This is
     * useful for advanced cases where you might want to manually trigger a different
     * update after modifying other component configs.
     *
     * **IMPORTANT**: Do not change the value of any config that is used as a dependency
     * within the `createVdom` method from inside this hook, as it will cause an
     * infinite update loop. This hook is for one-way data flow, not for triggering
     * cascading reactive changes.
     *
     * @returns {Boolean|undefined} Return `false` to cancel the upcoming VDOM update.
     * @example
     * beforeUpdate() {
     *     // Perform an expensive calculation and cache the result on the instance
     *     this.processedData = this.processRawData(this.rawData);
     *
     *     // Example of conditionally cancelling an update
     *     if (this.processedData.length === 0 && this.vdom.cn?.length === 0) {
     *         return false; // Don't re-render if there's nothing to show
     *     }
     * }
     */
    beforeUpdate() {
        // This method can be overridden by subclasses
    }

    /**
     * This method is called by the HtmlTemplateProcessor after the async parsing is complete.
     * It then continues the component update lifecycle.
     * @param {Object} parsedVdom The VDOM object received from the parser addon.
     * @protected
     */
    continueUpdateWithVdom(parsedVdom) {
        let me = this;

        // 1. Apply new VDOM to instance immediately so getVdomRoot() works on the new structure
        for (const key in me.vdom) delete me.vdom[key];
        Object.assign(me.vdom, parsedVdom);

        // 2. Identify Root and Apply ID (User's Requirement)
        let root = me.getVdomRoot();

        if (me.id) {
            root.id = me.id
        }

        // 2b. Normalize nested arrays, falsy entries, and primitive children in `cn`
        me.normalizeVdomChildren(root);

        // 3. Generate IDs (now using correct root ID as prefix)
        me.generateIds(root);

        // 4. Prepare Optimization Map
        let vnodeMap = new Map();

        if (me.vnode) {
            let populateMap = (node) => {
                if (node.id) vnodeMap.set(node.id, node);
                node.childNodes?.forEach(populateMap);
            };
            populateMap(me.vnode);
        }

        // 5. Process Components & Preserve State (modifies root in-place)
        // Create a new map for components instantiated in this render cycle
        me.#nextChildComponents = new Map();

        // Process the newVdom to instantiate components
        // The parentId for these components will be the functional component's id
        let processedVdom = me.processVdomForComponents(root, me.id, undefined, vnodeMap);

        if (processedVdom !== root) {
             for (const key in me.vdom) delete me.vdom[key];
             Object.assign(me.vdom, processedVdom)
        }


        // 6. Cleanup Child Components
        // Destroy components that are no longer present in the new VDOM
        if (me.childComponents?.size > 0) {
            [...me.childComponents].forEach(([key, childData]) => {
                if (!me.#nextChildComponents.has(key)) {
                    me.childComponents.delete(key);
                    childData.instance.destroy()
                }
            })
        }

        // 7. Update Child References
        // If this component created other classic or functional components,
        // include their full vdom into the next update cycle.
        let oldKeys        = me.childComponents ? new Set(me.childComponents.keys()) : new Set(),
            hasNewChildren = false;

        for (const newKey of me.#nextChildComponents.keys()) {
            if (!oldKeys.has(newKey)) {
                hasNewChildren = true;
                break
            }
        }

        if (hasNewChildren) {
            // When new child components are created, we need to send their full VDOM
            // to the vdom-worker, so they can get rendered.
            // Subsequent updates will be granular via diffAndSet() => set() on the child.
            me.updateDepth = -1;
        }

        // Update the main map of instantiated components
        me.childComponents = me.#nextChildComponents;

        // 8. CLS Merging
        if (me.cls) {
            root.cls = NeoArray.union(me.cls, root.cls)
        }

        // 9. Reset Symbol
        me[vdomToApplySymbol] = null;

        // 10. Update Call
        if (me.beforeUpdate() !== false) {
            me.updateVdom()
        }

        // 11. Listeners
        // Update DOM event listeners based on the new render
        if (me.mounted) {
            me.applyPendingDomListeners()
        }
    }

    /**
     * Override this method in your functional component to return its VDOM structure.
     * This method will be automatically re-executed when any of the component's configs change.
     * To access data from a state provider, use `config.data`.
     * @param {Neo.functional.component.Base} config - Mental model: while it contains the instance, it makes it clear to access configs
     * @returns {Object} The VDOM structure for the component.
     */
    createVdom(config) {
        let me = this;

        if (me.enableHtmlTemplates && typeof me.render === 'function') {
            return me.render(config)
        }

        return {}
    }

    /**
     * Destroys the functional component
     * @param {Boolean} [updateParentVdom=false] true to remove the component from the parent vdom => real dom
     * @param {Boolean} [silent=false] true to update the vdom silently (useful for destroying multiple child items in a row)
     */
    destroy(updateParentVdom=false, silent=false) {
        let me = this;

        me.vdomEffect?.destroy();

        // Destroy all classic components instantiated by this functional component
        me.childComponents?.forEach(childData => {
            childData.instance.destroy(false, true) // Pass silent=true
        });
        me.childComponents?.clear();

        // Remove any pending DOM event listeners that might not have been mounted
        me[pendingDomEventsSymbol] = null;

        super.destroy(updateParentVdom, silent)
    }

    /**
     * This method recursively compares the new VDOM config with the last applied config
     * for a given component instance and its sub-instances.
     * @param {Neo.core.Base} instance The component instance to update.
     * @param {Object} newConfig The new configuration object from the VDOM.
     * @param {Object} lastConfig The last applied configuration object.
     * @private
     */
    diffAndSet(instance, newConfig, lastConfig) {
        let deltaConfig = {};

        for (const key in newConfig) {
            let newValue = newConfig[key],
                oldValue = lastConfig[key];

            if (!Neo.isEqual(newValue, oldValue)) {
                // If the config property is an object and it maps to a sub-component instance, recurse.
                if (Neo.typeOf(newValue) === 'Object' && Neo.typeOf(instance[key]) === 'NeoInstance') {
                    this.diffAndSet(instance[key], newValue, oldValue || {})
                } else {
                    // Otherwise, add it to the delta to be set on the current instance.
                    deltaConfig[key] = newValue
                }
            }
        }

        // Only call set() if there are actual changes for the current instance.
        if (Object.keys(deltaConfig).length > 0) {
            instance.set(deltaConfig)
        }
    }

    /**
     * @summary Loads and binds the runtime HTML template processor when required.
     * @returns {Promise<void>}
     */
    async initAsync() {
        await super.initAsync();

        if (this.usesRuntimeHtmlTemplates()) {
            let processor = Neo.ns('Neo.functional.util.HtmlTemplateProcessor');

            if (!processor) {
                processor = (await import('../util/HtmlTemplateProcessor.mjs')).default
            }

            this.htmlTemplateProcessor = processor
        }
    }

    /**
     * Traverses the VDOM tree and assigns deterministic IDs to nodes that lack them.
     * Uses a "Scoped" strategy:
     * - If a node has a custom ID, that ID becomes the new prefix for its descendants.
     * - If a node lacks an ID, it gets `prefix + '__' + index`.
     * - Indices reset for each new scope (prefix).
     *
     * This ensures that inserting/removing nodes only affects the indices within the immediate
     * parent scope, while sub-trees with custom IDs remain stable.
     *
     * @param {Object} vdom
     * @param {String} [prefix=this.id]
     * @param {Map} [scopeMap=new Map()] Tracks the counter for each prefix
     */
    generateIds(vdom, prefix=this.id, scopeMap=new Map()) {
        if (!vdom) return;

        if (vdom.componentId) {
            if (vdom[autoIdSymbol]) {
                let count = scopeMap.get(prefix) || 0;
                scopeMap.set(prefix, count + 1)
            }
            return
        }

        // If the node has a custom ID, it becomes the new prefix for its children
        if (vdom.id && !vdom[autoIdSymbol]) {
            prefix = vdom.id
        } else {
            // Otherwise, generate an ID based on the current prefix and its counter
            let count = scopeMap.get(prefix) || 0;
            vdom.id = prefix + '__' + count;
            vdom[autoIdSymbol] = true;
            scopeMap.set(prefix, count + 1)
        }

        vdom.cn?.forEach(child => this.generateIds(child, prefix, scopeMap))
    }

    /**
     * @summary Returns whether a VDOM child is an anonymous plain text node safe to hoist onto `text`.
     * @param {*} node
     * @returns {Boolean}
     * @protected
     */
    isAnonymousTextNode(node) {
        if (!node || typeof node !== 'object' || node.vtype !== 'text') {
            return false
        }

        return Object.keys(node).every(key => key === 'vtype' || key === 'text')
    }

    /**
     * @summary Flattens nested arrays, drops falsy entries, coalesces adjacent primitive text, and preserves keyed text nodes in `cn`.
     * @param {Object} vdom
     * @protected
     */
    normalizeVdomChildren(vdom) {
        if (!vdom || typeof vdom !== 'object' || vdom.componentId) {
            return
        }

        if (Array.isArray(vdom.cn) && vdom.cn.length > 0) {
            let entries = [],
                collect = item => {
                    if (item === false || item == null) {
                        return
                    }

                    if (Array.isArray(item)) {
                        item.forEach(collect)
                    } else if (typeof item === 'object') {
                        this.normalizeVdomChildren(item);
                        entries.push({kind: 'node', value: item})
                    } else {
                        let text = String(item);
                        entries.push({kind: text.trim() === '' ? 'space' : 'text', value: text})
                    }
                };

            vdom.cn.forEach(collect);

            let flattened   = [],
                hasText     = false,
                pendingText = '',
                flushText   = () => {
                    if (hasText) {
                        flattened.push({vtype: 'text', text: pendingText});
                        hasText     = false;
                        pendingText = ''
                    }
                };

            for (let i = 0; i < entries.length; i++) {
                let entry = entries[i];

                if (entry.kind === 'node') {
                    flushText();
                    flattened.push(entry.value)
                } else if (entry.kind === 'text') {
                    hasText      = true;
                    pendingText += entry.value
                } else if (hasText) {
                    let j = i + 1;

                    while (entries[j]?.kind === 'space') {
                        j++
                    }

                    if (entries[j]?.kind === 'text') {
                        pendingText += entry.value
                    }
                }
            }

            flushText();

            if (flattened.length === 0) {
                delete vdom.cn
            } else if (flattened.length === 1 && this.isAnonymousTextNode(flattened[0]) && vdom.text === undefined) {
                vdom.text = flattened[0].text;
                delete vdom.cn
            } else {
                vdom.cn = flattened
            }
        }
    }

    /**
     * This handler runs when the effect's `isRunning` state changes.
     * It runs outside the effect's tracking scope, preventing feedback loops.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    onEffectRunStateChange(value, oldValue) {
        // When the effect has just finished running...
        if (value === false) {
            let me      = this,
                newVdom = me[vdomToApplySymbol];

            if (newVdom) {
                // If the result is an HtmlTemplate, hand it off to the processor
                if (newVdom[isHtmlTemplate]) {
                    if (me.htmlTemplateProcessor) {
                        me.htmlTemplateProcessor.process(newVdom, me)
                    } else {
                        me.missedReadyState = true;
                        // By calling this with an empty object, we ensure that the parent container
                        // renders a placeholder DOM node for this component, which we can then
                        // populate later once the template processor is ready.
                        me.continueUpdateWithVdom({})
                    }
                    return // Stop execution, the processor will call back
                }

                // Continue with the standard JSON-based VDOM update
                me.continueUpdateWithVdom(newVdom)
            }
        }
    }

    /**
     * Recursively processes a VDOM node in place to instantiate components defined within it
     * and converts component definitions into `{componentId}` references, preserving tracked
     * child instances when memoized VDOM subtrees are reused across renders.
     * @param {Object} vdomTree The VDOM node to process.
     * @param {String} parentId The ID of the parent component (the functional component hosting it).
     * @param {Number} [parentIndex] The index of the vdomNode within its parent's children.
     * @param {Map<String, Object>} [vnodeMap] Optimization map for O(1) VNode lookups.
     * @returns {Object} The processed VDOM node, potentially replaced with a component reference.
     * @private
     */
    processVdomForComponents(vdomTree, parentId, parentIndex, vnodeMap) {
        if (!vdomTree) {
            return vdomTree
        }

        let me = this;

        // If it's already a component reference (e.g. from a memoized subtree), carry its tracking forward
        if (vdomTree.componentId) {
            let childData = me.childComponents?.get(vdomTree.componentId);

            if (childData) {
                me.#nextChildComponents.set(vdomTree.componentId, childData)
            }

            return vdomTree
        }

        // Check if it's a component definition (functional or classic)
        if (vdomTree.className || vdomTree.module || vdomTree.ntype) {
            // Components are reconciled based on their `id` property in the VDOM definition.
            // If no `id` is provided, a new instance will be created on every render.
            let componentKey = vdomTree.id;

            if (!componentKey) {
                console.error([
                        'Component definition in functional component VDOM is missing an "id". For stable reconciliation, ',
                        'especially in dynamic lists, provide a unique "id" property.'
                    ].join(''),
                    vdomTree
                )
            }

            let childData = me.childComponents?.get(componentKey),
                newConfig = {...vdomTree}, // Shallow copy
                instance;

            delete newConfig.className;
            delete newConfig.id;
            delete newConfig.module;
            delete newConfig.ntype;

            if (!childData) {
                me.childComponents ??= new Map();

                // Instantiate the component
                instance = Neo[(vdomTree.className || vdomTree.module) ? 'create' : 'ntype']({
                    ...vdomTree,
                    parentId,
                    parentIndex,
                    windowId: me.windowId
                });
            } else {
                instance = childData.instance;

                // Recursively diff and set configs
                this.diffAndSet(instance, newConfig, childData.lastConfig);
            }

            // Add to the new map for tracking in this render cycle
            me.#nextChildComponents.set(componentKey, {
                instance,
                lastConfig: newConfig
            });

            // Replace the definition with a reference using the component's own method
            let ref = instance.createVdomReference();

            if (vdomTree[autoIdSymbol]) {
                ref[autoIdSymbol] = true
            }

            return ref;
        }

        // Recursively process children
        if (vdomTree.cn && Array.isArray(vdomTree.cn)) {
            vdomTree.cn = vdomTree.cn.map((child, index) =>
                me.processVdomForComponents(child, parentId, index, vnodeMap)
            )
        }

        // Preservation: if this node matches an existing node in the persistent VNODE by ID,
        // copy over the scroll state. The VNODE is the source of truth for scroll state
        // as it is updated directly by onScrollCapture (Main Thread -> App Worker).
        if (vdomTree.id && vnodeMap) {
            let vnode = vnodeMap.get(vdomTree.id);
            if (vnode) {
                if (Neo.isNumber(vnode.scrollTop)) {
                    vdomTree.scrollTop = vnode.scrollTop
                }
                if (Neo.isNumber(vnode.scrollLeft)) {
                    vdomTree.scrollLeft = vnode.scrollLeft
                }
            }
        }

        return vdomTree
    }

    /**
     * @summary Returns whether this component requires runtime HTML template parsing.
     * @returns {Boolean}
     * @protected
     */
    usesRuntimeHtmlTemplates() {
        let me = this;

        if (!me.enableHtmlTemplates) {
            return false
        }

        if (Neo.config.environment === 'development') {
            return true
        }

        return typeof me.render === 'function' && me.createVdom === FunctionalBase.prototype.createVdom
    }
}

export default Neo.setupClass(FunctionalBase);
