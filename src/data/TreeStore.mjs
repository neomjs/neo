import ClassSystemUtil from '../util/ClassSystem.mjs';
import PathNormalizer  from './normalizer/Path.mjs';
import RecordFactory   from './RecordFactory.mjs';
import Store           from './Store.mjs';
import TreeModel       from './TreeModel.mjs';
import TreeMutations   from './TreeMutations.mjs';

const
    countMutations     = Symbol.for('countMutations'),
    initialIndexSymbol = Symbol.for('initialIndex'),
    isFiltered         = Symbol.for('isFiltered'),
    isSorted           = Symbol.for('isSorted'),
    projectionFields   = new Set(['childCount', 'collapsed', 'siblingCount', 'siblingIndex']),
    silentUpdateMode   = Symbol.for('silentUpdateMode'),
    updatingIndex      = Symbol.for('updatingIndex');

/**
 * @summary Manages hierarchical data by projecting a visible subset into a flat array for virtual scrolling.
 *
 * `Neo.data.TreeStore` is the architectural bridge between deep, hierarchical data and flat,
 * high-performance UI components like `Neo.grid.Container`.
 *
 * ### The Projection Architecture
 * Unlike a standard `Store` which manages a single flat array, `TreeStore` maintains two distinct states:
 * 1. **The Structural Layer (`#childrenMap`, `#allRecordsMap`):** These native `Map`s hold the complete
 *    tree structure and all data nodes (visible or hidden) in O(1) accessible memory. It intentionally avoids
 *    using a secondary `Neo.collection.Base` for `#allRecordsMap` to prevent memory bloat and "flat array" impedance mismatches.
 * 2. **The Projection Layer (inherited `items` array):** This is a flattened array containing *only* the currently
 *    expanded (visible) nodes. UI components bind to this array, allowing them to render 50k row TreeGrids using
 *    standard virtual scrolling without knowing it's a tree.
 *
 * ### Reactivity & Mutations
 * - **Visibility (Expand/Collapse):** Toggling a node mathematically splices its visible descendants into or
 *   out of the Projection Layer, triggering targeted UI updates.
 * - **Structural Mutations (CRUD):** The overridden `splice` method acts as the single source of truth,
 *   safely updating the Structural Layer (preventing ghost nodes) and recalculating the visible delta.
 * - **ARIA & Accessibility:** During mutations, `siblingCount` and `siblingIndex` are written directly to the records.
 *   This explicitly sacrifices write performance (O(N) during ingestion) to guarantee maximum read performance
 *   (O(1) property access) in the `grid.Row` hot-path rendering loop (60-120fps).
 *
 * @class Neo.data.TreeStore
 * @extends Neo.data.Store
 * @see Neo.grid.Container
 * @see Neo.grid.column.Tree
 */
class TreeStore extends Store {
    static config = {
        /**
         * @member {String} className='Neo.data.TreeStore'
         * @protected
         */
        className: 'Neo.data.TreeStore',
        /**
         * @member {String} ntype='tree-store'
         * @protected
         */
        ntype: 'tree-store',
        /**
         * @member {Neo.core.Base[]} mixins=[TreeMutations]
         */
        mixins: [TreeMutations],
        /**
         * @member {Neo.data.Model} model=TreeModel
         */
        model: TreeModel,
        /**
         * The normalizer backing `materializePath()`. Left unset, it is created on first use, so a
         * store that never materializes a path never pays for one. Provide a config to change the
         * path grammar, e.g. `pathNormalizer: {separator: '.'}`.
         * @member {Object|Neo.data.normalizer.Path|null} pathNormalizer_=null
         * @reactive
         */
        pathNormalizer_: null,
        /**
         * If true, expanding a node will automatically collapse its siblings. This includes root nodes.
         * @member {Boolean} singleExpand=false
         */
        singleExpand: false
    }

    /**
     * Active `onRecordChange` payload while `super.onRecordChange` evaluates `shouldReapplyFilters`.
     * @member {Object|null} #activeRecordChange=null
     * @private
     */
    #activeRecordChange = null
    /**
     * The foundation of the Structural Layer. A map containing all nodes (visible or hidden)
     * keyed by their keyProperty, ensuring O(1) node retrieval regardless of expansion state.
     * @member {Map} #allRecordsMap
     * @private
     */
    #allRecordsMap = new Map()
    /**
     * Coalesces silent derived field changes on hydrated records during an `updateRows` batch so each affected
     * record publishes once with `isBatch: true` after projection settles and before `rowsChange`.
     * @member {Map<Object, Map<String, Object>>} #batchDerivedChanges
     * @private
     */
    #batchDerivedChanges = new Map()
    /**
     * The hierarchy of the Structural Layer. A map containing arrays of child nodes,
     * keyed by their parentId (or 'root'), enabling fast top-down recursive operations.
     * @member {Map} #childrenMap
     * @private
     */
    #childrenMap = new Map()
    /**
     * True while derived projection writes (`collapsed`, `childCount`, sibling ARIA stats) publish after
     * `doSort()`, `filter()`, or `clearFilters()`, suppressing re-entrant filter or sort reapplication only
     * for changes limited to those four tree-owned projection fields.
     * @member {Boolean} #settlingProjection=false
     * @private
     */
    #settlingProjection = false
    /**
     * Transient sibling placement descriptor active only during {@link #insertNode} or {@link #moveNode}.
     * @member {Object|null} siblingPlacement=null
     * @protected
     */
    siblingPlacement = null

    /**
     * @summary Inserts a node into a parent's child array, resolving membership by key.
     *
     * `#allRecordsMap` is keyed, so re-adding a node overwrites its entry. `#childrenMap` holds arrays,
     * where membership has to be scanned for — and scanning by object identity is a membership test an
     * equal-but-distinct literal can never satisfy, which is the ordinary shape for anything re-read
     * from a config, a fixture or an API. Identity-scanning therefore appended the new literal beside
     * the object it had just replaced: the child array held a stale node and a live one under the same
     * key, `getCount()` reported one child while `getChildren()` returned two, and `updateSiblingStats()`
     * published the array's length as `siblingCount` — a level with a single node announcing "1 of 2" to
     * a screen reader while the rendered tree looked entirely correct.
     *
     * Resolving by key keeps both maps pointing at the same record: an existing key is replaced in place,
     * so the re-added field values win and the stale object stops being reachable through `getChildren()`.
     * Re-adding the exact same reference stays a no-op, and `affectedParents` grows only when the array
     * actually changed, so `updateSiblingStats()` runs for a replacement and not for a no-op.
     *
     * **Why the caller hands over the previous record rather than letting this scan for the key.**
     * Ingestion is already O(N) over a level, so a per-node key scan makes a bulk load O(N²) — with a
     * record getter on every comparison rather than a reference check. Measured over 20k flat siblings,
     * that is the difference between 0.5s and 11.6s, in the one class whose whole premise is 50k-record
     * ingestion. A key absent from `#allRecordsMap` cannot be in any child array, so the common path —
     * ingesting a genuinely new node — never scans at all, and only a real re-add pays for the lookup.
     *
     * @param {String|Number} parentId The child array to insert into. Root-level nodes live under 'root'.
     * @param {Object|Neo.data.Record} data
     * @param {Object|Neo.data.Record|undefined} existing What this key resolved to BEFORE the current
     * ingestion overwrote it; `undefined` for a key the Structural Layer has never held.
     * @param {Set} affectedParents Collects the parents whose derived stats need recalculating.
     * @private
     */
    #addChild(parentId, data, existing, affectedParents) {
        let me       = this,
            siblings = me.#childrenMap.get(parentId),
            index    = -1;

        if (!siblings) {
            siblings = [];
            me.#childrenMap.set(parentId, siblings)
        }

        if (existing) {
            index = siblings.indexOf(existing);

            // `hydrateRecord()` heals both maps in step, so identity resolves the entry in practice.
            // The key scan is the fallback for a node whose two map entries have drifted apart —
            // without it, a drifted entry would silently duplicate exactly as it used to.
            if (index < 0) {
                let key = me.getKey(data);

                index = siblings.findIndex(sibling => me.getKey(sibling) === key)
            }
        }

        if (index > -1) {
            // Same reference: the node is already parented here, so nothing derived can have changed.
            if (siblings[index] === data) {
                return
            }

            siblings[index] = data
        } else if (me.siblingPlacement?.parentId === parentId) {
            siblings.splice(me.resolveSiblingInsertIndex(siblings, me.siblingPlacement), 0, data)
        } else {
            siblings.push(data)
        }

        affectedParents.add(parentId)
    }

    /**
     * @summary Refuses a history: expanding, collapsing and moving a node are field writes here, which a
     * field-edit history would record as undo steps, each dropping the redo tail.
     * @param {Object|Neo.data.StoreHistory|null} value
     * @param {Object|Neo.data.StoreHistory|null} oldValue
     * @protected
     * @returns {null}
     */
    beforeSetHistory(value, oldValue) {
        this.assertNotSealing();
        value && Neo.logError(`${this.className}: a TreeStore does not support history`);

        return null
    }

    /**
     * Triggered before the pathNormalizer config gets changed.
     * Instantiates a config object, defaulting to `Neo.data.normalizer.Path`. A falsy value stays
     * falsy on purpose: the normalizer is created on first `materializePath()` call, not eagerly for
     * every store.
     * @param {Object|Neo.data.normalizer.Path|null} value
     * @param {Object|Neo.data.normalizer.Path|null} oldValue
     * @protected
     * @returns {Neo.data.normalizer.Path|null}
     */
    beforeSetPathNormalizer(value, oldValue) {
        this.assertNotSealing();
        oldValue?.destroy();

        return value ? ClassSystemUtil.beforeSetInstance(value, PathNormalizer) : value
    }

    /**
     * @summary Overrides `clear` to prevent memory leaks and split-brain states.
     *
     * The base `Store.clear()` only truncates the flat `_items` array (the Projection Layer).
     * If this override didn't exist, calling `clear()` on a TreeStore would leave `#allRecordsMap`
     * and `#childrenMap` fully populated, causing a massive memory leak and putting the UI out
     * of sync with the data model.
     *
     * This method ensures both the Projection Layer (via `super.clear()`) and the Structural Layer
     * are completely wiped. It also resets the `_keptNodes` mask used for filtering.
     */
    clear() {
        let me = this;

        me.assertNotSealing();
        super.onItemsRemoved(me.#allRecordsMap.values());
        me.#allRecordsMap.clear();
        me.#batchDerivedChanges.clear();
        me.#childrenMap.clear();
        me._keptNodes?.clear();
        me._keptNodes = null;

        super.clear()
    }

    /**
     * @summary Clears all active filters and completely rebuilds the visible projection.
     *
     * Overrides the base `Collection` implementation which relies on a cloned `allItems` array
     * to remember the unfiltered state. TreeStore bypasses `allItems` entirely, relying on
     * its `#allRecordsMap` and the `_keptNodes` visibility mask.
     *
     * This method removes the mask and forces a top-down re-calculation of the `_items` array
     * to instantly restore the full visible hierarchy.
     *
     * @param {Boolean} [silent=false] True to prevent firing the 'filter' event
     */
    clearFilters(silent=false) {
        let me = this;

        me.assertNotSealing();
        me.filters = [];
        me._keptNodes?.clear();
        me._keptNodes = null;

        me[isFiltered] = false;
        me.reprojectVisibleItems();
        me.settleSiblingStats();

        if (!silent && me[updatingIndex] === 0) {
            me.fire('filter', {
                isFiltered: false,
                scope     : me
            })
        }
    }

    /**
     * Collapses a node by mathematically removing its visible descendants from the
     * flat Projection Layer (`_items`), without altering the underlying Structural Layer.
     * @param {String|Number|Object|Neo.data.Record} nodeId
     */
    collapse(nodeId) {
        let me = this;

        me.assertNotSealing();

        let node = me.get(nodeId);

        if (!node || node.collapsed || node.isLeaf) {
            return
        }

        let key = me.getKey(node);

        node.collapsed = true;

        // Find how many visible descendants to remove
        let visibleDescendants = [],
            children           = me.#childrenMap.get(key) || [];

        for (let i = 0, len = children.length; i < len; i++) {
            me.collectVisibleDescendants(children[i], visibleDescendants)
        }

        if (visibleDescendants.length > 0) {
            let parentIndex = me.indexOf(node);
            if (parentIndex > -1) {
                // Pass the array of items to remove so `Collection.splice` removes them by key
                super.splice(null, visibleDescendants)
            }
        }
    }

    /**
     * @summary Collapses all nodes in the tree.
     *
     * Iterates through the entire structural layer, silently setting `collapsed = true`
     * on all non-leaf nodes. The visible projection (`_items`) is then completely
     * re-calculated from the roots, and a single `load` event is fired to trigger a forced UI refresh.
     * This avoids the O(N^2) cost of triggering individual `splice` operations.
     *
     * @param {Boolean} [silent=false] True to prevent firing the 'load' event
     */
    collapseAll(silent=false) {
        let me = this;

        me.assertNotSealing();

        for (let item of me.#allRecordsMap.values()) {
            if (!item.isLeaf && item.collapsed === false) {
                if (item.isRecord) {
                    item.setSilent({collapsed: true})
                } else {
                    item.collapsed = true
                }
            }
        }

        me.reprojectVisibleItems();

        if (!silent && me[updatingIndex] === 0) {
            me.fire('load', {
                forceViewData: true,
                items        : me._items
            })
        }
    }

    /**
     * Recursively traverses the Structural Layer (`#childrenMap`) to collect a node and
     * ALL of its descendants (visible or hidden). Used for deep cleanup operations.
     * @param {Object|Neo.data.Record} node
     * @param {Array} resultArr
     * @protected
     */
    collectAllDescendants(node, resultArr) {
        resultArr.push(node);

        let me       = this,
            key      = me.getKey(node),
            children = me.#childrenMap.get(key) || [];

        for (let i = 0, len = children.length; i < len; i++) {
            me.collectAllDescendants(children[i], resultArr)
        }
    }

    /**
     * Recursively traverses the Structural Layer (`#childrenMap`) to project a node and
     * its currently expanded (visible) descendants into a flat array for the Projection Layer.
     * @param {Object|Neo.data.Record} node
     * @param {Array} resultArr
     * @protected
     */
    collectVisibleDescendants(node, resultArr) {
        let me  = this,
            key = this.getKey(node);

        if (me._keptNodes && !me._keptNodes.has(key)) {
            return
        }

        resultArr.push(node);

        if (node.collapsed === false) {
            let children = me.#childrenMap.get(key) || [];

            for (let i = 0, len = children.length; i < len; i++) {
                me.collectVisibleDescendants(children[i], resultArr)
            }
        }
    }

    /**
     * @summary Releases the lazily created path normalizer and clears the structural layer maps alongside the store.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me = this;

        me.assertNotSealing();
        me.pathNormalizer?.destroy();
        me.#allRecordsMap.clear();
        me.#batchDerivedChanges.clear();
        me.#childrenMap.clear();
        me._keptNodes?.clear();
        super.destroy(...args)
    }

    /**
     * @summary Hierarchically sorts the TreeStore and settles the projection before updating sibling stats.
     *
     * Overrides `Store.doSort` because the default implementation blindly sorts the flat `_items` array,
     * which would destroy the parent-child relationships (e.g., an alphabetical sort would mix
     * all parents and children globally).
     *
     * **Architectural Mechanics:**
     * 1. **Soft Hydration & Localized Sorting:** {@link #sortStructuralChildren} soft-hydrates sort fields on raw
     *    nodes across `#allRecordsMap` and applies active sorters individually to each `#childrenMap` array.
     * 2. **Projection Settlement:** The flat `_items` projection, key/count maps (`#rebuildKeysAndCount`),
     *    `isSorted` flag, and value bands (`calcValueBands`) all settle BEFORE sibling stats update, so
     *    `updateSiblingStats` and its `recordChange` listeners never observe an unsettled projection.
     * 3. **Sibling Stats & Notification:** `updateSiblingStats` updates each level against the settled projection,
     *    then fires `sort` unless silenced.
     *
     * @param {Object[]} [items=this._items] Ignored in TreeStore, as it sorts the entire tree structure.
     * @param {Boolean}  [silent=false]      True to suppress the `sort` event.
     * @protected
     * @fires sort
     */
    doSort(items=this._items, silent=false) {
        let me            = this,
            previousItems = me._items.slice();

        me.assertNotSealing();

        // 1. Soft-hydrate sort fields and hierarchically sort each children array in the Structural Layer
        if (!me.sortStructuralChildren()) {
            me[isSorted] = false;
            return
        }

        // 2. Settle _items, key/count maps, isSorted flag, and value bands before sibling stats run
        me[isSorted] = true;
        me.reprojectVisibleItems();

        // 3. Update sibling stats after the projection settles
        me.settleSiblingStats();

        // 4. Fire the sort event, passing the flat view items
        if (!silent && me[updatingIndex] === 0) {
            me.fire('sort', {
                items: me._items,
                previousItems,
                scope: me
            })
        }
    }

    /**
     * @summary Expands a node by projecting its visible children from the Structural Layer
     * into the flat Projection Layer (`_items`).
     *
     * Supports asynchronous loading if children are missing and an API/URL is configured.
     * Refuses synchronously while an `updateRows({seal})` callback is active.
     * @param {String|Number|Object|Neo.data.Record} nodeId The node or key to expand
     * @returns {Promise<void>}
     */
    expand(nodeId) {
        this.assertNotSealing();
        return this.expandNode(nodeId)
    }

    /**
     * @summary Expands all nodes in the tree.
     *
     * Iterates through the entire structural layer, silently setting `collapsed = false`
     * on all non-leaf nodes. The visible projection (`_items`) is then completely
     * re-calculated from the roots, and a single `load` event is fired to trigger a forced UI refresh.
     * This avoids the O(N^2) cost of triggering individual `splice` operations.
     *
     * @param {Boolean} [silent=false] True to prevent firing the 'load' event
     */
    expandAll(silent=false) {
        let me = this;

        me.assertNotSealing();

        for (let item of me.#allRecordsMap.values()) {
            if (!item.isLeaf && item.collapsed) {
                if (item.isRecord) {
                    item.setSilent({collapsed: false})
                } else {
                    item.collapsed = false
                }
            }
        }

        me.reprojectVisibleItems();

        if (!silent && me[updatingIndex] === 0) {
            me.fire('load', {
                forceViewData: true,
                items        : me._items
            })
        }
    }

    /**
     * @summary Async implementation of {@link #expand} after synchronous seal-guard validation.
     * @param {String|Number|Object|Neo.data.Record} nodeId The node or key to expand
     * @returns {Promise<void>}
     * @protected
     */
    async expandNode(nodeId) {
        let me   = this,
            node = me.get(nodeId);

        if (!node || node.collapsed === false || node.isLeaf || node.isLoading) {
            return
        }

        let key = me.getKey(node);

        if (me.singleExpand) {
            let siblings = me.getRawChildren(me.normalizeParentKey(node.parentId));
            for (let i = 0, len = siblings.length; i < len; i++) {
                let sibling = siblings[i];
                if (sibling !== node && sibling.collapsed === false) {
                    me.collapse(me.getKey(sibling))
                }
            }
        }

        // Clear previous error state on retry
        if (node.hasError) {
            node.hasError = false;
        }

        let children = me.#childrenMap.get(key) || [];

        // Case A: Children are already in memory
        if (children.length > 0) {
            node.collapsed = false;

            let visibleDescendants = [];
            for (let i = 0, len = children.length; i < len; i++) {
                me.collectVisibleDescendants(children[i], visibleDescendants)
            }

            let parentIndex = me.indexOf(node);
            if (parentIndex > -1) {
                super.splice(parentIndex + 1, 0, visibleDescendants)
            }
        }
        // Case B: Async Fetch required
        else if (me.url || me.api || me.parser) {
            node.isLoading = true;

            try {
                // The load() call will eventually trigger add(), which populates #childrenMap
                // but won't blindly append them to the flat array because their parent is known.
                await me.load({
                    append: true,
                    params: {parentId: key}
                });

                children = me.#childrenMap.get(key) || [];

                node.set({
                    collapsed: false,
                    isLoading: false
                });

                if (children.length > 0) {
                    let visibleDescendants = [];
                    for (let i = 0, len = children.length; i < len; i++) {
                        me.collectVisibleDescendants(children[i], visibleDescendants)
                    }

                    let parentIndex = me.indexOf(node);
                    if (parentIndex > -1) {
                        super.splice(parentIndex + 1, 0, visibleDescendants)
                    }
                }
            } catch (error) {
                node.set({
                    hasError : true,
                    isLoading: false
                });

                me.fire('loadError', {error, record: node})
            }
        }
    }

    /**
     * @summary Overrides standard Collection filtering to provide ancestor-aware tree filtering with active autoSort
     * and settled-projection notifications.
     *
     * Unlike a flat data store where filtering simply hides non-matching rows, a TreeGrid
     * must preserve the hierarchical context of any matching node. If a user searches
     * for a deeply nested file, hiding its parent folders would break the visual tree structure
     * and orphan the result.
     *
     * **Architectural Mechanics:**
     * 1. **Soft Hydration & Active AutoSort:** Raw nodes in `#allRecordsMap` are soft-hydrated for active filter
     *    fields. When `autoSort` and active sorters are enabled, {@link #sortStructuralChildren} sorts `#childrenMap`
     *    before projecting `_items` so filter and sort settle in one pass without firing a separate `sort` event.
     * 2. **Recursive Evaluation & Deferred Auto-Expand:** `evaluateNode` builds `_keptNodes` and silently sets
     *    `collapsed = false` on ancestors of matched descendants so projection sees them expanded without emitting
     *    mid-filter `recordChange` events against an unsettled `_items`.
     * 3. **Projection Settlement & Notifications:** `_items`, `#rebuildKeysAndCount()`, `isSorted`, and
     *    `calcValueBands()` settle first. Deferred auto-expand notifications (outside `isUpdatingRows`) and
     *    `updateSiblingStats()` then run against the settled projection, followed by a single `filter` event.
     *
     * @param {Boolean} [silent=false] True to suppress the `filter` event.
     * @protected
     * @fires filter
     */
    filter(silent=false) {
        let me            = this,
            activeFilters = me.filters.filter(f => f.effective),
            autoExpanded  = [];

        me.assertNotSealing();

        // 1. Soft hydration (raw items in Turbo Mode or unhydrated tree nodes)
        if (me.model?.hasComplexFields && activeFilters.length > 0) {
            let filterProperties = activeFilters.flatMap(f => f.fields || (f.property === null ? [] : [f.property]));

            filterProperties.length > 0 && me.resolveProjectionFields(me.#allRecordsMap.values(), filterProperties)
        }

        // 2. Apply active autoSort before evaluating and projecting so filter + sort settle in one pass
        let sorted = me.autoSort && me.sorters?.length > 0 && me.sortStructuralChildren();

        let isFilteredFlag = activeFilters.length > 0;
        me[isFiltered] = isFilteredFlag;

        if (!isFilteredFlag) {
            me._keptNodes = null
        } else {
            me._keptNodes = new Set();

            let evaluators = activeFilters.map(filter => filter.createEvaluator());

            let evaluateNode = (node, ancestorMatched) => {
                let key = me.getKey(node);

                let matchesSelf = true;
                for (let i = 0; i < evaluators.length; i++) {
                    if (evaluators[i](node)) {
                        matchesSelf = false;
                        break
                    }
                }

                let isKept                = matchesSelf || ancestorMatched;
                let hasMatchingDescendant = false;

                let children = me.#childrenMap.get(key) || [];
                for (let i = 0; i < children.length; i++) {
                    let childKept = evaluateNode(children[i], isKept);
                    if (childKept) {
                        hasMatchingDescendant = true
                    }
                }

                if (hasMatchingDescendant) {
                    isKept = true;
                    // Auto-expand ancestors silently; hydrated notifications publish after the projection settles
                    if (!matchesSelf && node.collapsed !== false) {
                        if (node.isRecord && me.model?.fieldsMap?.has('collapsed')) {
                            let changedFields = [];
                            node.notifyChange({changedFields, fields: {collapsed: false}, model: me.model, record: node}, true);
                            if (changedFields.length > 0) {
                                me.isUpdatingRows ? me.recordBatchDerivedChanges(node, changedFields) : autoExpanded.push({fields: changedFields, record: node})
                            }
                        } else {
                            node.collapsed = false
                        }
                    }
                }

                if (isKept) {
                    me._keptNodes.add(key)
                }

                return isKept || hasMatchingDescendant
            };

            let roots = me.#childrenMap.get('root') || [];
            for (let i = 0; i < roots.length; i++) {
                evaluateNode(roots[i], false)
            }
        }

        // 3. Re-project the flat array, key/count maps, isSorted flag, and value bands before notifications
        if (sorted) {
            me[isSorted] = true
        }

        me.reprojectVisibleItems();

        // 4. Publish deferred auto-expand changes and update sibling stats against the settled projection
        me.settleSiblingStats(autoExpanded);

        if (!silent && me[updatingIndex] === 0) {
            me.fire('filter', {
                isFiltered: me[isFiltered],
                scope     : me
            })
        }
    }

    /**
     * @summary Publishes coalesced batch-derived record changes once per record with `isBatch: true` before
     * reactive effects flush and `rowsChange` fires.
     * @param {Error[]} [errors] Collects subscriber errors for the enclosing batch
     * @protected
     */
    flushBatchRecords(errors) {
        let me = this;

        while (me.#batchDerivedChanges.size > 0) {
            let changes = [...me.#batchDerivedChanges].map(([record, byField]) => ({fields: [...byField.values()], record}));

            me.#batchDerivedChanges.clear();
            me.publishBatchRecords(changes, errors)
        }
    }

    /**
     * @summary Retrieves a visible or hidden node by key, falling back to {@link #getCanonicalKey} on a miss.
     * @param {Number|String|Object|Neo.data.Record} key
     * @returns {Object|null}
     */
    get(key) {
        if (this.isItem(key)) {
            key = this.getKey(key)
        }

        let me   = this,
            item = super.get(key); // Check the standard visible map first (fastest)

        if (!item) {
            let lookupKey = me.#allRecordsMap.has(key) ? key : me.getCanonicalKey(key);

            if (lookupKey !== undefined && me.#allRecordsMap.has(lookupKey)) {
                item = me.hydrateRecord(me.#allRecordsMap.get(lookupKey))
            }
        }

        return item || null
    }

    /**
     * @summary Returns the direct children of a node, regardless of expansion state.
     *
     * **Why this is not a scan of `items`:** `items` is the Projection Layer — it holds only the
     * currently visible nodes, so `find('parentId', key)` silently returns nothing for a collapsed
     * branch, and `collapsed` defaults to `true`. This reads the Structural Layer (`#childrenMap`)
     * directly instead.
     *
     * **Cost:** an O(1) lookup of the child array, then O(k) to hydrate and copy its k entries — not
     * O(1) overall.
     *
     * **Visibility vs order — they behave differently:**
     * - *Visibility:* expansion does not affect `getChildren()`, and filtering never hides structural children
     *   from it, because visibility is a property of the projection, not of the hierarchy.
     * - *Order:* `doSort()` — and `filter()` when `autoSort` and sorters are active, matching flat `Store` —
     *   reorders the child arrays in the Structural Layer itself, so the returned sibling order follows the
     *   store's current sort. That is the intended contract — it is how a level-at-a-time consumer inherits
     *   ordering it never has to implement.
     *
     * Consumers rendering one level at a time — a cascading menu, a breadcrumb, a column browser —
     * need exactly this: a branch's children without expanding the branch as a side effect.
     * `collectAllDescendants()` is the wrong tool for them, since it returns the entire subtree.
     *
     * Records are hydrated on the way out, so Turbo Mode (`autoInitRecords: false`) callers receive
     * real records rather than the raw objects held in the map.
     *
     * @param {String|Number} [parentId='root'] The parent node key. Root-level nodes live under 'root'.
     * @returns {Object[]} A new array of the direct child records; empty when the node has none.
     */
    getChildren(parentId='root') {
        let me       = this,
            children = me.#childrenMap.get(parentId);

        if (!children && parentId !== 'root') {
            let canonicalKey = me.getCanonicalKey(parentId);

            if (canonicalKey !== undefined && canonicalKey !== parentId) {
                children = me.#childrenMap.get(canonicalKey)
            }
        }

        return (children || []).map(item => me.hydrateRecord(item))
    }

    /**
     * @summary Returns the direct structural child entries without hydrating Turbo rows.
     * @param {String|Number} [parentId='root'] The parent node key; root-level nodes live under `'root'`
     * @returns {Array}
     * @protected
     */
    getRawChildren(parentId='root') {
        let me = this;
        return me.#childrenMap.get(parentId) || (parentId !== 'root' ? me.#childrenMap.get(me.getCanonicalKey(parentId)) : null) || []
    }

    /**
     * @summary Whether the store holds a node, a collapsed or filtered-out one included.
     * @returns {Boolean}
     * @protected
     */
    holdsRecords() {
        return this.#allRecordsMap.size > 0
    }

    /**
     * @summary Tells whether the active filters keep a node, expansion aside.
     *
     * Filtering is ancestor-aware (see {@link #filter}): a node is kept when it matches, when an ancestor
     * matched, or when a descendant matched. Without an active filter every node is kept. A
     * level-at-a-time consumer pairs this with {@link #getChildren}, which reads the Structural Layer and
     * therefore returns filtered-out children too.
     * @param {Number|String|Object|Neo.data.Record} nodeOrKey A record, a raw node, or its key
     * @returns {Boolean}
     */
    isKept(nodeOrKey) {
        let me           = this,
            {_keptNodes} = me,
            key;

        if (!_keptNodes) {
            return true
        }

        key = me.isItem(nodeOrKey) ? me.getKey(nodeOrKey) : nodeOrKey;

        return _keptNodes.has(key) || _keptNodes.has(me.getCanonicalKey(key))
    }

    /**
     * @summary Answers from the Structural Layer too, so a row under a collapsed parent or one the filters hide is held.
     * The visible projection answers first, as in {@link #get}: after a re-add it can hold a node apart from its
     * Structural Layer entry, and a batch writes the row `get()` hydrates.
     * @param {Number|String} key
     * @returns {Object|Neo.data.Record|undefined}
     * @protected
     */
    getRow(key) {
        let me = this;
        return super.getRow(key) ?? me.#allRecordsMap.get(me.#allRecordsMap.has(key) ? key : me.getCanonicalKey(key))
    }

    /**
     * @summary Refuses flat value counts; tree visibility is not a complete local facet population.
     * @returns {Object}
     */
    getFilterValues() {
        return {refused: true, reason: 'tree-population'}
    }

    /**
     * @summary Refuses record search; a tree's visible population depends on expansion, not only on the query.
     * @returns {String}
     */
    getSearchRefusal() {
        return 'tree-population'
    }

    /**
     * @summary Calculates the target flat array index for a newly added node.
     *
     * **Architectural Mechanics:**
     * When a node is dynamically added to an *already expanded* parent in an unfiltered, unsorted `TreeStore`,
     * it must be injected into the exact correct position within the `_items` flat projection array.
     * If we simply appended it to the end of `_items`, the Grid's virtual scroller would render the
     * child at the very bottom of the entire tree, visually breaking the hierarchy.
     *
     * This method recursively back-traces through the node's preceding siblings in `#childrenMap`
     * to find the *last visible descendant* of those siblings. The new node's insertion index is
     * immediately after that last descendant. If there are no preceding siblings, it returns
     * the index immediately following the parent node.
     *
     * **Optimization:** The loop breaks instantly upon finding the first valid preceding sibling
     * that has visible descendants, making this an O(subtree_size) operation for only the immediate
     * prior sibling, rather than an O(N) scan of the entire store.
     *
     * @param {Object|Neo.data.Record} node
     * @returns {Number} The exact index in the flat `_items` array where this node belongs.
     * @protected
     */
    getInsertIndexForNode(node) {
        let me       = this,
            parentId = me.normalizeParentKey(node.parentId),
            siblings = me.#childrenMap.get(parentId);

        if (!siblings) return -1;

        let nodeIndex = siblings.indexOf(node);

        if (nodeIndex > 0) {
            for (let i = nodeIndex - 1; i >= 0; i--) {
                let prevSibling            = siblings[i],
                    prevVisibleDescendants = [];

                me.collectVisibleDescendants(prevSibling, prevVisibleDescendants);

                if (prevVisibleDescendants.length > 0) {
                    let lastNode  = prevVisibleDescendants[prevVisibleDescendants.length - 1],
                        lastIndex = me.indexOf(lastNode);

                    if (lastIndex > -1) {
                        return lastIndex + 1
                    }
                }
            }
        }

        if (parentId !== 'root') {
            let parentNode  = me.map.get(parentId),
                parentIndex = parentNode ? me._items.indexOf(parentNode) : -1;

            if (parentIndex > -1) {
                return parentIndex + 1
            }
        }

        if (parentId === 'root' && nodeIndex === 0) {
            return 0
        }

        return me.count
    }

    /**
     * @summary Projection splices include collapse. Only structural removals in clear and splice retire rows.
     * @param {Object[]} items Rows leaving the visible projection
     * @protected
     */
    onItemsRemoved(items) {}

    /**
     * @summary The tree ingests RAW rows: its structural layer annotates `depth`, `isLeaf`,
     * `childCount` and `collapsed` inside {@link #splice} before a record exists, and
     * {@link #hydrateRecord} materializes records lazily with those annotations in place. The base
     * store's eager pre-splice hydration would freeze a record before the annotation and leave the
     * hierarchy fields at their defaults, so the rows pass through untouched here.
     * @param {Object[]} items The raw rows (or records) passed to `add` / `insert`
     * @returns {Object[]} The same rows
     * @protected
     */
    prepareAddedItems(items) {
        return items
    }

    /**
     * Extends the base Store's hydrateRecord to also update the TreeStore's internal maps.
     * This acts as the Single Source of Truth for "Soft Hydration" in Turbo Mode, ensuring
     * that when a raw data object becomes a Record, the TreeStore doesn't suffer from a split-brain.
     * @param {Object} item The raw data object or Record
     * @param {Number} [index] Optional index in the items array
     * @returns {Neo.data.Record|Object|null} The hydrated Record
     * @protected
     */
    hydrateRecord(item, index) {
        let me = this;

        // Base Store handles instantiation and updating the primary Collection maps
        let record = super.hydrateRecord(item, index);

        // If the item WAS a raw object, and IS NOW a Record, we must heal the Tree maps
        if (record && !RecordFactory.isRecord(item)) {
            let key      = me.getKey(record),
                entry    = me.getSealHydrationEntry(record),
                parentId = me.normalizeParentKey(item.parentId),
                siblings = me.#childrenMap.get(parentId),
                idx;

            if (entry) entry.treeSlot = {hadAll: me.#allRecordsMap.has(key), key, prevAll: me.#allRecordsMap.get(key)};

            // Heal the all-records map
            me.#allRecordsMap.set(key, record);

            if (siblings) {
                // Identity finds the raw object in practice. A re-add replaces it in the Structural Layer while the
                // visible layer keeps its own object, so the key scan heals that node too, as `#addChild()` does.
                idx = siblings.indexOf(item);
                if (idx < 0) idx = siblings.findIndex(sibling => me.getKey(sibling) === key);

                if (idx > -1) {
                    if (entry) Object.assign(entry.treeSlot, {prevSibling: siblings[idx], siblingIndex: idx, siblings});
                    siblings[idx] = record
                }
            }
        }

        return record
    }

    /**
     * @summary Creates every node a path addresses that does not exist yet, and returns its leaf.
     *
     * Plugin and module architectures address hierarchy by path — `'A/B/C'` — without knowing which
     * siblings exist or which contributor already created the intermediate groups. This method is the
     * idempotent entry point for that shape: missing ancestors are synthesized, existing ones are
     * reused, and the whole path is ingested in a single mutation.
     *
     * Two contributors declaring `'Group/A'` and `'Group/B'` converge on **one** `Group` node in
     * either order, because ancestor identity is the path prefix rather than an insertion artifact.
     * Re-materializing a path that already exists is a no-op that still returns the leaf, so callers
     * need no "does this exist yet" branch of their own.
     *
     * **Ordering matters and is handled here.** `splice()` resolves `depth` from the parent record and
     * re-parents a node whose parent it cannot find to `'root'` — silently, and without re-adopting it
     * when the parent arrives later. Emitting ancestors before descendants in one call is what keeps
     * that path from being reachable.
     *
     * The Structural Layer keeps ownership of `depth`, `childCount`, `siblingIndex` and `siblingCount`;
     * this method writes none of them, so an incremental materialization maintains the same ARIA
     * invariants as a bulk load and fires the store's normal `mutate` event rather than rebuilding.
     *
     * @example
     *     store.materializePath('View/Tools/Inspect', {iconCls: 'fa fa-search'});
     *     // creates 'View', 'View/Tools' and the 'View/Tools/Inspect' leaf
     *
     * @param {String} path Separator-delimited, e.g. `'A/B/C'`. A segment may contain the separator
     * when escaped: `'a\\/b/c'` is the two-level path `a/b` → `c`.
     * @param {Object} [data={}] Fields for the leaf record. The key and `parentId` always derive from
     * the path, so supplying them here has no effect.
     * @returns {Object|null} The leaf record, whether it was just created or already present.
     * @see Neo.data.normalizer.Path
     */
    materializePath(path, data={}) {
        let me = this,
            records;

        me.assertNotSealing();

        if (!me.pathNormalizer) {
            me.pathNormalizer = {keyProperty: me.getKeyProperty()}
        }

        records = me.pathNormalizer.materialize(path, data, id => me.#allRecordsMap.has(id));

        records.length > 0 && me.add(records);

        return me.get(path)
    }

    /**
     * @summary Tracks the active record-change payload so {@link #shouldReapplyFilters} can scope projection
     * settlement suppression to the four tree-owned projection fields (`collapsed`, `childCount`, `siblingCount`,
     * `siblingIndex`) while letting listener writes to any other field through.
     * @param {Object} data Record change payload forwarded from {@link Neo.data.RecordFactory#onRecordChange}
     */
    onRecordChange(data) {
        let me = this, previous = me.#activeRecordChange;
        me.#activeRecordChange = data;
        try { super.onRecordChange(data) } finally { me.#activeRecordChange = previous }
    }

    /**
     * @summary Rebuilds the Projection Layer's internal indexing arrays and map to match the flat `_items` array.
     *
     * This method is an architectural requirement when performing bulk projections (like `expandAll`,
     * `collapseAll`, or `clearFilters`). Rather than letting the inherited `Collection` update its
     * internal structures one-by-one via cost-heavy `splice` operations, the `TreeStore` wipes and
     * completely regenerates the `_items` projection.
     *
     * Consequently, it must also manually synchronize the internal `map`
     * to reflect the newly calculated flat projection, guaranteeing O(1) lookup integrity for the VDOM rendering loop.
     *
     * **Turbo Mode Consistency:**
     * In **Turbo Mode** (`autoInitRecords: false`), bulk projections deal with raw data objects.
     * However, UI interactions (like Grid selections) rely on `SelectionModel` resolving DOM
     * `data-record-id` values (which fallback to `internalId`) back to records via `store.get()`.
     * To prevent `store.get()` from failing, this method explicitly invokes `getInternalId` to
     * force generation of internal IDs on raw objects and perfectly synchronizes the `internalIdMap`.
     *
     * @private
     */
    #rebuildKeysAndCount() {
        let me    = this,
            items = me._items,
            len   = items.length,
            {map} = me,
            internalId, item, key;

        map.clear();

        if (me.trackInternalId) {
            me.internalIdMap?.clear()
        }

        for (let i = 0; i < len; i++) {
            item = items[i];
            key  = me.getKey(item);

            map.set(key, item);

            if (me.trackInternalId) {
                internalId = me.getInternalId(item);
                if (internalId) {
                    me.internalIdMap.set(internalId, item)
                }
            }
        }

        me.count = len
    }

    /**
     * @summary Coalesces silent derived field deltas on a hydrated record for one `isBatch: true` publication
     * before `rowsChange`.
     * @param {Object}   record        Hydrated record whose derived fields changed silently
     * @param {Object[]} changedFields Native `{name, oldValue, value}` deltas from `RecordFactory#setRecordFields`
     * @protected
     */
    recordBatchDerivedChanges(record, changedFields) {
        let me      = this,
            byField = me.#batchDerivedChanges.get(record);

        if (!byField) me.#batchDerivedChanges.set(record, byField = new Map());

        for (let change of changedFields) {
            let existing = byField.get(change.name);
            if (existing) Neo.isEqual(existing.oldValue, change.value) ? byField.delete(change.name) : (existing.value = change.value);
            else byField.set(change.name, {...change})
        }

        byField.size === 0 && me.#batchDerivedChanges.delete(record)
    }

    /**
     * @summary Rebuilds the flat visible projection (`_items`), key/count maps, and value bands from the Structural Layer.
     * @protected
     */
    reprojectVisibleItems() {
        let me    = this,
            roots = me.#childrenMap.get('root') || [];

        me._items = [];

        for (let i = 0, len = roots.length; i < len; i++) {
            me.collectVisibleDescendants(roots[i], me._items)
        }

        me.#rebuildKeysAndCount();
        me.calcValueBands()
    }

    /**
     * @summary Restores `#allRecordsMap` and `#childrenMap` slots alongside the base collection slots when a touched
     * raw row hydrated during a failing `{seal}` callback rolls back.
     * @param {Object}          entry            Hydration rollback descriptor captured during `seal`
     * @param {Neo.data.Record} entry.record     Displaced Record created during `seal`
     * @param {Object}          [entry.treeSlot] Pre-hydration `#allRecordsMap` and `#childrenMap` slot snapshot
     * @protected
     */
    restoreHydratedRawRow(entry) {
        let me                 = this,
            {record, treeSlot} = entry;

        super.restoreHydratedRawRow(entry);

        if (treeSlot) {
            let {hadAll, key, prevAll, prevSibling, siblingIndex, siblings} = treeSlot;

            if (me.#allRecordsMap.get(key) === record) hadAll ? me.#allRecordsMap.set(key, prevAll) : me.#allRecordsMap.delete(key);
            if (siblings?.[siblingIndex] === record) siblings[siblingIndex] = prevSibling
        }
    }

    /**
     * @summary Writes derived fields on a hydrated record: immediately outside an `updateRows` batch, or silently
     * while queueing the real deltas for one `isBatch: true` publication before `rowsChange`.
     * @param {Object} record Hydrated record to update
     * @param {Object} fields Derived field values to write
     * @protected
     */
    setDerivedFields(record, fields) {
        let me = this;
        if (!me.isUpdatingRows) { record.set(fields); return }

        let changedFields = [];
        record.notifyChange({changedFields, fields, model: me.model, record}, true);
        changedFields.length > 0 && me.recordBatchDerivedChanges(record, changedFields)
    }

    /**
     * @summary Publishes deferred auto-expansions and updates sibling stats across every parent while guarding
     * against projection-field filter/sort re-entry.
     * @param {Array<{fields: Object[], record: Object}>} [autoExpanded] Deferred auto-expand payloads from `filter()`
     * @protected
     */
    settleSiblingStats(autoExpanded) {
        let me = this, prevSettling = me.#settlingProjection;
        me.#settlingProjection = true;
        try {
            autoExpanded?.forEach(({fields, record}) => RecordFactory.onRecordChange({fields, model: me.model, record}));
            for (let parentId of me.#childrenMap.keys()) me.updateSiblingStats(parentId)
        } finally {
            me.#settlingProjection = prevSettling
        }
    }

    /**
     * @summary Suppresses re-entrant filter reapplication during projection settlement only when every changed
     * field is one of the four tree-owned projection fields (`collapsed`, `childCount`, `siblingCount`,
     * `siblingIndex`). Any change touching another field passes through.
     * @param {Object|null} record   The changed record, or null for an `updateRows` batch
     * @param {Object[]}    [fields] The changed fields, `{name}` each
     * @returns {Boolean}
     * @protected
     */
    shouldReapplyFilters(record, fields) {
        let me           = this,
            activeFields = fields;

        if (!activeFields && record && me.#activeRecordChange?.record === record) {
            activeFields           = me.#activeRecordChange.fields;
            me.#activeRecordChange = null
        }

        return !(me.#settlingProjection && activeFields?.length > 0 && activeFields.every(({name}) => projectionFields.has(name))) &&
            super.shouldReapplyFilters(record, fields)
    }

    /**
     * @summary Suppresses re-entrant sorter reapplication during projection settlement only when every changed
     * field is one of the four tree-owned projection fields (`collapsed`, `childCount`, `siblingCount`,
     * `siblingIndex`). Any change touching another field passes through.
     * @param {Object} data Record change descriptor
     * @returns {Boolean}
     * @protected
     */
    shouldReapplySorters(data) {
        let fields = data?.fields;
        return !(this.#settlingProjection && fields?.length > 0 && fields.every(({name}) => projectionFields.has(name))) &&
            super.shouldReapplySorters(data)
    }

    /**
     * @summary Soft-hydrates sort properties on raw tree nodes and sorts every `#childrenMap` array in place.
     * @returns {Boolean} True when active sorters were applied
     * @protected
     */
    sortStructuralChildren() {
        let me = this;

        if (me.model?.hasComplexFields && me.sorters?.length > 0) {
            let sortProperties = me.sorters.map(s => s.property).filter(Boolean);

            sortProperties.length > 0 && me.resolveProjectionFields(me.#allRecordsMap.values(), sortProperties)
        }

        if (!me.sortProperties || me.sortProperties.length === 0) {
            return false
        }

        for (let children of me.#childrenMap.values()) {
            me.sortArray(children)
        }

        return true
    }

    /**
     * @summary The definitive mutation hook for hierarchical TreeStore data.
     *
     * Unlike a standard `Neo.collection.Base` which manages a single flat array, the `TreeStore`
     * operates on two distinct layers:
     * 1. **The Structural Layer:** Deep, hierarchical maps (`#allRecordsMap`, `#childrenMap`) that represent the true tree.
     * 2. **The Projection Layer:** A flat array of *currently visible* nodes used for high-performance virtual scrolling.
     *
     * This `splice` override intercepts all structural mutations (`add`, `remove`, `splice`) to ensure both layers
     * remain perfectly synchronized.
     *
     * **Architecture & Mechanics:**
     * - **Removals:** When a node is removed, this method recursively identifies and deletes all of its
     *   deep descendants from the Structural Layer, preventing memory leaks and ghost nodes.
     * - **Additions/Moves:** When nodes are added (or moved to a new parent via Drag & Drop), they are
     *   ingested into the Structural Layer. The whole batch is ingested before any visible subtree is
     *   collected, so a node and the descendants that follow it in the same call project together.
     * - **ARIA Synchronization:** After any mutation, the O(N) `updateSiblingStats` is called on affected
     *   parents to recalculate `siblingCount` and `siblingIndex`. This trade-off guarantees O(1) reads
     *   during the `grid.Row` hot-path rendering.
     * - **Projection Delta:** Finally, the method calculates the delta of *visible* nodes and delegates
     *   only those specific visual changes to `super.splice()`. A removal of the whole projection is delegated
     *   in its numeric form, so clearing or reloading stays linear in the visible node count.
     *
     * @param {Number|null} index
     * @param {Number|Object[]} [removeCountOrToRemoveArray]
     * @param {Object|Object[]} [toAddArray]
     * @param {Boolean} [silent=false] The unfiltered projection's event-free write, forwarded to the Collection
     * @returns {Object} An object containing the addedItems & removedItems arrays
     */
    splice(index, removeCountOrToRemoveArray, toAddArray, silent=false) {
        let me              = this,
            affectedParents = new Set(),
            visibleToRemove = [],
            visibleToAdd    = [],
            nodesToRemove   = [],
            i, len, node, key, parentId;

        me.assertNotSealing();

        // --- 1. Process Removals ---
        if (removeCountOrToRemoveArray) {
            let toRemoveArray;

            if (Array.isArray(removeCountOrToRemoveArray)) {
                toRemoveArray = removeCountOrToRemoveArray
            } else if (Neo.isNumber(index) && Neo.isNumber(removeCountOrToRemoveArray)) {
                // Map index-based removal to actual items from the flat visible view
                toRemoveArray = me._items.slice(index, index + removeCountOrToRemoveArray)
            }

            if (toRemoveArray && toRemoveArray.length > 0) {
                // 1a. Gather all target nodes and structurally detach them from their parents
                for (i = 0, len = toRemoveArray.length; i < len; i++) {
                    node = me.isItem(toRemoveArray[i]) ? toRemoveArray[i] : me.get(toRemoveArray[i]);
                    if (node) {
                        parentId = me.normalizeParentKey(node.parentId);
                        affectedParents.add(parentId);

                        let siblings = me.#childrenMap.get(parentId);
                        if (siblings) {
                            let idx = siblings.indexOf(node);
                            if (idx > -1) {
                                siblings.splice(idx, 1)
                            }
                        }

                        // Collect this node and ALL deep children to ensure full cleanup
                        me.collectAllDescendants(node, nodesToRemove)
                    }
                }

                super.onItemsRemoved(nodesToRemove);

                // 1b. Deep map cleanup. We iterate the flattened descendants to ensure no ghost nodes
                // remain in memory, calculating the visible delta simultaneously.
                for (i = 0, len = nodesToRemove.length; i < len; i++) {
                    node = nodesToRemove[i];
                    key  = me.getKey(node);

                    me.#allRecordsMap.delete(key);
                    me.#childrenMap.delete(key);

                    // Track items that must be removed from the base Collection's flat array.
                    // The projection's key map answers visibility in O(1); `indexOf()` scans it per node.
                    if (me.map.has(key)) {
                        visibleToRemove.push(node)
                    }
                }
            }
        }

        // --- 2. Process Additions & Moves ---
        let insertIndex         = index,
            visibleReplacements = [],
            hydratedUpdates     = [],
            expandedParents     = [],
            pendingVisibleNodes = [];

        if (toAddArray) {
            let items         = Array.isArray(toAddArray) ? toAddArray : [toAddArray],
                attachedRoots = [],
                newRoots      = [],
                batch;

            if (items.length > 0) {
                // 2a. Ingest nodes into the Structural Layer maps
                for (i = 0, len = items.length; i < len; i++) {
                    let data = items[i];
                    key      = me.getKey(data);

                    if (key == null) {
                        data[me.keyProperty] = key = me.getNextKey(batch ??= {items})
                    }

                    let existing         = me.#allRecordsMap.get(key),
                        oldParent        = existing ? me.normalizeParentKey(existing.parentId) : null,
                        oldCollapsed     = existing ? existing.collapsed : null,
                        wasVisible       = Boolean(existing && me.map?.has(key)),
                        oldVisible       = wasVisible ? me.map.get(key) : null,
                        isHydratedUpdate = Boolean(existing && data !== existing && RecordFactory.isRecord(existing) && !RecordFactory.isRecord(data));

                    parentId = data.parentId !== undefined ? me.normalizeParentKey(data.parentId) : (oldParent ?? 'root');

                    if (parentId !== 'root' && !me.#allRecordsMap.has(parentId)) {
                        parentId = me.getCanonicalKey(parentId) ?? parentId;

                        if (!RecordFactory.isRecord(data)) {
                            data.parentId = parentId
                        }
                    }

                    if (isHydratedUpdate) {
                        let updateFields = {};
                        for (const [k, v] of Object.entries(data)) {
                            if (v !== undefined) updateFields[k] = v
                        }
                        if (updateFields.depth === undefined && (parentId !== oldParent || existing.depth === undefined)) {
                            let parentNode = parentId === 'root' ? null : me.#allRecordsMap.get(parentId);
                            updateFields.depth = parentId === 'root' ? 0 : (parentNode?.depth !== undefined ? parentNode.depth + 1 : 1)
                        }
                        existing.setSilent(updateFields);
                        data = existing;
                        hydratedUpdates.push(existing);
                        affectedParents.add(parentId)
                    } else {
                        if (data.parentId === undefined && oldParent != null && oldParent !== 'root') {
                            data.parentId = oldParent
                        }

                        // Soft Hydration for hierarchical fields
                        if (data.depth === undefined) {
                            if (parentId === 'root') {
                                data.depth = 0
                            } else {
                                let parentNode = me.#allRecordsMap.get(parentId);
                                data.depth = parentNode && parentNode.depth !== undefined ? parentNode.depth + 1 : 1
                            }
                        }

                        if (data.isLeaf === undefined) {
                            data.isLeaf = existing?.isLeaf ?? (me.#childrenMap.get(key)?.length > 0 ? false : true)
                        }

                        if (data.childCount === undefined) {
                            data.childCount = existing?.childCount ?? (me.#childrenMap.get(key)?.length || 0)
                        }

                        if (data.collapsed === undefined) {
                            data.collapsed = existing?.collapsed ?? true
                        }
                    }

                    let isRelocating = Boolean(existing && (oldParent !== parentId || me.siblingPlacement?.parentId === parentId));

                    if (isRelocating) {
                        let oldSiblings = me.#childrenMap.get(oldParent);
                        if (oldSiblings) {
                            let oldIdx = oldSiblings.indexOf(existing);
                            if (oldIdx < 0) {
                                oldIdx = oldSiblings.findIndex(sibling => me.getKey(sibling) === key)
                            }
                            if (oldIdx > -1) {
                                oldSiblings.splice(oldIdx, 1)
                            }
                        }
                        affectedParents.add(oldParent)
                    }

                    if (existing && existing !== data) super.onItemsRemoved([existing]);

                    me.#allRecordsMap.set(key, data);

                    if (!me.#childrenMap.has(parentId)) {
                        me.#childrenMap.set(parentId, [])
                    }

                    // If a parent is gaining children, it's no longer a leaf
                    if (parentId !== 'root') {
                        let parentNode = me.#allRecordsMap.get(parentId);
                        if (parentNode && parentNode.isLeaf) {
                            parentNode.isLeaf = false
                        }
                    }

                    me.#addChild(parentId, data, isRelocating ? undefined : existing, affectedParents);

                    if (existing && oldParent !== parentId) {
                        me.syncSubtreeDepth({node: data, parentDepth: data.depth, silent})
                    }

                    // Auto-heal disconnected branches by reparenting them to 'root'
                    if (parentId !== 'root' && !me.#allRecordsMap.has(parentId)) {
                        let orphanParent = parentId;
                        parentId         = 'root';

                        if (RecordFactory.isRecord(data)) {
                            data.setSilent({depth: 0, parentId: 'root'})
                        } else {
                            data.parentId = 'root';
                            // The re-parenting carries its own derived invariant. `depth` was resolved
                            // against the declared parent above — and that parent is precisely the one
                            // that turned out to be absent, so the value it produced describes a level
                            // this node no longer sits on. A root-level node is at depth 0.
                            data.depth = 0
                        }

                        let siblings = me.#childrenMap.get(orphanParent);
                        if (siblings) {
                            let idx = siblings.indexOf(data);
                            if (idx > -1) {
                                siblings.splice(idx, 1)
                            }
                        }

                        me.#addChild('root', data, oldParent === 'root' ? existing : undefined, affectedParents)
                    }

                    // Reconcile Projection Layer visibility for replacements, moves, and new nodes
                    let queueVisibleSubtreeRemoval = (root, startIdx) => {
                        let descendants = [];
                        me.collectAllDescendants(root, descendants);
                        for (let j = startIdx, dLen = descendants.length; j < dLen; j++) {
                            let descKey = me.getKey(descendants[j]);
                            if (me.map?.has(descKey)) visibleToRemove.push(me.map.get(descKey))
                        }
                    };

                    if (wasVisible && !isRelocating) {
                        if (oldVisible !== data) visibleReplacements.push({key, newItem: data, oldItem: oldVisible});
                        if (oldCollapsed === false && data.collapsed === true) queueVisibleSubtreeRemoval(data, 1);
                        else if (oldCollapsed !== false && data.collapsed === false) expandedParents.push(data)
                    } else {
                        if (wasVisible) queueVisibleSubtreeRemoval(existing, 0);

                        if (parentId === 'root') {
                            newRoots.push(data)
                        } else {
                            let parentNode = me.#allRecordsMap.get(parentId);
                            // Visible means projected; a store that is still processing its configs has no projection yet
                            if (parentNode && parentNode.collapsed === false && me.map?.has(parentId)) {
                                // Collected after this loop: later items of the batch can still be its descendants
                                attachedRoots.push(data)
                            }
                        }
                    }
                }

                // 2b. Queue subtrees attached under projected parents, then new roots,
                // once the structural maps hold the whole batch
                for (i = 0, len = attachedRoots.length; i < len; i++) {
                    pendingVisibleNodes.push(attachedRoots[i])
                }

                for (i = 0, len = newRoots.length; i < len; i++) {
                    pendingVisibleNodes.push(newRoots[i])
                }
            }
        }

        // --- 3. Re-apply the active sort to levels the projection will not touch ---
        //
        // A mutation with a visible delta reaches `super.splice()` below, and the Collection's own
        // sort re-orders every structural level on the way through. A mutation confined to a
        // collapsed branch never gets there, so its children would keep insertion order while
        // `getChildren()` documents that order follows the store's active sort — the tree renders
        // correctly on expansion and reports the wrong order until then.
        //
        // This must precede `updateSiblingStats`, which assigns `siblingIndex` by array position:
        // sorting afterwards would leave the ARIA indices describing the pre-sort order.
        // `autoSort` is half the predicate, not a detail: every sort trigger in `Collection.Base` is
        // guarded by `autoSort && sorters.length`, so a store that configured sorters and disabled
        // automatic sorting keeps declaration order by design. Sorting on `sorters.length` alone
        // would impose an order the consumer explicitly opted out of — and only on the hidden path,
        // which is a fresh divergence between hidden and visible in the opposite direction from the
        // one this block exists to close.
        let hasProjectionChanges = visibleReplacements.length > 0 || visibleToRemove.length > 0 || expandedParents.length > 0 || pendingVisibleNodes.length > 0 || hydratedUpdates.length > 0;

        if (me.autoSort && me.sorters?.length > 0 && !hasProjectionChanges) {
            for (const pid of affectedParents) {
                let siblings = me.#childrenMap.get(pid);

                siblings?.length > 1 && me.sortArray(siblings)
            }
        }

        // --- 3b. Synchronize ARIA Stats ---
        for (const pid of affectedParents) {
            me.updateSiblingStats(pid)
        }

        // --- 4. Finalize Mutations ---

        if (me[isFiltered]) {
            me.filter();

            // Collection fires mutate if added or removed items > 0 — unless this is the
            // projection's own event-free write
            if (!silent && (toAddArray || removeCountOrToRemoveArray)) {
                me.fire('mutate', {
                    addedItems     : toAddArray || [],
                    preventBubbleUp: me.preventBubbleUp,
                    removedItems   : nodesToRemove
                })
            }
            return {
                addedItems  : toAddArray || [],
                removedItems: nodesToRemove
            }
        }

        // Fast path: full clear/reload or bulk load into an empty projection delegates directly to super.splice.
        let isFullClear = index === 0 && removeCountOrToRemoveArray === me.count;

        if (isFullClear || (!me._items?.length && visibleReplacements.length === 0 && visibleToRemove.length === 0 && expandedParents.length === 0 && hydratedUpdates.length === 0)) {
            for (i = 0, len = pendingVisibleNodes.length; i < len; i++) {
                node = pendingVisibleNodes[i];
                if (me.#allRecordsMap.get(me.getKey(node)) === node) {
                    me.collectVisibleDescendants(node, visibleToAdd)
                }
            }

            if (isFullClear) {
                return super.splice(0, me.count, visibleToAdd, silent)
            }

            if (visibleToAdd.length > 0) {
                return super.splice(insertIndex, visibleToRemove, visibleToAdd, silent)
            }
        }

        // Incremental Projection Layer update: preserves in-place replacement positions,
        // per-node structural insertion order, and zero lazy hydration.
        if (hasProjectionChanges) {
            let addedItems   = [],
                removedItems = [],
                items        = me._items,
                {map}        = me,
                registerItem = item => {
                    me.assignInternalId(item);
                    if (Object.hasOwn(item, initialIndexSymbol)) {
                        item[initialIndexSymbol] = me.initialIndexCounter++
                    }

                    me.registerItem({item, map})
                };

            // 4a. Apply in-place replacements first so preceding siblings resolve accurately in _items
            for (i = 0, len = visibleReplacements.length; i < len; i++) {
                let {key: repKey, newItem} = visibleReplacements[i],
                    currentVisible         = map.get(repKey);

                if (currentVisible && currentVisible !== newItem) {
                    let currentIdx = items.indexOf(currentVisible);

                    if (currentIdx > -1) {
                        if (me.trackInternalId) {
                            let oldInternalId = me.getInternalKey(currentVisible);
                            if (oldInternalId) {
                                me.internalIdMap.delete(oldInternalId)
                            }
                        }

                        items[currentIdx] = newItem;
                        registerItem(newItem);
                        removedItems.push(currentVisible);
                        addedItems.push(newItem)
                    }
                }
            }

            // 4b. Evict removed nodes and collapsed descendants without calling get()
            if (visibleToRemove.length > 0) {
                for (i = 0, len = visibleToRemove.length; i < len; i++) {
                    let remItem = visibleToRemove[i],
                        remKey  = me.isItem(remItem) ? me.getKey(remItem) : remItem;

                    if (map.has(remKey)) {
                        let currentVisible = map.get(remKey),
                            remIdx         = items.indexOf(currentVisible);

                        if (remIdx > -1) {
                            let removed = items.splice(remIdx, 1)[0];
                            removedItems.push(removed);
                            map.delete(remKey);

                            if (me.trackInternalId) {
                                let oldInternalId = me.getInternalKey(removed);
                                if (oldInternalId) {
                                    me.internalIdMap.delete(oldInternalId)
                                }
                            }
                        }
                    }
                }
            }

            // 4c. Insert newly revealed children for parents that transitioned collapsed -> expanded
            for (i = 0, len = expandedParents.length; i < len; i++) {
                let parentNode = expandedParents[i],
                    parentKey  = me.getKey(parentNode),
                    parentIdx  = items.indexOf(map.get(parentKey)),
                    children   = me.#childrenMap.get(parentKey) || [],
                    toInsert   = [];

                if (parentIdx > -1 && children.length > 0) {
                    for (let j = 0, cLen = children.length; j < cLen; j++) {
                        let desc = [];
                        me.collectVisibleDescendants(children[j], desc);

                        for (let k = 0; k < desc.length; k++) {
                            let descKey = me.getKey(desc[k]);
                            if (!map.has(descKey)) {
                                registerItem(desc[k]);
                                toInsert.push(desc[k]);
                                addedItems.push(desc[k])
                            }
                        }
                    }

                    if (toInsert.length > 0) {
                        items.splice(parentIdx + 1, 0, ...toInsert)
                    }
                }
            }

            // 4d. Insert newly visible roots / children at their own structural sibling position
            let explicitIndex = Neo.isNumber(insertIndex) ? insertIndex : null;

            for (i = 0, len = pendingVisibleNodes.length; i < len; i++) {
                node = pendingVisibleNodes[i];
                let nodeKey = me.getKey(node);

                if (me.#allRecordsMap.get(nodeKey) !== node || map.has(nodeKey)) {
                    continue
                }

                let subtree  = [],
                    toInsert = [];

                me.collectVisibleDescendants(node, subtree);

                for (let j = 0, sLen = subtree.length; j < sLen; j++) {
                    let subKey = me.getKey(subtree[j]);
                    if (!map.has(subKey)) {
                        registerItem(subtree[j]);
                        toInsert.push(subtree[j]);
                        addedItems.push(subtree[j])
                    }
                }

                if (toInsert.length > 0) {
                    let targetIndex = explicitIndex !== null ? explicitIndex : me.getInsertIndexForNode(node);

                    if (targetIndex < 0 || targetIndex > items.length) {
                        targetIndex = items.length
                    }

                    if (toInsert.length > 5000) {
                        let   beginning = items.slice(0, targetIndex),
                              end       = items.slice(targetIndex);

                        items = me._items = beginning.concat(toInsert, end)
                    } else {
                        items.splice(targetIndex, 0, ...toInsert)
                    }

                    if (explicitIndex !== null) {
                        explicitIndex += toInsert.length
                    }
                }
            }

            if ((addedItems.length > 0 || hydratedUpdates.length > 0) && me.autoSort && me._sorters?.length > 0) {
                me.doSort(undefined, true)
            }

            if (addedItems.length > 0 || removedItems.length > 0 || hydratedUpdates.length > 0) {
                me[countMutations]++
            }

            me.allItems?.mirrorMutation({addedItems, removedItems});

            if (me[updatingIndex] === 0) {
                me.count = me._items.length;

                me.calcValueBands(index || 0);

                !silent && me.fire('mutate', {
                    addedItems     : addedItems.length > 0 ? addedItems : hydratedUpdates,
                    preventBubbleUp: me.preventBubbleUp,
                    removedItems
                })
            } else if (!me[silentUpdateMode]) {
                me.cacheUpdate({
                    addedItems,
                    removedItems
                })
            }

            if (me[updatingIndex] === 0) {
                delete me.preventBubbleUp
            }

            return {addedItems, removedItems}
        }

        // Fallback Mutation Event: If we added/removed hidden nodes, the visible array didn't change,
        // so we skipped projection updates. We must manually fire 'mutate' to keep systems like Store.count in sync.
        // The projection's own write (`silent`) fires nothing on this exit either.
        if (!silent && (toAddArray || removeCountOrToRemoveArray)) {
            me.fire('mutate', {
                addedItems     : toAddArray,
                preventBubbleUp: me.preventBubbleUp,
                removedItems   : nodesToRemove
            })
        }

        return {
            addedItems  : visibleToAdd,
            removedItems: visibleToRemove
        }
    }

    /**
     * Toggles the expansion state of a node.
     * @param {String|Number} nodeId
     */
    toggle(nodeId) {
        let me = this;

        me.assertNotSealing();

        let node = me.get(nodeId);

        if (node) {
            me[node.collapsed ? 'expand' : 'collapse'](nodeId)
        }
    }

    /**
     * @summary Extends Store's key transaction to synchronize the tree's structural maps and filter mask before edit notifications.
     *
     * In a standard Collection, updating a key just changes the primary lookup maps.
     * However, in a TreeStore, a node's key is critical for the O(1) `#allRecordsMap` lookup,
     * structural integrity in `#childrenMap` (where a node's key acts as the `parentId` for its children),
     * and the `_keptNodes` filter visibility mask.
     *
     * This override safely transitions all layers without creating ghost nodes or orphaned branches.
     *
     * @param {Object|Neo.data.Record} item
     * @param {Number|String} newKey
     * @returns {Boolean} true if the key changed, false otherwise.
     * @protected
     */
    updateKeyMaps(item, newKey) {
        let me     = this,
            oldKey = me.getKey(item);

        me.assertNotSealing();

        if (oldKey === newKey) return false;

        // 1. Update the base Collection layer (Projection maps & allItems)
        super.updateKeyMaps(item, newKey);

        // 2. Heal #allRecordsMap
        if (me.#allRecordsMap.has(oldKey)) {
            let storedItem = me.#allRecordsMap.get(oldKey);
            me.#allRecordsMap.delete(oldKey);
            me.#allRecordsMap.set(newKey, storedItem);
        }

        // 3. Heal #childrenMap (Structural Hierarchy)
        if (me.#childrenMap.has(oldKey)) {
            let children = me.#childrenMap.get(oldKey);
            me.#childrenMap.delete(oldKey);
            me.#childrenMap.set(newKey, children);

            // Re-parent all children so their internal parentId properties match the new parent key.
            for (let i = 0, len = children.length; i < len; i++) {
                let child = children[i];
                if (child.isRecord) {
                    child.setSilent({parentId: newKey});
                } else {
                    child.parentId = newKey;
                }
            }
        }

        // 4. Heal _keptNodes (Filter Mask)
        me._keptNodes?.delete(oldKey) && me._keptNodes.add(newKey);

        return true;
    }

    /**
     * @summary Recalculates the `siblingCount`, `siblingIndex`, and `childCount` for all children of a given parent
     * within the Structural Layer.
     *
     * This explicitly trades O(N) mutation cost during data ingestion to guarantee O(1) property reads
     * during high-frequency VDOM rendering cycles.
     *
     * Outside an `updateRows` batch, hydrated records publish their writes so each changed record fires one
     * `recordChange`. During `isUpdatingRows`, hydrated records update silently and queue their changed fields to
     * publish once per record with `isBatch: true` before reactive effects flush and `rowsChange` fires, while
     * incrementing record versions for view repaint detection. Raw rows always stay raw.
     * @param {String|Number} parentId The ID of the parent node (or 'root').
     * @protected
     */
    updateSiblingStats(parentId) {
        let me       = this,
            siblings = me.#childrenMap.get(parentId),
            count    = 0;

        me.assertNotSealing();

        // 1. Calculate visible sibling count without allocating an array
        if (siblings) {
            if (me._keptNodes) {
                for (let i = 0; i < siblings.length; i++) {
                    if (me._keptNodes.has(me.getKey(siblings[i]))) count++
                }
            } else {
                count = siblings.length
            }
        }

        // 2. Update Parent's childCount
        if (parentId !== 'root') {
            let parentNode = me.#allRecordsMap.get(parentId);
            if (parentNode && parentNode.childCount !== count) {
                parentNode.isRecord && me.model?.fieldsMap?.has('childCount')
                    ? me.setDerivedFields(parentNode, {childCount: count})
                    : (parentNode.childCount = count)
            }
        }

        // 3. Update Siblings' ARIA stats
        if (siblings) {
            let index = 1;
            for (let i = 0; i < siblings.length; i++) {
                let sibling = siblings[i];
                if (me._keptNodes && !me._keptNodes.has(me.getKey(sibling))) continue;

                if (sibling.siblingCount !== count || sibling.siblingIndex !== index) {
                    if (sibling.isRecord) {
                        // One set() / silent batch write, since two assignments would publish two changes
                        me.setDerivedFields(sibling, {siblingCount: count, siblingIndex: index})
                    } else {
                        sibling.siblingCount = count;
                        sibling.siblingIndex = index // 1-based for ARIA
                    }
                }
                index++
            }
        }
    }
}

/**
 * Fires after filtering or a non-silent filter clear rebuilds the visible tree projection, outside a bulk update.
 * @event filter
 * @param {Object}           data
 * @param {Boolean}          data.isFiltered True while at least one filter is active
 * @param {Neo.data.TreeStore} data.scope     This store
 */

/**
 * Fires after a non-silent `collapseAll()` or `expandAll()` rebuilds the visible tree projection, outside a bulk update.
 * @event load
 * @param {Object}    data
 * @param {Boolean}   data.forceViewData Always true, requesting a full view refresh
 * @param {Object[]}  data.items         The visible items
 */

/**
 * Fires after a non-silent hierarchical sort rebuilds the visible tree projection, outside a bulk update.
 * @event sort
 * @param {Object}           data
 * @param {Object[]}         data.items         The visible items in their new order
 * @param {Object[]}         data.previousItems The visible items in their old order
 * @param {Neo.data.TreeStore} data.scope        This store
 */

/**
 * Fires after a non-silent splice with an addition or removal request, including changes confined to hidden nodes.
 * @event mutate
 * @param {Object}                 data
 * @param {Object|Object[]|null|undefined} data.addedItems Added input or visible items; null or undefined on a hidden removal-only path
 * @param {Boolean|undefined}      data.preventBubbleUp Internal bubbling control
 * @param {Object[]}               data.removedItems    The removed nodes, including their descendants
 */

/**
 * Fires when the children of a node could not be loaded. The node has `hasError: true` then.
 * @event loadError
 * @param {Object}          data
 * @param {Error}           data.error
 * @param {Neo.data.Record} data.record The node
 */

export default Neo.setupClass(TreeStore);
