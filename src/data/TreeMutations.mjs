import Base          from '../core/Base.mjs';
import RecordFactory from './RecordFactory.mjs';

/**
 * @summary Structural insertion and reparenting operations mixed into {@link Neo.data.TreeStore}.
 * @description Provides positioned child insertion ({@link #insertNode}) and cycle-checked subtree
 * reparenting ({@link #moveNode}) over the tree store's single `splice()` writer.
 * @class Neo.data.TreeMutations
 * @extends Neo.core.Base
 */
class TreeMutations extends Base {
    static config = {
        /**
         * @member {String} className='Neo.data.TreeMutations'
         * @protected
         */
        className: 'Neo.data.TreeMutations'
    }

    /**
     * @summary Returns the number of direct structural children without hydrating Turbo rows.
     * @param {String|Number} [parentId='root'] The parent node key; root-level nodes live under `'root'`
     * @returns {Number}
     * @protected
     */
    getChildCount(parentId='root') {
        return this.getRawChildren(parentId).length
    }

    /**
     * @summary Inserts a new node under `parentId` at an optional sibling position (`afterId`, `beforeId`, or `index`).
     * @description Refuses keys that already exist in the store so insertion never overwrites an existing record.
     * @param {Object|Neo.data.Record} data                   Node data or record to insert
     * @param {Object}                 [options={}]           Placement options
     * @param {String|Number|null}     [options.afterId]      Insert immediately after this sibling key
     * @param {String|Number|null}     [options.beforeId]     Insert immediately before this sibling key
     * @param {Number|null}            [options.index]        Explicit 0-based sibling index under the parent
     * @param {String|Number|null}     [options.parentId]     Target parent key (`null` or `'root'` for root level)
     * @param {Boolean}                [options.silent=false] Suppress mutation events
     * @returns {Neo.data.Record|Object|null} The inserted node, or `null` when invalid or the key already exists
     */
    insertNode(data, options={}) {
        let me = this;

        me.assertNotSealing();

        if (!data || typeof data !== 'object') {
            return null
        }

        let candidateKey = me.getKey(data);

        if (candidateKey != null && me.getRow(candidateKey)) {
            return null
        }

        let parentId = me.normalizeParentKey(options.parentId !== undefined ? options.parentId : data.parentId);

        if (parentId !== 'root') {
            let parentRow = me.getRow(parentId);
            if (parentRow) {
                parentId = me.getKey(parentRow)
            }
        }

        let nextParentField = parentId === 'root' ? null : parentId;

        if (RecordFactory.isRecord(data)) {
            data.setSilent({parentId: nextParentField})
        } else {
            data = {...data, parentId: nextParentField}
        }

        let hasPlacement = options.afterId != null || options.beforeId != null || Neo.isNumber(options.index);

        me.siblingPlacement = hasPlacement
            ? {afterId: options.afterId, beforeId: options.beforeId, index: options.index, parentId}
            : null;

        try {
            me.splice(null, null, [data], Boolean(options.silent))
        } finally {
            me.siblingPlacement = null
        }

        let key = me.getKey(data);
        return key != null ? me.get(key) : null
    }

    /**
     * @summary Moves an existing node and its subtree under `targetParentId` at an optional sibling position.
     * @description Refuses unknown targets and cyclic moves (moving a node into itself or one of its descendants).
     * Recursively recomputes `depth` across the moved subtree and updates projection order in one `splice()` pass.
     * @param {Object}                               data
     * @param {String|Number|Object|Neo.data.Record} data.nodeOrKey               Node or key to move
     * @param {Object}                               [data.options={}]            Placement options (`afterId`, `beforeId`, `index`, `silent`)
     * @param {String|Number|null}                   [data.targetParentId='root'] Target parent key (`null` or `'root'` for root level)
     * @returns {Neo.data.Record|Object|null} The moved node, or `null` when refused
     */
    moveNode({nodeOrKey, options={}, targetParentId='root'}={}) {
        let me = this;

        me.assertNotSealing();

        let node = me.isItem(nodeOrKey)
            ? (me.getRow(me.getKey(nodeOrKey)) === nodeOrKey ? nodeOrKey : null)
            : me.getRow(nodeOrKey);

        if (!node) {
            return null
        }

        let key          = me.getKey(node),
            targetParent = me.normalizeParentKey(targetParentId),
            targetNode   = null;

        if (targetParent !== 'root') {
            targetNode = me.getRow(targetParent);
            if (!targetNode) {
                return null
            }
            targetParent = me.getKey(targetNode);

            let cursor = targetParent;
            while (cursor != null && cursor !== 'root') {
                if (cursor === key || String(cursor) === String(key)) {
                    return null
                }
                cursor = me.getRow(cursor)?.parentId ?? null
            }
        }

        let oldParent       = me.normalizeParentKey(node.parentId),
            oldDepth        = node.depth,
            nextDepth       = targetParent === 'root' ? 0 : (targetNode?.depth !== undefined ? targetNode.depth + 1 : 1),
            nextParentField = targetParent === 'root' ? null : targetParent,
            hasPlacement    = options.afterId != null || options.beforeId != null || Neo.isNumber(options.index);

        if (oldParent === targetParent && !hasPlacement) {
            return me.hydrateRecord(node)
        }

        let payload = RecordFactory.isRecord(node)
            ? {[me.keyProperty]: key, depth: nextDepth, parentId: nextParentField}
            : {...node, depth: nextDepth, parentId: nextParentField};

        me.siblingPlacement = hasPlacement
            ? {afterId: options.afterId, beforeId: options.beforeId, index: options.index, parentId: targetParent}
            : null;

        try {
            me.splice(null, null, [payload], Boolean(options.silent))
        } finally {
            me.siblingPlacement = null
        }

        let moved = me.get(key);

        if (!options.silent && moved?.isRecord && (oldParent !== targetParent || oldDepth !== moved.depth)) {
            let changedFields = [];
            if (oldParent !== targetParent) {
                changedFields.push({name: 'parentId', oldValue: oldParent === 'root' ? null : oldParent, value: nextParentField})
            }
            if (oldDepth !== moved.depth) {
                changedFields.push({name: 'depth', oldValue: oldDepth, value: moved.depth})
            }
            changedFields.length && me.onRecordChange({
                fields: changedFields,
                model : me.model,
                record: moved
            })
        }

        return moved
    }

    /**
     * @summary Normalizes a node's parent key to `'root'` only for `null`, `undefined`, or `''`, preserving numeric `0`.
     * @param {String|Number|null|undefined} parentId
     * @returns {String|Number}
     * @protected
     */
    normalizeParentKey(parentId) {
        return parentId == null || parentId === '' ? 'root' : parentId
    }

    /**
     * @summary Resolves a 0-based insertion index within `siblings` from `{afterId, beforeId, index}`.
     * @param {Object[]} siblings       Current sibling array in the Structural Layer
     * @param {Object}   [placement={}]
     * @returns {Number}
     * @protected
     */
    resolveSiblingInsertIndex(siblings, {afterId, beforeId, index}={}) {
        let me      = this,
            findKey = targetKey => {
                let idx = siblings.findIndex(item => me.getKey(item) === targetKey);
                if (idx < 0) {
                    let canonical = me.getCanonicalKey(targetKey);
                    if (canonical !== undefined) {
                        idx = siblings.findIndex(item => me.getKey(item) === canonical)
                    }
                }
                return idx
            };

        if (afterId != null) {
            let idx = findKey(afterId);
            return idx > -1 ? idx + 1 : siblings.length
        }

        if (beforeId != null) {
            let idx = findKey(beforeId);
            return idx > -1 ? idx : siblings.length
        }

        if (Neo.isNumber(index)) {
            return Math.max(0, Math.min(index, siblings.length))
        }

        return siblings.length
    }

    /**
     * @summary Recursively synchronizes `depth` on all descendants of `node` after a reparent.
     * @param {Object}                 data
     * @param {Object|Neo.data.Record} data.node
     * @param {Number}                 data.parentDepth
     * @param {Boolean}                [data.silent=false]
     * @protected
     */
    syncSubtreeDepth({node, parentDepth, silent=false}={}) {
        let me = this;

        me.assertNotSealing();

        let key      = me.getKey(node),
            children = me.getRawChildren(key);

        if (!children.length) {
            return
        }

        let childDepth = parentDepth + 1;

        for (let i = 0, len = children.length; i < len; i++) {
            let child    = children[i],
                oldDepth = child.depth;

            if (oldDepth !== childDepth) {
                if (RecordFactory.isRecord(child)) {
                    child.setSilent({depth: childDepth});
                    !silent && me.onRecordChange({
                        fields: [{name: 'depth', oldValue: oldDepth, value: childDepth}],
                        model : me.model,
                        record: child
                    })
                } else {
                    child.depth = childDepth
                }
            }

            me.syncSubtreeDepth({node: child, parentDepth: childDepth, silent})
        }
    }
}

export default Neo.setupClass(TreeMutations);
