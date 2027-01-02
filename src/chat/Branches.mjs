import Base           from '../core/Base.mjs';
import Store          from '../data/Store.mjs';
import {generateUUID} from '../util/UUID.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

const rootKey = Symbol('root');

/**
 * @summary Tracks branching message trees over a shared {@link Neo.chat.store.Messages} store and exposes a borrowed active-path {@link Neo.data.Store}.
 *
 * `Neo.chat.Branches` is pure data state with no view dependency. Multiple `Branches` instances (for example,
 * separate chat containers or windows) can bind to the same {@link Neo.chat.Session#store} and inspect different
 * branches independently without copying or reordering source records.
 *
 * ### Listener Ordering & Zero-Copy Borrowing
 *
 * {@link #pathStore} borrows records from {@link #store} through `sourceId` while owning a private clone of the
 * source store's `Model` so `source.model.storeId` remains bound to the source store and never hijacks record edit
 * routing. `Branches` subscribes its own `mutate` pre-listener to {@link #store} **before** setting
 * `pathStore.sourceId`, then attaches a post-listener immediately after. That ordering guarantees:
 *
 * 1. Tree indices and active-path membership (`#pathIds`) settle **before** `pathStore.onMutate` runs, so new
 *    messages on the active path pass the path filter on arrival while off-path mutations mirror into
 *    `pathStore.allItems` silently without firing `mutate` or `load` on views reading another branch.
 * 2. Before any sibling fork exists, `pathStore` keeps zero filters (`allItems === null`) so linear conversations
 *    incur zero filter overhead on appends, lookups, and removals.
 * 3. Source `recordChange` edits are checked against active-path membership first and forwarded to `pathStore` only
 *    for records currently on the active path, keeping off-path streaming silent on unrelated views.
 *
 * Subclasses may override {@link #getLeaf} to customize which leaf opens when {@link #select} switches to an
 * ancestor message.
 *
 * @class Neo.chat.Branches
 * @extends Neo.core.Base
 * @mixes Neo.core.Observable
 */
class Branches extends Base {
    /**
     * True automatically applies the core.Observable mixin.
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Neo.chat.Branches'
         * @protected
         */
        className: 'Neo.chat.Branches',
        /**
         * @member {String} ntype='chat-branches'
         * @protected
         */
        ntype: 'chat-branches',
        /**
         * Backing message store (typically {@link Neo.chat.Session#store}). Reactive so swapping sessions rebinds
         * tree indices and {@link #pathStore} cleanly without destroying or mutating the previous store.
         * @member {Neo.data.Store|null} store_={[isDescriptor]: true, clone: 'none', cloneOnGet: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        store_: {
            [isDescriptor]: true,
            clone         : 'none',
            cloneOnGet    : 'none',
            isEqual       : (a, b) => a === b,
            value         : null
        }
    }

    /**
     * Key of the active leaf message currently terminating {@link #path}, or `null` when empty.
     * @member {String|Number|null} #activeLeafId=null
     * @private
     */
    #activeLeafId = null
    /**
     * Ordered child message keys indexed by tree parent key (`rootKey` or parent message key).
     * @member {Map<String|Number|Symbol, Array<String|Number>>} #childrenByParent=new Map()
     * @private
     */
    #childrenByParent = new Map()
    /**
     * Parent keys that currently have more than one child (true sibling forks).
     * @member {Set<String|Number|Symbol>} #forkParents=new Set()
     * @private
     */
    #forkParents = new Set()
    /**
     * True once full parent/child tree indices have been materialized; stays false on strictly linear conversations
     * so unbranched appends avoid per-record Map/Set allocations until a fork, orphan, removal, or edit occurs.
     * @member {Boolean} #indexBuilt=false
     * @private
     */
    #indexBuilt = false
    /**
     * True once {@link #pathStore} has installed its active-path filter after a fork.
     * @member {Boolean} #isBranched=false
     * @private
     */
    #isBranched = false
    /**
     * True while on the lazy linear fast path with mixed-role unlinked root messages (`parentId === null`).
     * @member {Boolean} #linearFlat=false
     * @private
     */
    #linearFlat = false
    /**
     * True while on the lazy linear fast path after at least one non-null `parentId` has been observed.
     * @member {Boolean} #linearLinked=false
     * @private
     */
    #linearLinked = false
    /**
     * Role of the first root message observed on the lazy linear fast path.
     * @member {String|null} #linearRootRole=null
     * @private
     */
    #linearRootRole = null
    /**
     * Key of the most recently appended linear record while `#indexBuilt` is false.
     * @member {String|Number|null} #linearTailId=null
     * @private
     */
    #linearTailId = null
    /**
     * Remembers the last active child key chosen below each parent key so returning to a version reopens its last leaf.
     * @member {Map<String|Number|Symbol, String|Number>} #lastChildByParent=new Map()
     * @private
     */
    #lastChildByParent = new Map()
    /**
     * True when {@link #onSourceMutateAfter} must activate or reapply the active-path filter on {@link #pathStore}.
     * @member {Boolean} #needsPathRefilter=false
     * @private
     */
    #needsPathRefilter = false
    /**
     * Count of indexed records carrying a non-null raw `parentId`.
     * @member {Number} #nonNullParentCount=0
     * @private
     */
    #nonNullParentCount = 0
    /**
     * Orphan message keys indexed by the missing raw `parentId` they reference so late-arriving parents re-attach cleanly.
     * @member {Map<String|Number, Set<String|Number>>} #orphansByMissingParent=new Map()
     * @private
     */
    #orphansByMissingParent = new Map()
    /**
     * Resolved tree parent key (`rootKey` or existing parent message key) for each indexed message key.
     * @member {Map<String|Number, String|Number|Symbol>} #parentById=new Map()
     * @private
     */
    #parentById = new Map()
    /**
     * Message keys belonging to the currently active root-to-leaf path when branched.
     * @member {Set<String|Number>} #pathIds=new Set()
     * @private
     */
    #pathIds = new Set()
    /**
     * Owned borrowed {@link Neo.data.Store} exposing only the active path from root to leaf.
     * @member {Neo.data.Store|null} #pathStore=null
     * @private
     */
    #pathStore = null
    /**
     * Parent keys queued during {@link #onSourceMutate} for `siblingsChange` notification in {@link #onSourceMutateAfter}.
     * @member {Set<String|Number|Symbol>|null} #pendingAffectedParents=null
     * @private
     */
    #pendingAffectedParents = null
    /**
     * Parent key whose next newly attached child should become active (used by caller-initiated retries).
     * @member {String|Number|Symbol|null} #pendingFollowParentId=null
     * @private
     */
    #pendingFollowParentId = null
    /**
     * Raw `record.parentId` value last observed for each indexed message key.
     * @member {Map<String|Number, String|Number|null>} #rawParentById=new Map()
     * @private
     */
    #rawParentById = new Map()
    /**
     * Missing-parent reports already emitted (`messageId -> parentId`) to avoid duplicate warnings.
     * @member {Map<String|Number, String|Number>} #reportedMissingParents=new Map()
     * @private
     */
    #reportedMissingParents = new Map()
    /**
     * Counts of roles among root-level records (`parentId === null`) to distinguish flat unlinked history from root edits.
     * @member {Map<String, Number>} #rootRoleCounts=new Map()
     * @private
     */
    #rootRoleCounts = new Map()
    /**
     * True while {@link #onSourceMutate} silenced {@link #pathStore} until {@link #onSourceMutateAfter} closes the bracket.
     * @member {Boolean} #silencedPathMutate=false
     * @private
     */
    #silencedPathMutate = false
    /**
     * Post-`sourceId` source listener descriptor for symmetric cleanup.
     * @member {Object|null} #sourcePostListeners=null
     * @private
     */
    #sourcePostListeners = null
    /**
     * Pre-`sourceId` source listener descriptor for symmetric cleanup.
     * @member {Object|null} #sourcePreListeners=null
     * @private
     */
    #sourcePreListeners = null

    /**
     * Key of the active leaf message at the end of {@link #path}, or `null` when empty.
     * @returns {String|Number|null}
     */
    get activeLeafId() {
        let me = this;

        if (!me.store || me.store.count === 0) return null;
        if (!me.#indexBuilt) {
            let last = me.store.getAt(me.store.count - 1);
            return last ? me.getRecordKey(last) : null
        }

        return me.#activeLeafId
    }

    /**
     * True once a genuine sibling fork has activated the active-path filter on {@link #pathStore}.
     * @returns {Boolean}
     */
    get isBranched() {
        return this.#isBranched
    }

    /**
     * Missing-parent references currently hanging on the root, as `{messageId, parentId}` entries.
     * @returns {Array<{messageId: String|Number, parentId: String|Number}>}
     */
    get missingParents() {
        return [...this.#reportedMissingParents].map(([messageId, parentId]) => ({messageId, parentId}))
    }

    /**
     * Ordered array of message records from root to the current active leaf.
     * Returns all source messages in store order when unbranched, or an empty array when no store is bound.
     * @returns {Neo.chat.model.Message[]}
     */
    get path() {
        let me      = this,
            {store} = me;

        if (!store || store.count === 0) return [];
        if (!me.#indexBuilt || me.isFlatUnlinked()) return store._items.slice();

        return me.buildPathRecords(me.#activeLeafId)
    }

    /**
     * Read-only borrowed {@link Neo.data.Store} showing only the active path from root to leaf in chronological order.
     * Empty when {@link #store} is `null`.
     * @returns {Neo.data.Store}
     */
    get pathStore() {
        return this.ensurePathStore()
    }

    /**
     * @summary Activates the path filter on {@link #pathStore} once a real sibling fork exists.
     * @protected
     */
    activateBranchFilter() {
        let me        = this,
            pathStore = me.ensurePathStore();

        me.#isBranched = true;
        me.rebuildActivePathIds();

        if (!pathStore.filters.length) {
            pathStore.filters = [{
                filterBy: me.isOffPathItem,
                scope   : me,
                value   : true
            }]
        } else {
            me.syncPathStore()
        }

        me.ensurePathStoreOrder()
    }

    /**
     * @summary Advances the allocation-free linear fast path over `items`; returns `false` on any fork, orphan, or out-of-order parent.
     * @param {Object[]}      items Candidate records to scan in order
     * @param {Neo.data.Store} store Source store supplying keys
     * @returns {Boolean} True when the conversation remains strictly linear
     * @protected
     */
    advanceLinearItems(items, store) {
        let me       = this,
            keyProp  = store.keyProperty,
            tailId   = me.#linearTailId,
            rootRole = me.#linearRootRole,
            flat     = me.#linearFlat,
            linked   = me.#linearLinked;

        for (let i = 0, len = items.length; i < len; i++) {
            let item = items[i];
            if (!item) continue;

            let key         = item[keyProp] ?? store.getKey(item),
                rawParentId = item.parentId ?? null;

            if (rawParentId !== null) {
                if (flat || tailId === null || rawParentId !== tailId) return false;
                tailId = key;
                linked = true
            } else {
                let role = item.role || 'assistant';

                if (tailId === null) {
                    tailId   = key;
                    rootRole = role
                } else if (!linked && (flat || role !== rootRole)) {
                    flat   = true;
                    tailId = key
                } else {
                    return false
                }
            }
        }

        me.#linearTailId   = tailId;
        me.#linearRootRole = rootRole;
        me.#linearFlat     = flat;
        me.#linearLinked   = linked;
        me.#activeLeafId   = tailId;
        return true
    }

    /**
     * @summary Rebinds tree indices, source listeners, and {@link #pathStore} whenever {@link #store} changes.
     * @param {Neo.data.Store|null} value    Incoming source store
     * @param {Neo.data.Store|null} oldValue Previous source store
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me        = this,
            pathStore = me.ensurePathStore();

        me.unbindSource(oldValue);
        me.resetState();

        // Detach pathStore cleanly from any previous source before rebinding.
        pathStore.sourceId = null;

        if (pathStore.filters.length > 0) {
            pathStore.filters = []
        }

        if (pathStore.allItems) {
            pathStore.allItems.destroy();
            pathStore.allItems = null
        }

        pathStore.clearSilent(false);

        if (!value || value.isDestroyed) {
            pathStore.isLoaded = false;

            if (oldValue !== undefined) {
                pathStore.fire('load', {items: [], sourceChanged: true})
            }

            return
        }

        if (!me.advanceLinearItems(value._items || [], value)) {
            me.#indexBuilt = true;
            me.rebuildIndexFromStore(value)
        }

        // Register Branches pre-listeners BEFORE pathStore sets sourceId so tree indices and #pathIds
        // settle before pathStore.onMutate mirrors or filters each source mutation.
        me.#sourcePreListeners = {
            mutate      : me.onSourceMutate,
            recordChange: me.onSourceRecordChange,
            scope       : me,
            updateKey   : me.onSourceUpdateKey
        };
        value.on(me.#sourcePreListeners);

        if (value.model) {
            pathStore.model = {
                fields             : Neo.clone(value.model.fields, true),
                keyProperty        : value.model.keyProperty,
                module             : value.model.constructor,
                trackModifiedFields: value.model.trackModifiedFields
            }
        }

        pathStore.keyProperty = value.keyProperty;
        pathStore.sourceId    = value.id;

        // Post-listener closes silent brackets and applies deferred refilters right after pathStore.onMutate.
        me.#sourcePostListeners = {
            mutate: me.onSourceMutateAfter,
            scope : me
        };
        value.on(me.#sourcePostListeners);

        if (me.hasActiveForks()) {
            me.activateBranchFilter()
        } else if (me.#indexBuilt && !me.isFlatUnlinked()) {
            me.ensurePathStoreOrder()
        }

        if (oldValue !== undefined) {
            pathStore.fire('load', {items: pathStore.items, sourceChanged: true})
        }
    }

    /**
     * @summary Appends already-mirrored records directly to the visible {@link #pathStore} in O(1) without bubbling to source or `allItems`.
     * @param {Object[]} records Records to append in chronological order
     * @protected
     */
    appendToPathStore(records) {
        let pathStore = this.#pathStore;

        if (!pathStore || pathStore.isDestroyed || !records.length) {
            return
        }

        pathStore.preventBubbleUp    = true;
        pathStore.skipAllItemsMirror = true;

        try {
            pathStore.splice(null, null, records)
        } finally {
            delete pathStore.preventBubbleUp;
            delete pathStore.skipAllItemsMirror
        }
    }

    /**
     * @summary Builds the chronological root-to-leaf array of record references ending at `leafId`.
     * @param {String|Number|null} leafId Target leaf message key
     * @returns {Neo.chat.model.Message[]}
     * @protected
     */
    buildPathRecords(leafId) {
        let me      = this,
            {store} = me,
            chain   = [],
            seen    = new Set(),
            key     = leafId,
            parentKey, record;

        if (!store || key == null) {
            return chain
        }

        while (key != null && key !== rootKey && !seen.has(key)) {
            record = store.get(key);

            if (!record) {
                break
            }

            seen.add(key);
            chain.push(record);
            parentKey = me.#parentById.get(key);
            key       = parentKey === rootKey ? null : parentKey
        }

        chain.reverse();
        return chain
    }

    /**
     * @summary Resets per-mutation post-listener flags for O(1) pass-through updates.
     * @protected
     */
    clearPendingMutateFlags() {
        let me = this;

        me.#silencedPathMutate     = false;
        me.#needsPathRefilter      = false;
        me.#pendingAffectedParents = null
    }

    /**
     * @summary Unsubscribes all source listeners and destroys the owned {@link #pathStore} without touching {@link #store}.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me = this;

        me.unbindSource(me.store);
        me.resetState();

        if (me.#pathStore && !me.#pathStore.isDestroyed) {
            me.#pathStore.sourceId = null;
            me.#pathStore.destroy()
        }

        me.#pathStore = null;
        super.destroy(...args)
    }

    /**
     * @summary Adds a new sibling user message sharing the same `parentId` as `messageId`, selects it, and returns the record.
     *
     * Callers trigger generation on the returned record via {@link Neo.chat.Session#retry}.
     * @param {String|Number} messageId Identifier of the message being edited
     * @param {String}        text      Replacement user prompt text
     * @returns {Neo.chat.model.Message|null} Newly created sibling record, or `null` when `messageId` is not found
     */
    edit(messageId, text) {
        let me      = this,
            {store} = me,
            target  = store && messageId != null ? store.get(messageId) : null;

        if (!target) {
            return null
        }

        let prevLeafId = me.activeLeafId,
            parentId   = target.parentId ?? null,
            id         = generateUUID(),
            bodyText   = text == null ? '' : String(text);

        me.followNextChild(parentId);

        let [record] = store.add({
            createdAt: new Date().toISOString(),
            id,
            metadata : {},
            parentId,
            parts    : [{id: `${id}-text`, text: bodyText, type: 'text'}],
            role     : 'user',
            status   : 'complete'
        });

        if (record) {
            let key = me.getRecordKey(record);

            if (me.activeLeafId !== key) {
                me.select(key)
            } else if (key !== prevLeafId) {
                me.fire('pathChange', {
                    branches : me,
                    leafId   : key,
                    oldLeafId: prevLeafId
                })
            }
        }

        return record || null
    }

    /**
     * @summary Materializes the full parent/child tree indices lazily on the first fork, edit, selection, or structural mutation.
     * @protected
     */
    ensureIndex() {
        let me = this;

        if (me.#indexBuilt) return;

        me.#indexBuilt = true;
        me.store && !me.store.isDestroyed && me.rebuildIndexFromStore(me.store)
    }

    /**
     * @summary Lazily creates and returns the owned borrowed {@link Neo.data.Store}.
     * @returns {Neo.data.Store}
     * @protected
     */
    ensurePathStore() {
        let me = this;

        if (!me.#pathStore) {
            me.#pathStore = Neo.create(Store, {
                keyProperty: me.store?.keyProperty || 'id'
            })
        }

        return me.#pathStore
    }

    /**
     * @summary Ensures {@link #pathStore}'s visible `_items` match root-to-leaf chronological order without mutating {@link #store}.
     * @returns {Boolean} True when {@link #pathStore} items were reordered
     * @protected
     */
    ensurePathStoreOrder() {
        let me        = this,
            pathStore = me.#pathStore;

        if (!pathStore || (!me.#isBranched && (!me.#indexBuilt || me.isFlatUnlinked()))) return false;

        let expected = me.buildPathRecords(me.#activeLeafId),
            actual   = pathStore._items;

        if (expected.length === actual.length && expected.every((item, i) => actual[i] === item)) return false;

        pathStore._items = expected;
        pathStore.map.clear();
        pathStore.internalIdMap?.clear();
        for (const item of expected) pathStore.registerItem({item});
        pathStore.count = expected.length;
        return true
    }

    /**
     * @summary Requests that the next newly attached child of `parentId` automatically become this instance's active branch.
     *
     * Used when a user triggers a retry on a message so the initiating window follows the newly generated sibling answer
     * while other windows reading unrelated branches stay undisturbed.
     * @param {String|Number|null} parentId Parent message key (or `null` for root) whose next child should be followed
     */
    followNextChild(parentId) {
        this.ensureIndex();
        this.#pendingFollowParentId = parentId == null ? rootKey : parentId
    }

    /**
     * @summary Resolves which leaf message to open below `messageId` when switching branches.
     *
     * Walks downward from `messageId`, preferring the last child previously open below each parent and falling back
     * to the latest child when a subtree has not been visited yet. Override in subclasses to customize leaf selection.
     * @param {String|Number} messageId Ancestor or leaf message key
     * @returns {String|Number} Resolved leaf message key
     * @protected
     */
    getLeaf(messageId) {
        let me      = this,
            current = messageId,
            seen    = new Set(),
            children, nextId;

        me.ensureIndex();

        while (current != null && !seen.has(current)) {
            seen.add(current);
            children = me.#childrenByParent.get(current);

            if (!children || children.length === 0) {
                break
            }

            nextId  = me.#lastChildByParent.get(current);
            current = nextId != null && children.includes(nextId) ? nextId : children[children.length - 1]
        }

        return current
    }

    /**
     * @summary Resolves the canonical collection key for a message record or raw data object.
     * @param {Object} item Message record or raw object
     * @returns {String|Number}
     * @protected
     */
    getRecordKey(item) {
        let {store} = this;

        return store ? store.getKey(item) : item?.id
    }

    /**
     * @summary Returns the sibling keys of `parentKey` sorted by creation order (valid timestamps, breaking ties by store order).
     * @param {String|Number|Symbol} parentKey Parent bucket key
     * @returns {Array<String|Number>}
     * @protected
     */
    getSortedChildKeys(parentKey) {
        let me       = this,
            {store}  = me,
            children = me.#childrenByParent.get(parentKey);

        if (!children || children.length <= 1 || !store) {
            return children ? children.slice() : []
        }

        let entries = children.map((key, idx) => {
                let record = store.get(key),
                    raw    = record?.createdAt,
                    time   = raw != null && raw !== '' ? Date.parse(raw) : Number.NaN;

                return {
                    hasTime: !Number.isNaN(time),
                    idx,
                    key,
                    time
                }
            }),
            allTimed = entries.every(entry => entry.hasTime);

        if (allTimed) {
            entries.sort((a, b) => (a.time - b.time) || (a.idx - b.idx))
        }

        return entries.map(entry => entry.key)
    }

    /**
     * @summary Returns true when the indexed store has at least one genuine sibling fork (excluding flat unlinked history).
     * @returns {Boolean}
     * @protected
     */
    hasActiveForks() {
        return this.#forkParents.size > 0 && !this.isFlatUnlinked()
    }

    /**
     * @summary Returns true when `items` disagrees with chronological root-to-leaf order for {@link #activeLeafId}.
     * @param {Object[]} [items=this.#pathStore?._items] Record array to compare against the active tree path
     * @returns {Boolean}
     * @protected
     */
    hasPathOrderMismatch(items=this.#pathStore?._items) {
        let me       = this,
            expected = me.buildPathRecords(me.#activeLeafId);

        return !items || expected.length !== items.length || expected.some((item, i) => items[i] !== item)
    }

    /**
     * @summary Registers one message record into the internal parent/child and orphan indices in O(1).
     * @param {Object}           record                  Message record from {@link #store}
     * @param {Set<String|Number>} [affectedParents=null] Optional set collecting parent keys whose child list changed
     * @returns {String|Number|Symbol} Resolved tree parent key (`rootKey` or existing parent message key)
     * @protected
     */
    indexRecord(record, affectedParents=null) {
        let me          = this,
            {store}     = me,
            key         = me.getRecordKey(record),
            rawParentId = record.parentId ?? null,
            parentKey   = rootKey;

        if (rawParentId != null) {
            me.#nonNullParentCount++;

            if (rawParentId !== key && store?.has(rawParentId)) {
                parentKey = rawParentId
            } else {
                me.registerOrphan({key, parentId: rawParentId, record})
            }
        } else {
            me.updateRootRoleCount(record.role || 'assistant', 1)
        }

        me.#rawParentById.set(key, rawParentId);
        me.#parentById.set(key, parentKey);
        me.linkChild(parentKey, key);
        affectedParents?.add(parentKey);

        // If earlier records waited for this key as their missing parent, re-attach them now.
        let waitingOrphans = me.#orphansByMissingParent.get(key);

        if (waitingOrphans && waitingOrphans.size > 0) {
            let orphanKeys = [...waitingOrphans];

            me.#orphansByMissingParent.delete(key);

            for (const orphanKey of orphanKeys) {
                if (orphanKey === key || !me.#parentById.has(orphanKey)) {
                    continue
                }

                me.unlinkChild(rootKey, orphanKey);
                me.#parentById.set(orphanKey, key);
                me.linkChild(key, orphanKey);
                me.#reportedMissingParents.delete(orphanKey);
                affectedParents?.add(rootKey);
                affectedParents?.add(key)
            }
        }

        return parentKey
    }

    /**
     * @summary Returns true when the store contains only unlinked root messages of mixed roles (legacy flat transcript).
     * @returns {Boolean}
     * @protected
     */
    isFlatUnlinked() {
        return this.#nonNullParentCount === 0 && this.#rootRoleCounts.size > 1
    }

    /**
     * @summary Filter predicate for {@link #pathStore}; returns true to exclude records outside the active path.
     * @param {Object} data      Filter callback payload
     * @param {Object} data.item Candidate message record
     * @returns {Boolean} True when the record should be filtered out
     * @protected
     */
    isOffPathItem({item}) {
        return !this.#pathIds.has(this.getRecordKey(item))
    }

    /**
     * @summary Returns true when `messageId` lies on this instance's currently shown path.
     * @param {String|Number|null} messageId Message identifier to test
     * @returns {Boolean}
     */
    isOnPath(messageId) {
        let me = this;

        if (messageId == null || !me.store) return false;
        return me.#isBranched ? me.#pathIds.has(messageId) : me.store.has(messageId)
    }

    /**
     * @summary Appends `childKey` to `parentKey`'s ordered child bucket and updates fork tracking.
     * @param {String|Number|Symbol} parentKey Parent bucket key
     * @param {String|Number}        childKey  Child message key
     * @protected
     */
    linkChild(parentKey, childKey) {
        let me       = this,
            children = me.#childrenByParent.get(parentKey);

        if (!children) {
            me.#childrenByParent.set(parentKey, [childKey]);
            return
        }

        if (!children.includes(childKey)) {
            children.push(childKey);

            if (children.length > 1) {
                me.#forkParents.add(parentKey)
            }
        }
    }

    /**
     * @summary Emits `siblingsChange` when any modified parent owns a message on the active path.
     * @param {Set<String|Number|Symbol>} affectedParents Parent keys whose child list changed
     * @protected
     */
    notifyAffectedParents(affectedParents) {
        let me = this;

        if (!affectedParents || affectedParents.size === 0) {
            return
        }

        let visibleChanged = [];

        for (const parentKey of affectedParents) {
            if (parentKey === rootKey) {
                if (me.store?.count > 0) {
                    visibleChanged.push(null)
                }
            } else if (me.isOnPath(parentKey)) {
                visibleChanged.push(parentKey)
            }
        }

        if (visibleChanged.length > 0) {
            /**
             * Fires when sibling counts or ordering change beneath a parent along the active path.
             * @event siblingsChange
             * @param {Object}                       data
             * @param {Neo.chat.Branches}            data.branches
             * @param {Array<String|Number|null>}    data.parentIds Affected parent ids (`null` represents root)
             */
            me.fire('siblingsChange', {
                branches : me,
                parentIds: visibleChanged
            })
        }
    }

    /**
     * @summary Pre-`sourceId` handler updating tree indices and silencing {@link #pathStore} for off-path mutations.
     * @param {Object}   opts                Source store `mutate` payload
     * @param {Object[]} [opts.addedItems]   Records added to {@link #store}
     * @param {Object[]} [opts.removedItems] Records removed from {@link #store}
     * @protected
     */
    onSourceMutate(opts) {
        let me           = this,
            {store}      = me,
            pathStore    = me.#pathStore,
            addedItems   = opts?.addedItems   || [],
            removedItems = opts?.removedItems || [];

        if (!store || !pathStore || me.isDestroyed) return;

        // Fast linear path: zero Map/Set/array allocations while conversation remains strictly linear.
        if (!me.#indexBuilt) {
            if (addedItems.length === 0 && store.count === 0) {
                me.#linearTailId = me.#linearRootRole = me.#activeLeafId = null;
                me.#linearFlat   = me.#linearLinked   = false;
                return me.clearPendingMutateFlags()
            }

            if (addedItems.length === 0 && removedItems.length === 1 && me.getRecordKey(removedItems[0]) === me.#linearTailId) {
                let last = store.getAt(store.count - 1);

                me.#linearTailId = me.#activeLeafId = last ? me.getRecordKey(last) : null;
                if (store.count <= 1) {
                    me.#linearFlat     = me.#linearLinked = false;
                    me.#linearRootRole = last ? (last.role || 'assistant') : null
                }

                return me.clearPendingMutateFlags()
            }

            if (removedItems.length === 0 && me.advanceLinearItems(addedItems, store)) {
                return me.clearPendingMutateFlags()
            }

            let prevTailId = me.#linearTailId;

            me.#indexBuilt = true;
            me.rebuildIndexFromStore(store);

            if (!me.hasActiveForks()) {
                if (!me.isFlatUnlinked() && me.hasPathOrderMismatch(store._items)) {
                    pathStore.startUpdate(true);
                    me.#silencedPathMutate     = true;
                    me.#needsPathRefilter      = true;
                    me.#pendingAffectedParents = null;
                    return
                }

                return me.clearPendingMutateFlags()
            }

            if (prevTailId != null && store.has(prevTailId)) {
                let leaf = prevTailId;
                for (let i = 0, len = addedItems.length; i < len; i++) {
                    let addedKey = me.getRecordKey(addedItems[i]);
                    if (me.#parentById.get(addedKey) === leaf) leaf = addedKey
                }
                me.#activeLeafId = leaf;
                me.rememberPathEdges(leaf)
            }

            let affected = new Set();
            for (let i = 0, len = addedItems.length; i < len; i++) {
                let p = me.#parentById.get(me.getRecordKey(addedItems[i]));
                p !== undefined && affected.add(p)
            }

            pathStore.startUpdate(true);
            me.#silencedPathMutate     = true;
            me.#needsPathRefilter      = true;
            me.#pendingAffectedParents = affected;
            return
        }

        let affectedParents   = new Set(),
            wasBranched       = me.#isBranched,
            prevLeafId        = me.#activeLeafId,
            activePathTouched = false,
            removedOnPath     = false,
            reattachedOrphan  = false,
            followCandidate   = null;

        if (removedItems.length > 0) {
            let removedKeys = new Set(removedItems.map(item => me.getRecordKey(item)));

            for (const item of removedItems) {
                let key = me.getRecordKey(item);
                if (me.isOnPath(key)) removedOnPath = true;
                me.unindexRecord({affectedParents, record: item, removedKeys})
            }
        }

        for (const item of addedItems) {
            let key               = me.getRecordKey(item),
                hadWaitingOrphans = me.#orphansByMissingParent.has(key),
                parentKey         = me.indexRecord(item, affectedParents);

            if (hadWaitingOrphans) reattachedOrphan = true;

            if (me.#pendingFollowParentId !== null && parentKey === me.#pendingFollowParentId) {
                followCandidate          = key;
                me.#pendingFollowParentId = null
            } else if (!wasBranched && !me.hasActiveForks()) {
                let nextLeaf = me.resolveLeafKey(key);

                me.#activeLeafId = nextLeaf;
                me.rememberPathEdges(nextLeaf)
            } else if ((me.#activeLeafId === null && parentKey === rootKey) || (me.#activeLeafId !== null && parentKey === me.#activeLeafId)) {
                let nextLeaf = hadWaitingOrphans ? me.resolveLeafKey(key) : key;

                me.#activeLeafId = nextLeaf;
                if (hadWaitingOrphans) {
                    me.rememberPathEdges(nextLeaf);
                    me.rebuildActivePathIds()
                } else {
                    me.#pathIds.add(key);
                    me.#lastChildByParent.set(parentKey, key)
                }
                activePathTouched = true
            }
        }

        if (reattachedOrphan && me.#activeLeafId !== null) {
            me.rememberPathEdges(me.#activeLeafId);
            if (wasBranched) me.rebuildActivePathIds()
        }

        if (removedOnPath) {
            me.recoverActiveLeafAfterRemoval();
            activePathTouched = true
        }

        if (followCandidate !== null) {
            let nextLeaf = me.resolveLeafKey(followCandidate);
            me.#activeLeafId = nextLeaf;
            me.rememberPathEdges(nextLeaf);
            me.rebuildActivePathIds();
            activePathTouched = true
        }

        let nowBranched = me.hasActiveForks();

        if (!wasBranched && !nowBranched) {
            if (store.count === 0) {
                me.#activeLeafId = null
            } else if (me.#activeLeafId === null || !store.has(me.#activeLeafId)) {
                let last   = store.getAt(store.count - 1),
                    lastId = last ? me.getRecordKey(last) : null;

                me.#activeLeafId = lastId != null ? me.resolveLeafKey(lastId) : null;
                me.#activeLeafId != null && me.rememberPathEdges(me.#activeLeafId)
            }

            if (reattachedOrphan && !me.isFlatUnlinked()) {
                pathStore.startUpdate(true);
                me.#silencedPathMutate     = true;
                me.#needsPathRefilter      = true;
                me.#pendingAffectedParents = affectedParents;
                return
            }

            return me.clearPendingMutateFlags()
        }

        if (!wasBranched && nowBranched) {
            pathStore.startUpdate(true);
            me.#silencedPathMutate     = true;
            me.#needsPathRefilter      = true;
            me.#pendingAffectedParents = affectedParents;
            return
        }

        let allAddedOnPath = addedItems.length > 0 && addedItems.every(item => me.#pathIds.has(me.getRecordKey(item)));

        if (allAddedOnPath && !removedOnPath && !reattachedOrphan && followCandidate === null && removedItems.length === 0) {
            me.#silencedPathMutate     = false;
            me.#needsPathRefilter      = false;
            me.#pendingAffectedParents = affectedParents;
            return
        }

        pathStore.startUpdate(true);
        me.#silencedPathMutate     = true;
        me.#needsPathRefilter      = Boolean(activePathTouched || removedOnPath || reattachedOrphan || followCandidate !== null || prevLeafId !== me.#activeLeafId);
        me.#pendingAffectedParents = affectedParents
    }

    /**
     * @summary Post-`sourceId` handler closing silent brackets and syncing {@link #pathStore} when visible membership changed.
     * @protected
     */
    onSourceMutateAfter() {
        let me              = this,
            pathStore       = me.#pathStore,
            pendingAffected = me.#pendingAffectedParents;

        if (!me.#silencedPathMutate && !me.#needsPathRefilter && !pendingAffected) return;

        let needsRefilter = me.#needsPathRefilter;

        me.#pendingAffectedParents = null;
        me.#needsPathRefilter      = false;

        if (me.#silencedPathMutate && pathStore && !pathStore.isDestroyed) {
            me.#silencedPathMutate = false;
            pathStore.endUpdate(true)
        }

        if (needsRefilter && pathStore && !pathStore.isDestroyed && !me.isDestroyed) {
            if (!me.#isBranched && me.hasActiveForks()) {
                me.activateBranchFilter()
            } else if (me.#isBranched || (me.#indexBuilt && !me.isFlatUnlinked())) {
                me.syncPathStore()
            }
        }

        pendingAffected && !me.isDestroyed && me.notifyAffectedParents(pendingAffected)
    }

    /**
     * @summary Handles source `recordChange` edits: updates tree links on `parentId` changes and forwards visible edits to {@link #pathStore}.
     * @param {Object}   data        Source store `recordChange` payload
     * @param {Object[]} data.fields Changed field descriptors
     * @param {Object}   data.record Changed message record
     * @protected
     */
    onSourceRecordChange(data) {
        let me        = this,
            pathStore = me.#pathStore,
            record    = data?.record;

        if (!record || !pathStore || me.isDestroyed) return;

        let key         = me.getRecordKey(record),
            parentField = data.fields?.find(field => field.name === 'parentId'),
            justEntered = false;

        if (!me.#indexBuilt) {
            if (!parentField) {
                pathStore.has(key) && pathStore.onRecordChange(data);
                return
            }

            let prevTailId = me.#linearTailId;
            me.#indexBuilt = true;
            me.rebuildIndexFromStore(me.store);

            if (me.hasActiveForks()) {
                if (prevTailId != null && me.store?.has(prevTailId)) {
                    me.#activeLeafId = prevTailId;
                    me.rememberPathEdges(prevTailId)
                }
                me.activateBranchFilter();
                let parentKey = me.#parentById.get(key);
                parentKey !== undefined && me.notifyAffectedParents(new Set([parentKey]))
            } else {
                !me.isFlatUnlinked() && me.hasPathOrderMismatch() && me.syncPathStore();
                if (me.isOnPath(key) && pathStore.has(key)) {
                    pathStore.onRecordChange(data)
                }
            }
            return
        }

        if (parentField) justEntered = me.reparentRecord(record, key);
        if (!justEntered && me.isOnPath(key) && pathStore.has(key)) pathStore.onRecordChange(data)
    }

    /**
     * @summary Migrates internal tree indices and {@link #pathStore} maps cleanly when {@link #store} rekeys a streaming record.
     * @param {Object}        data
     * @param {Object}        data.item
     * @param {String|Number} data.newKey
     * @param {String|Number} data.oldKey
     * @protected
     */
    onSourceUpdateKey({item, newKey, oldKey}) {
        let me        = this,
            pathStore = me.#pathStore,
            rekey     = (map, from, to) => {
                if (!map?.has(from)) return false;
                let val = map.get(from);
                map.delete(from);
                map.set(to, val);
                return true
            };

        if (!pathStore || oldKey === newKey || me.isDestroyed) return;

        if (!me.#indexBuilt) {
            if (oldKey === me.#linearTailId) {
                me.#linearTailId = me.#activeLeafId = newKey
            } else {
                me.ensureIndex()
            }
        }

        let parentKey = me.#indexBuilt ? me.#parentById.get(oldKey) : undefined;

        if (parentKey !== undefined) {
            rekey(me.#parentById, oldKey, newKey);
            let siblings = me.#childrenByParent.get(parentKey),
                idx      = siblings ? siblings.indexOf(oldKey) : -1;
            if (idx !== -1) siblings[idx] = newKey;
            if (me.#lastChildByParent.get(parentKey) === oldKey) me.#lastChildByParent.set(parentKey, newKey)
        }

        if (me.#rawParentById.has(oldKey)) {
            let rawParent = me.#rawParentById.get(oldKey),
                orphanSet = rawParent != null ? me.#orphansByMissingParent.get(rawParent) : null;
            rekey(me.#rawParentById, oldKey, newKey);
            if (orphanSet?.delete(oldKey)) orphanSet.add(newKey)
        }

        rekey(me.#reportedMissingParents, oldKey, newKey);

        let childBucket = me.#childrenByParent.get(oldKey);
        if (childBucket) {
            rekey(me.#childrenByParent, oldKey, newKey);
            for (const childKey of childBucket) me.#parentById.set(childKey, newKey);
            if (me.#forkParents.delete(oldKey)) me.#forkParents.add(newKey)
        }

        rekey(me.#lastChildByParent, oldKey, newKey);
        if (me.#pathIds.delete(oldKey)) me.#pathIds.add(newKey);
        if (me.#activeLeafId === oldKey) me.#activeLeafId = newKey;
        if (me.#pendingFollowParentId === oldKey) me.#pendingFollowParentId = newKey;

        let wasVisible = pathStore.map.delete(oldKey);
        if (wasVisible) pathStore.map.set(newKey, item);
        if (pathStore.allItems?.map.delete(oldKey)) pathStore.allItems.map.set(newKey, item);
        rekey(pathStore.valueBandsMap, oldKey, newKey);

        if (wasVisible) {
            pathStore.fire('updateKey', {item, newKey, oldKey, scope: pathStore});
            me.fire('updateKey', {branches: me, item, newKey, oldKey})
        }
    }

    /**
     * @summary Rebuilds `#pathIds` by walking from `#activeLeafId` up to the root.
     * @protected
     */
    rebuildActivePathIds() {
        let me = this;

        me.#pathIds.clear();
        if (me.#activeLeafId == null) return;
        for (const record of me.buildPathRecords(me.#activeLeafId)) me.#pathIds.add(me.getRecordKey(record))
    }

    /**
     * @summary Indexes every existing record in `store` in one pass and selects the latest leaf as active.
     * @param {Neo.data.Store} store Source message store
     * @protected
     */
    rebuildIndexFromStore(store) {
        let me    = this,
            items = store._items || [],
            last  = null;

        for (let i = 0; i < items.length; i++) {
            let item = items[i];

            if (!item) {
                continue
            }

            me.indexRecord(item);
            last = item
        }

        if (last) {
            let leafId = me.resolveLeafKey(me.getRecordKey(last));

            me.#activeLeafId = leafId;
            me.rememberPathEdges(leafId)
        } else {
            me.#activeLeafId = null
        }
    }

    /**
     * @summary Picks a valid surviving leaf after one or more active-path records were removed from {@link #store}.
     * @protected
     */
    recoverActiveLeafAfterRemoval() {
        let me      = this,
            {store} = me;

        if (!store || store.count === 0) {
            me.#activeLeafId = null;
            return me.#pathIds.clear()
        }

        if (me.#activeLeafId != null && store.has(me.#activeLeafId)) return me.rebuildActivePathIds();

        let last   = store.getAt(store.count - 1),
            nextId = last ? me.getRecordKey(last) : null;

        me.#activeLeafId = nextId != null ? me.resolveLeafKey(nextId) : null;
        me.#activeLeafId != null && me.rememberPathEdges(me.#activeLeafId);
        me.rebuildActivePathIds()
    }

    /**
     * @summary Records a missing parent link, emits a console warning and `missingParent` event once per `(key, parentId)`.
     * @param {Object}        data
     * @param {String|Number} data.key      Orphan message key
     * @param {String|Number} data.parentId Missing parent identifier
     * @param {Object}        data.record   Orphan message record
     * @protected
     */
    registerOrphan({key, parentId, record}) {
        let me     = this,
            bucket = me.#orphansByMissingParent.get(parentId);

        if (!bucket) {
            bucket = new Set();
            me.#orphansByMissingParent.set(parentId, bucket)
        }

        bucket.add(key);

        if (me.#reportedMissingParents.get(key) !== parentId) {
            me.#reportedMissingParents.set(key, parentId);
            console.warn(`Neo.chat.Branches: message "${key}" references missing parentId "${parentId}"; attaching to root.`);

            /**
             * Fires when a message references a `parentId` that does not exist in {@link #store} and falls back to root.
             * @event missingParent
             * @param {Object}            data
             * @param {Neo.chat.Branches} data.branches
             * @param {String|Number}     data.messageId
             * @param {String|Number}     data.parentId
             * @param {Object}            data.record
             */
            me.fire('missingParent', {
                branches : me,
                messageId: key,
                parentId,
                record
            })
        }
    }

    /**
     * @summary Records each `(parent -> child)` edge along the path from root down to `leafId` in `#lastChildByParent`.
     * @param {String|Number|null} leafId Target leaf key
     * @protected
     */
    rememberPathEdges(leafId) {
        let me      = this,
            seen    = new Set(),
            current = leafId,
            parentKey;

        while (current != null && current !== rootKey && !seen.has(current)) {
            seen.add(current);
            parentKey = me.#parentById.get(current);
            if (parentKey === undefined) break;
            me.#lastChildByParent.set(parentKey, current);
            current = parentKey === rootKey ? null : parentKey
        }
    }

    /**
     * @summary Updates tree links and active path membership when an existing record's `parentId` changes after insertion.
     * @param {Object}        record Changed message record
     * @param {String|Number} key    Canonical record key
     * @returns {Boolean} True when this change just appended `record` to {@link #pathStore}
     * @protected
     */
    reparentRecord(record, key) {
        let me              = this,
            {store}         = me,
            oldRawParent    = me.#rawParentById.get(key) ?? null,
            oldParentKey    = me.#parentById.get(key),
            newRawParent    = record.parentId ?? null,
            affectedParents = new Set(),
            newParentKey    = rootKey;

        if (oldParentKey === undefined || oldRawParent === newRawParent) return false;

        if (oldRawParent != null) {
            me.#nonNullParentCount = Math.max(0, me.#nonNullParentCount - 1);
            let oldOrphans = me.#orphansByMissingParent.get(oldRawParent);
            if (oldOrphans) {
                oldOrphans.delete(key);
                oldOrphans.size === 0 && me.#orphansByMissingParent.delete(oldRawParent)
            }
            me.#reportedMissingParents.delete(key)
        } else {
            me.updateRootRoleCount(record.role || 'assistant', -1)
        }

        me.unlinkChild(oldParentKey, key);
        affectedParents.add(oldParentKey);

        if (newRawParent != null) {
            me.#nonNullParentCount++;
            if (newRawParent !== key && store?.has(newRawParent)) {
                newParentKey = newRawParent
            } else {
                me.registerOrphan({key, parentId: newRawParent, record})
            }
        } else {
            me.updateRootRoleCount(record.role || 'assistant', 1)
        }

        me.#rawParentById.set(key, newRawParent);
        me.#parentById.set(key, newParentKey);
        me.linkChild(newParentKey, key);
        affectedParents.add(newParentKey);

        if (me.#pendingFollowParentId !== null && newParentKey === me.#pendingFollowParentId) {
            me.#pendingFollowParentId = null;
            me.select(key);
            me.notifyAffectedParents(affectedParents);
            return true
        }

        let wasBranched = me.#isBranched;

        if (!wasBranched && me.hasActiveForks()) {
            me.activateBranchFilter();
            me.notifyAffectedParents(affectedParents);
            return false
        }

        if (!me.#isBranched) {
            let nextLeaf = me.resolveLeafKey(key);

            me.#activeLeafId = nextLeaf;
            me.rememberPathEdges(nextLeaf);
            !me.isFlatUnlinked() && me.hasPathOrderMismatch() && me.syncPathStore();
            me.notifyAffectedParents(affectedParents);
            return false
        }

        if (me.#activeLeafId !== null && newParentKey === me.#activeLeafId && !me.#pathIds.has(key)) {
            let newLeaf = me.resolveLeafKey(key);
            me.#activeLeafId = newLeaf;
            me.rememberPathEdges(newLeaf);
            me.rebuildActivePathIds();
            newLeaf === key ? me.appendToPathStore([record]) : me.syncPathStore();
            me.notifyAffectedParents(affectedParents);
            return true
        }

        if (me.#pathIds.has(key)) {
            me.rebuildActivePathIds();
            me.syncPathStore()
        }

        me.notifyAffectedParents(affectedParents);
        return false
    }

    /**
     * @summary Clears all internal tree indices and state flags.
     * @protected
     */
    resetState() {
        let me = this;

        me.#activeLeafId       = me.#linearRootRole        = me.#linearTailId = me.#pendingAffectedParents = me.#pendingFollowParentId = null;
        me.#indexBuilt         = me.#isBranched            = me.#linearFlat   = me.#linearLinked           = me.#needsPathRefilter     = me.#silencedPathMutate = false;
        me.#nonNullParentCount = 0;

        for (const col of [
            me.#childrenByParent, me.#forkParents, me.#lastChildByParent, me.#orphansByMissingParent,
            me.#parentById, me.#pathIds, me.#rawParentById, me.#reportedMissingParents, me.#rootRoleCounts
        ]) {
            col.clear()
        }
    }

    /**
     * @summary Invokes {@link #getLeaf} and normalizes its return value to a valid key in {@link #store}.
     * @param {String|Number} messageId Starting message key
     * @returns {String|Number}
     * @protected
     */
    resolveLeafKey(messageId) {
        let me     = this,
            result = me.getLeaf(messageId),
            key    = result !== null && typeof result === 'object' ? me.getRecordKey(result) : result;

        return key != null && me.store?.has(key) ? key : messageId
    }

    /**
     * @summary Selects `messageId` and opens the last leaf path previously open below it via {@link #getLeaf}.
     *
     * Emits {@link #event:pathChange} with `{leafId}` after switching to another path.
     * @param {String|Number} messageId Identifier of the version to display
     * @returns {String|Number|null} Active leaf id after selection, or `null` when `messageId` does not exist
     */
    select(messageId) {
        let me      = this,
            {store} = me,
            record  = store && messageId != null ? store.get(messageId) : null;

        if (!record) return null;

        me.ensureIndex();

        let key        = me.getRecordKey(record),
            prevLeafId = me.activeLeafId;

        me.#pendingFollowParentId = null;
        me.rememberPathEdges(key);

        let leafId  = me.resolveLeafKey(key),
            changed = leafId !== prevLeafId || (me.#isBranched && !me.#pathIds.has(leafId));

        me.rememberPathEdges(leafId);
        me.#activeLeafId = leafId;

        if (me.hasActiveForks() && !me.#isBranched) {
            me.activateBranchFilter()
        } else if (me.#isBranched && (changed || !me.hasActiveForks())) {
            me.rebuildActivePathIds();
            me.syncPathStore()
        }

        if (changed) {
            /**
             * Fires after {@link #select} displays a different root-to-leaf path.
             * @event pathChange
             * @param {Object}             data
             * @param {Neo.chat.Branches}  data.branches
             * @param {String|Number}      data.leafId    Active leaf id of the newly shown path
             * @param {String|Number|null} data.oldLeafId Previous active leaf id
             */
            me.fire('pathChange', {branches: me, leafId, oldLeafId: prevLeafId})
        }

        return leafId
    }

    /**
     * @summary Returns the sibling versions of `messageId` in order of creation and identifies which one is currently shown.
     *
     * Falls back to `[record]` (`activeIndex: 0, count: 1`) for unbranched messages, or an empty result when `messageId` is unknown.
     * @param {String|Number} messageId Message identifier to inspect
     * @returns {{activeIndex: Number, count: Number, currentId: String|Number|null, items: Neo.chat.model.Message[]}}
     */
    siblings(messageId) {
        let me      = this,
            {store} = me,
            record  = store && messageId != null ? store.get(messageId) : null;

        if (!record) return {activeIndex: -1, count: 0, currentId: null, items: []};

        let key = me.getRecordKey(record);
        if (!me.#isBranched || me.isFlatUnlinked()) return {activeIndex: 0, count: 1, currentId: key, items: [record]};

        let sortedKeys = me.getSortedChildKeys(me.#parentById.get(key) ?? rootKey),
            items      = [],
            activeIdx  = -1,
            currentId  = null;

        for (let i = 0; i < sortedKeys.length; i++) {
            let childRecord = store.get(sortedKeys[i]);
            if (!childRecord) continue;
            if (me.#pathIds.has(sortedKeys[i])) {
                activeIdx = items.length;
                currentId = sortedKeys[i]
            }
            items.push(childRecord)
        }

        return items.length === 0
            ? {activeIndex: 0, count: 1, currentId: key, items: [record]}
            : {activeIndex: activeIdx, count: items.length, currentId, items}
    }

    /**
     * @summary Reapplies the active-path filter on {@link #pathStore} and guarantees root-to-leaf order.
     * @protected
     */
    syncPathStore() {
        let me        = this,
            pathStore = me.#pathStore;

        if (!pathStore || pathStore.isDestroyed || (!me.#isBranched && (!me.#indexBuilt || me.isFlatUnlinked()))) return;

        let oldItems = pathStore._items.slice();

        if (me.#isBranched) {
            pathStore.filter(true)
        }

        me.ensurePathStoreOrder();
        pathStore.fire('filter', {isFiltered: pathStore.isFiltered(), items: pathStore.items, oldItems, scope: pathStore})
    }

    /**
     * @summary Detaches all pre- and post-`sourceId` listeners from `source`.
     * @param {Neo.data.Store|null} source Previously bound source store
     * @protected
     */
    unbindSource(source) {
        let me = this;

        if (source && !source.isDestroyed) {
            me.#sourcePreListeners  && source.un(me.#sourcePreListeners);
            me.#sourcePostListeners && source.un(me.#sourcePostListeners)
        }

        me.#sourcePreListeners  = null;
        me.#sourcePostListeners = null
    }

    /**
     * @summary Removes one message record from internal indices and re-homes any surviving children as root orphans.
     * @param {Object}                    data
     * @param {Set<String|Number|Symbol>} data.affectedParents Collects parent keys whose child lists changed
     * @param {Object}                    data.record          Removed message record
     * @param {Set<String|Number>}        data.removedKeys     All keys removed in the current batch
     * @protected
     */
    unindexRecord({affectedParents, record, removedKeys}) {
        let me          = this,
            {store}     = me,
            key         = me.getRecordKey(record),
            rawParentId = me.#rawParentById.get(key) ?? null,
            parentKey   = me.#parentById.get(key);

        if (parentKey !== undefined) {
            me.unlinkChild(parentKey, key);
            affectedParents.add(parentKey);
            if (me.#lastChildByParent.get(parentKey) === key) me.#lastChildByParent.delete(parentKey)
        }

        if (rawParentId != null) {
            me.#nonNullParentCount = Math.max(0, me.#nonNullParentCount - 1);
            let orphanSet = me.#orphansByMissingParent.get(rawParentId);
            if (orphanSet) {
                orphanSet.delete(key);
                orphanSet.size === 0 && me.#orphansByMissingParent.delete(rawParentId)
            }
        } else if (parentKey !== undefined) {
            me.updateRootRoleCount(record.role || 'assistant', -1)
        }

        me.#parentById.delete(key);
        me.#rawParentById.delete(key);
        me.#reportedMissingParents.delete(key);
        me.#lastChildByParent.delete(key);
        me.#pathIds.delete(key);

        let children = me.#childrenByParent.get(key);
        me.#childrenByParent.delete(key);
        me.#forkParents.delete(key);

        if (children?.length > 0) {
            for (const childKey of children) {
                if (removedKeys.has(childKey)) continue;
                let childRecord = store?.get(childKey);
                me.#parentById.set(childKey, rootKey);
                me.linkChild(rootKey, childKey);
                affectedParents.add(rootKey);
                childRecord && me.registerOrphan({key: childKey, parentId: key, record: childRecord})
            }
        }
    }

    /**
     * @summary Removes `childKey` from `parentKey`'s ordered child bucket and updates fork tracking.
     * @param {String|Number|Symbol} parentKey Parent bucket key
     * @param {String|Number}        childKey  Child message key
     * @protected
     */
    unlinkChild(parentKey, childKey) {
        let me       = this,
            children = me.#childrenByParent.get(parentKey);

        if (!children) return;

        let idx = children.indexOf(childKey);
        if (idx !== -1) children.splice(idx, 1);
        if (children.length <= 1) me.#forkParents.delete(parentKey);
        if (children.length === 0) me.#childrenByParent.delete(parentKey)
    }

    /**
     * @summary Adjusts the tracked count of a role among root (`parentId === null`) messages.
     * @param {String} role  Message role string
     * @param {Number} delta `+1` on add, `-1` on remove
     * @protected
     */
    updateRootRoleCount(role, delta) {
        let map  = this.#rootRoleCounts,
            next = (map.get(role) || 0) + delta;

        next <= 0 ? map.delete(role) : map.set(role, next)
    }
}

export default Neo.setupClass(Branches);
