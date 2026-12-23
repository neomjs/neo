import Base            from '../core/Base.mjs';
import TaskContextMenu from './TaskContextMenu.mjs';

const MS_PER_DAY = 86_400_000;

/**
 * @summary Task tree mutations and task context menu orchestration mixed into {@link Neo.gantt.Container}.
 * @description Supplies single-writer operations (`addTask`, `deleteTask`, `indentTask`, `outdentTask`,
 * `convertTaskToMilestone`) that re-derive parent phases, propagate dependency cascades, invalidate schedule
 * analysis, and publish `taskChange` receipts, plus the delegated bar/row/keyboard {@link Neo.gantt.TaskContextMenu}.
 * @class Neo.gantt.TaskOperations
 * @extends Neo.core.Base
 */
class TaskOperations extends Base {
    /**
     * Default labels merged into {@link Neo.gantt.Container#labels}.
     * @member {Object} defaultLabels
     * @static
     */
    static defaultLabels = {
        addSubtask             : 'Add subtask',
        addTask                : 'Add task',
        convertToMilestone     : 'Convert to milestone',
        convertToTask          : 'Convert to task',
        deleteTask             : 'Delete task',
        dependencies           : 'Dependencies',
        dependencyIncoming     : 'Incoming',
        dependencyList         : 'Dependencies ({count})',
        dependencyOutgoing     : 'Outgoing',
        dependencyRemoved      : 'Removed link from {from} to {to}.',
        dependencyRemoveRefused: 'The link could not be removed.',
        dependencySelected     : 'Selected link from {from} to {to}.',
        dependencyStale        : 'That link is no longer in the chart.',
        dependencySummary      : '{direction}: {from} → {to} ({type}, lag {lag})',
        dependencySummaryNoLag : '{direction}: {from} → {to} ({type})',
        dependencyTypeFF       : 'Finish-to-finish',
        dependencyTypeFS       : 'Finish-to-start',
        dependencyTypeSF       : 'Start-to-finish',
        dependencyTypeSS       : 'Start-to-start',
        indentTask             : 'Indent',
        newTask                : 'New task',
        outdentTask            : 'Outdent',
        removeDependency       : 'Remove link',
        selectDependency       : 'Select link'
    }

    static config = {
        /**
         * @member {String} className='Neo.gantt.TaskOperations'
         * @protected
         */
        className: 'Neo.gantt.TaskOperations',
        /**
         * Configures the floating {@link Neo.gantt.TaskContextMenu} opened on task bars and rows.
         * Pass `false` to disable and tear down the menu; pass an object to override `module`, `actions`, or menu configs.
         * @member {Object|Boolean} taskContextMenu_={}
         * @reactive
         */
        taskContextMenu_: {},
        /**
         * Lazily created floating task context menu owned by the chart.
         * @member {Neo.gantt.TaskContextMenu|null} taskContextMenuInstance=null
         * @protected
         */
        taskContextMenuInstance: null
    }

    /**
     * True while context-menu listeners are attached to the chart.
     * @member {Boolean} _taskContextMenuBound=false
     * @protected
     */
    _taskContextMenuBound = false
    /**
     * Sequence counter for generated task ids when {@link #addTask} receives no key.
     * @member {Number} _taskKeyCounter=0
     * @protected
     */
    _taskKeyCounter = 0

    /**
     * @summary Adds a task after a sibling or under a parent, re-deriving ancestors and cascading downstream dates.
     * @param {Object} [input={}]          Task data and optional placement (`afterId`, `beforeId`, `index`, `parentId`)
     * @param {Object} [meta={}]           Edit metadata (`source`, `cascade`)
     * @returns {Object} Receipt `{status: 'committed'|'refused', ...}`
     */
    addTask(input={}, meta={}) {
        let me    = this,
            store = me.store;

        if (!store) {
            return {status: 'refused', reason: 'no-store'}
        }

        let mismatch = me.refuseScheduleMismatch();
        if (mismatch) {
            return mismatch
        }

        let {afterId, beforeId, index, parentId, ...fields} = input || {},
            anchorAfter                                     = afterId  != null ? me.resolveTaskRecord(afterId)  : null,
            anchorBefore                                    = beforeId != null ? me.resolveTaskRecord(beforeId) : null;

        if (parentId === undefined) {
            if (anchorAfter) {
                parentId = anchorAfter.parentId ?? null
            } else if (anchorBefore) {
                parentId = anchorBefore.parentId ?? null
            }
        }

        let resolvedParent = store.normalizeParentKey(parentId),
            parentRecord   = resolvedParent === 'root' ? null : me.resolveTaskRecord(resolvedParent);

        if (resolvedParent !== 'root' && !parentRecord) {
            return {status: 'refused', reason: 'unknown-parent'}
        }

        let canonicalParent = parentRecord ? store.getKey(parentRecord) : 'root',
            anchor          = anchorAfter || anchorBefore || parentRecord || store.getAt(store.getCount() - 1) || null,
            keyProp         = store.keyProperty || 'id',
            startField      = me.startDateField,
            endField        = me.endDateField,
            titleField      = me.titleField || 'title',
            pctField        = me.percentDoneField,
            data            = {...fields};

        if (data[keyProp] == null) {
            data[keyProp] = me.nextGeneratedTaskId()
        } else if (store.getRow(data[keyProp])) {
            return {status: 'refused', reason: 'duplicate-task'}
        }

        if (data[titleField] === undefined) {
            data[titleField] = me.labels.newTask
        }

        if (data[pctField] === undefined) {
            data[pctField] = 0
        }

        if (data.isLeaf === undefined) {
            data.isLeaf = true
        }

        if (data[startField] == null) {
            let fallbackStart = anchor?.[startField] ?? me.timeAxis?.start ?? new Date();
            data[startField] = new Date(fallbackStart)
        }

        if (data[endField] == null) {
            let startMs = new Date(data[startField]).getTime();

            if (data.milestone) {
                data[endField] = new Date(startMs)
            } else {
                let anchorStart = anchor?.[startField] != null ? new Date(anchor[startField]).getTime() : NaN,
                    anchorEnd   = anchor?.[endField]   != null ? new Date(anchor[endField]).getTime()   : NaN,
                    spanMs      = Number.isFinite(anchorStart) && Number.isFinite(anchorEnd) && anchorEnd > anchorStart
                        ? (anchorEnd - anchorStart)
                        : MS_PER_DAY;

                data[endField] = new Date(startMs + spanMs)
            }
        }

        let ancestorDates = me.captureAncestorDates([canonicalParent]),
            record;

        me.asTaskWrite(() => {
            record = store.insertNode(data, {
                afterId,
                beforeId,
                index,
                parentId: canonicalParent === 'root' ? null : canonicalParent
            });

            if (record && canonicalParent !== 'root') {
                let liveParent = store.get(canonicalParent);
                if (liveParent && liveParent.collapsed !== false) {
                    store.expand(canonicalParent)
                }
            }
        });

        if (!record) {
            return {status: 'refused', reason: 'insert-failed'}
        }

        let settled = me.settleStructuralOperation({
            action  : 'add',
            ancestorDates,
            meta,
            previous: {},
            record,
            updates : {parentId: record.parentId ?? null}
        });

        return {status: 'committed', record, ...settled}
    }

    /**
     * @summary Reconciles context-menu listeners and instance when {@link #taskContextMenu} changes.
     * @param {Object|Boolean} value
     * @param {Object|Boolean} oldValue
     * @protected
     */
    afterSetTaskContextMenu(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isConstructed) {
            me.syncTaskContextMenu();
            me.view?.getMountedRows().forEach(row => row.record && row.createVdom())
        }
    }

    /**
     * @summary Returns true when a task is a leaf and can toggle its milestone flag.
     * @param {Neo.data.Model|String|Number} taskIdOrRecord
     * @returns {Boolean}
     */
    canConvertToMilestone(taskIdOrRecord) {
        let me     = this,
            record = me.resolveTaskRecord(taskIdOrRecord);

        if (!record || record.isLeaf === false) {
            return false
        }

        return me.store.getChildCount(me.store.getKey(record)) === 0
    }

    /**
     * @summary Returns true when a task has a preceding sibling under its current parent.
     * @param {Neo.data.Model|String|Number} taskIdOrRecord
     * @returns {Boolean}
     */
    canIndentTask(taskIdOrRecord) {
        let me     = this,
            record = me.resolveTaskRecord(taskIdOrRecord);

        if (!record) {
            return false
        }

        let key      = me.store.getKey(record),
            siblings = me.store.getRawChildren(me.store.normalizeParentKey(record.parentId)),
            index    = siblings.findIndex(item => me.store.getKey(item) === key);

        return index > 0
    }

    /**
     * @summary Returns true when a task has a parent node it can outdent from.
     * @param {Neo.data.Model|String|Number} taskIdOrRecord
     * @returns {Boolean}
     */
    canOutdentTask(taskIdOrRecord) {
        let me     = this,
            record = me.resolveTaskRecord(taskIdOrRecord);

        return Boolean(record && record.parentId != null && record.parentId !== '' && record.parentId !== 'root' && me.store.getRow(record.parentId))
    }

    /**
     * @summary Snapshots `[startMs, endMs]` for all ancestor chains of `parentIds` prior to a tree mutation.
     * @param {Array<String|Number|null>} parentIds
     * @returns {Map<String, Object>}
     * @protected
     */
    captureAncestorDates(parentIds) {
        let me         = this,
            store      = me.store,
            snapshot   = new Map(),
            startField = me.startDateField,
            endField   = me.endDateField;

        if (!store?.rollupParents) {
            return snapshot
        }

        for (let rawId of parentIds) {
            let cursor = rawId;

            while (cursor != null && cursor !== 'root') {
                let record = me.resolveTaskRecord(cursor);
                if (!record) {
                    break
                }

                let key    = store.getKey(record),
                    strKey = String(key);

                if (snapshot.has(strKey)) {
                    break
                }

                let startVal = record[startField],
                    endVal   = record[endField];

                snapshot.set(strKey, {
                    endDate  : endVal   instanceof Date ? new Date(endVal.getTime())   : endVal,
                    endMs    : endVal   == null ? NaN : new Date(endVal).getTime(),
                    key,
                    startDate: startVal instanceof Date ? new Date(startVal.getTime()) : startVal,
                    startMs  : startVal == null ? NaN : new Date(startVal).getTime()
                });

                cursor = record.parentId
            }
        }

        return snapshot
    }

    /**
     * @summary Collects task records across expanded and collapsed tree branches.
     * @returns {Neo.data.Model[]}
     */
    collectAllTasks() {
        let store   = this.store,
            records = [];

        if (!store) {
            return records
        }

        let keyProp = store.keyProperty || 'id',
            seen    = new Set(),
            roots   = store.getChildren('root');

        if (roots.length > 0) {
            let rawNodes = [];

            for (let root of roots) {
                store.collectAllDescendants(root, rawNodes)
            }

            for (let node of rawNodes) {
                let record = store.hydrateRecord(node),
                    id     = record?.[keyProp];

                if (record && id !== undefined && id !== null) {
                    let key = String(id);
                    if (!seen.has(key)) {
                        seen.add(key);
                        records.push(record)
                    }
                }
            }
        }

        if (records.length === 0) {
            let count = store.getCount();

            for (let i = 0; i < count; i++) {
                let record = store.getAt(i),
                    id     = record?.[keyProp];

                if (record && id !== undefined && id !== null) {
                    let key = String(id);
                    if (!seen.has(key)) {
                        seen.add(key);
                        records.push(record)
                    }
                }
            }
        }

        return records
    }

    /**
     * @summary Converts a leaf task to a milestone (collapsing dates in one call) or back to a timed task.
     * @param {Object}                       [data={}]
     * @param {Object}                       [data.meta={}]        Edit metadata (`source`, `cascade`, `clamp`)
     * @param {Boolean}                      [data.milestone]      Target milestone state; defaults to toggling current flag
     * @param {Neo.data.Model|String|Number} [data.taskIdOrRecord] Task record or key
     * @returns {Object} Receipt `{status: 'committed'|'refused'|'unchanged'|'pending', ...}`
     */
    convertTaskToMilestone({meta={}, milestone, taskIdOrRecord}={}) {
        let me       = this,
            mismatch = me.refuseScheduleMismatch();

        if (mismatch) {
            return mismatch
        }

        let record = me.resolveTaskRecord(taskIdOrRecord);

        if (!record) {
            return {status: 'refused', reason: 'unknown-task'}
        }

        let target = milestone === undefined ? !record.milestone : Boolean(milestone);

        if (!me.canConvertToMilestone(record)) {
            return {status: 'refused', reason: 'summary-task'}
        }

        let result = me.moveTask(record, {fields: {milestone: target}}, {action: 'milestone', ...meta});

        if (!result) {
            return {status: 'unchanged', record, updates: {}, cascaded: [], cycles: []}
        }

        return result.status ? result : {status: 'committed', record, ...result}
    }

    /**
     * @summary Instantiates the chart's floating {@link Neo.gantt.TaskContextMenu}.
     * @returns {Neo.gantt.TaskContextMenu}
     * @protected
     */
    createTaskContextMenu() {
        let me  = this,
            cfg = Neo.isObject(me.taskContextMenu) ? me.taskContextMenu : {},
            {module=TaskContextMenu, ...rest} = cfg;

        return Neo.create(module, {
            appName : me.appName,
            gantt   : me,
            parentId: 'document.body',
            theme   : me.getTheme(),
            windowId: me.windowId,
            ...rest
        })
    }

    /**
     * @summary Removes a task, its full subtree, and all dependency edges touching any removed task.
     * @param {Neo.data.Model|String|Number} taskIdOrRecord
     * @param {Object}                       [meta={}]      Edit metadata (`source`, `cascade`)
     * @returns {Object} Receipt `{status: 'committed'|'refused', ...}`
     */
    deleteTask(taskIdOrRecord, meta={}) {
        let me       = this,
            store    = me.store,
            mismatch = me.refuseScheduleMismatch();

        if (mismatch) {
            return mismatch
        }

        let record = me.resolveTaskRecord(taskIdOrRecord);

        if (!record) {
            return {status: 'refused', reason: 'unknown-task'}
        }

        let descendants = [];
        store.collectAllDescendants(record, descendants);

        let removedIds          = descendants.map(node => store.getKey(node)),
            removedIdStrings    = new Set(removedIds.map(id => String(id))),
            parentId            = store.normalizeParentKey(record.parentId),
            ancestorDates       = me.captureAncestorDates([parentId]),
            removedDependencies = [];

        me.asTaskWrite(() => {
            if (me.keyboardLinkSource?.record && removedIdStrings.has(String(store.getKey(me.keyboardLinkSource.record)))) {
                me.keyboardLinkSource = null
            }

            store.remove(record);

            if (me.dependencyStore) {
                removedDependencies = me.dependencyStore.removeForTasks(removedIds);
                me.pruneDependencySelection()
            }
        });

        let settled = me.settleStructuralOperation({
            action  : 'delete',
            ancestorDates,
            meta,
            previous: {parentId: record.parentId ?? null},
            record,
            updates : {deleted: true}
        });

        return {
            status      : 'committed',
            record,
            removedDependencies,
            removedTasks: descendants,
            ...settled
        }
    }

    /**
     * @summary Tears down the floating task context menu and detaches its listeners.
     * @protected
     */
    destroyTaskContextMenu() {
        let me   = this,
            menu = me.taskContextMenuInstance;

        if (me._taskContextMenuBound) {
            me.removeDomListeners({contextmenu: me.onBarContextMenu, delegate: '.neo-timeline-bar', scope: me});
            me.un({rowContextMenu: me.onTaskRowContextMenu, scope: me});
            me._taskContextMenuBound = false
        }

        menu && !menu.isDestroyed && menu.destroy(menu.mounted);
        me.taskContextMenuInstance = null
    }

    /**
     * @summary Marks rendered task rows as native context-menu targets while the task context menu is enabled.
     * @param {Neo.data.Model|Object|null} record
     * @returns {String[]}
     * @protected
     */
    getRowClass(record) {
        return this.taskContextMenu !== false && record ? ['neo-gantt-task-context-target'] : []
    }

    /**
     * @summary Indents a task under its preceding sibling, re-deriving both parents and cascading date changes.
     * @param {Neo.data.Model|String|Number} taskIdOrRecord
     * @param {Object}                       [meta={}]      Edit metadata (`source`, `cascade`)
     * @returns {Object} Receipt `{status: 'committed'|'refused', ...}`
     */
    indentTask(taskIdOrRecord, meta={}) {
        let me       = this,
            store    = me.store,
            mismatch = me.refuseScheduleMismatch();

        if (mismatch) {
            return mismatch
        }

        let record = me.resolveTaskRecord(taskIdOrRecord);

        if (!record) {
            return {status: 'refused', reason: 'unknown-task'}
        }

        let key       = store.getKey(record),
            oldParent = store.normalizeParentKey(record.parentId),
            siblings  = store.getRawChildren(oldParent),
            index     = siblings.findIndex(item => store.getKey(item) === key);

        if (index <= 0) {
            return {status: 'refused', reason: 'no-previous-sibling'}
        }

        let newParentKey  = store.getKey(siblings[index - 1]),
            ancestorDates = me.captureAncestorDates([oldParent, newParentKey]),
            moved;

        me.asTaskWrite(() => {
            moved = store.moveNode({nodeOrKey: record, targetParentId: newParentKey});

            if (moved) {
                let liveParent = store.get(newParentKey);
                if (liveParent && liveParent.collapsed !== false) {
                    store.expand(newParentKey)
                }
            }
        });

        if (!moved) {
            return {status: 'refused', reason: 'move-failed'}
        }

        let oldParentField = oldParent === 'root' ? null : oldParent,
            settled        = me.settleStructuralOperation({
                action  : 'indent',
                ancestorDates,
                meta,
                previous: {parentId: oldParentField},
                record  : moved,
                updates : {parentId: newParentKey}
            });

        return {
            status     : 'committed',
            oldParentId: oldParentField,
            parentId   : newParentKey,
            record     : moved,
            ...settled
        }
    }

    /**
     * @summary Generates a unique task key unused in the current store.
     * @returns {String}
     * @protected
     */
    nextGeneratedTaskId() {
        let me    = this,
            store = me.store,
            id;

        do {
            me._taskKeyCounter++;
            id = `task-${me._taskKeyCounter}`
        } while (store?.getRow(id));

        return id
    }

    /**
     * @summary Opens the task context menu when a timeline bar is right-clicked.
     * @param {Object} [data={}]
     * @protected
     */
    onBarContextMenu(data={}) {
        let me = this;

        if (me.taskContextMenu === false) {
            return
        }

        let {barNode} = me.extractBarTarget(data.path || data.targetPath || []),
            task      = me.resolveTaskRecord(barNode?.data?.eventId ?? data.target?.data?.eventId);

        if (!task) {
            return
        }

        me.openTaskContextMenu(task, {
            focusReturnId: barNode?.id || data.target?.id || null,
            synthetic    : data.clientX === 0 && data.clientY === 0 && data.button !== 2,
            x            : data.clientX,
            y            : data.clientY
        })
    }

    /**
     * @summary Handles `ContextMenu` and `Shift+F10` on a focused timeline bar.
     * @param {Object} [data={}]
     * @returns {Boolean} True when handled
     * @protected
     */
    onTaskContextMenuKeyDown(data={}) {
        let me     = this,
            invoke = data.key === 'ContextMenu' || (data.key === 'F10' && data.shiftKey);

        if (!invoke || me.taskContextMenu === false) {
            return false
        }

        let {barNode} = me.extractBarTarget(data.path || data.targetPath || []),
            task      = me.resolveTaskRecord(barNode?.data?.eventId ?? data.target?.data?.eventId);

        if (!task) {
            return false
        }

        let barId = barNode?.id || data.target?.id || me.findBarId(me.store.getKey(task));

        me.openTaskContextMenu(task, {
            focusReturnId: barId,
            keyboard     : true,
            targetId     : barId
        });

        return true
    }

    /**
     * @summary Opens the task context menu when a task row (locked or center track) is right-clicked.
     * @param {Object} [event={}]
     * @protected
     */
    onTaskRowContextMenu({data, record}={}) {
        let me   = this,
            path = data?.path || [];

        if (me.taskContextMenu === false || !record) {
            return
        }

        if (me.extractBarTarget(path).barNode || path.some(node => node.cls?.includes('neo-gantt-dependency-hit'))) {
            return
        }

        me.openTaskContextMenu(record, {
            synthetic: data?.clientX === 0 && data?.clientY === 0 && data?.button !== 2,
            x        : data?.clientX,
            y        : data?.clientY
        })
    }

    /**
     * @summary Opens the chart's task context menu for `taskIdOrRecord`.
     * @param {Neo.data.Model|String|Number} taskIdOrRecord
     * @param {Object}                       [options={}]   Forwarded to {@link Neo.gantt.TaskContextMenu#openFor}
     * @returns {Neo.gantt.TaskContextMenu|null}
     */
    openTaskContextMenu(taskIdOrRecord, options={}) {
        let me = this;

        if (me.taskContextMenu === false) {
            return null
        }

        let record = me.resolveTaskRecord(taskIdOrRecord);

        if (!record) {
            return null
        }

        if (me.barTooltipInstance?.activeTargetId || me.barTooltipInstance?.mounted) {
            me.barTooltipInstance.hide()
        }

        let menu = me.taskContextMenuInstance;

        if (!menu || menu.isDestroyed) {
            menu = me.taskContextMenuInstance = me.createTaskContextMenu()
        }

        return menu.openFor(record, options) ? menu : null
    }

    /**
     * @summary Outdents a task to its grandparent level immediately after its former parent.
     * @param {Neo.data.Model|String|Number} taskIdOrRecord
     * @param {Object}                       [meta={}]      Edit metadata (`source`, `cascade`)
     * @returns {Object} Receipt `{status: 'committed'|'refused', ...}`
     */
    outdentTask(taskIdOrRecord, meta={}) {
        let me       = this,
            store    = me.store,
            mismatch = me.refuseScheduleMismatch();

        if (mismatch) {
            return mismatch
        }

        let record = me.resolveTaskRecord(taskIdOrRecord);

        if (!record) {
            return {status: 'refused', reason: 'unknown-task'}
        }

        let oldParentKey = record.parentId;

        if (oldParentKey == null || oldParentKey === '' || oldParentKey === 'root') {
            return {status: 'refused', reason: 'already-root'}
        }

        let oldParent = store.getRow(oldParentKey);

        if (!oldParent) {
            return {status: 'refused', reason: 'unknown-parent'}
        }

        let grandParent      = store.normalizeParentKey(oldParent.parentId),
            grandParentField = grandParent === 'root' ? null : grandParent,
            ancestorDates    = me.captureAncestorDates([oldParentKey, grandParent]),
            moved;

        me.asTaskWrite(() => {
            moved = store.moveNode({nodeOrKey: record, options: {afterId: oldParentKey}, targetParentId: grandParent})
        });

        if (!moved) {
            return {status: 'refused', reason: 'move-failed'}
        }

        let settled = me.settleStructuralOperation({
            action  : 'outdent',
            ancestorDates,
            meta,
            previous: {parentId: oldParentKey},
            record  : moved,
            updates : {parentId: grandParentField}
        });

        return {
            status     : 'committed',
            oldParentId: oldParentKey,
            parentId   : grandParentField,
            record     : moved,
            ...settled
        }
    }

    /**
     * @summary Returns a refusal receipt when a bound schedule service no longer describes the chart's current stores.
     * @returns {Object|null}
     * @protected
     */
    refuseScheduleMismatch() {
        let me      = this,
            service = me.schedule;

        if (service && !me.usesService(service)) {
            return {status: 'refused', message: me.labels.refusedStoreMismatch}
        }

        return null
    }

    /**
     * @summary Registers main-thread `contextmenu` preventDefault exclusively for handled Gantt task targets.
     * @protected
     */
    registerTaskContextMenuPreventDefault() {
        let me = this;

        if (me.taskContextMenu !== false && me.windowId && Neo.main?.DomEvents?.registerPreventDefaultTargets) {
            Neo.main.DomEvents.registerPreventDefaultTargets({
                cls     : ['neo-gantt-task-context-target', 'neo-gantt-task-context-menu'],
                name    : 'contextmenu',
                windowId: me.windowId
            })
        }
    }

    /**
     * @summary Re-derives ancestors, cascades any moved ancestor dates, syncs overlays, and publishes `taskChange`.
     * @param {Object}         data
     * @param {String}         data.action
     * @param {Map}            data.ancestorDates
     * @param {Object}         data.meta
     * @param {Object}         data.previous
     * @param {Neo.data.Model} data.record
     * @param {Object}         data.updates
     * @returns {Object} `{updates, cascaded, cycles}`
     * @protected
     */
    settleStructuralOperation({action, ancestorDates, meta, previous, record, updates}) {
        let me            = this,
            store         = me.store,
            startField    = me.startDateField,
            endField      = me.endDateField,
            cycles        = [],
            cascadedByKey = new Map(),
            movedParents  = [];

        me.asTaskWrite(() => {
            if (store.rollupParents) {
                store.rollupParentTasks();

                for (let [strKey, prev] of ancestorDates.entries()) {
                    let parent = me.resolveTaskRecord(prev.key);
                    if (!parent) {
                        continue
                    }

                    let nextStart   = parent[startField],
                        nextEnd     = parent[endField],
                        nextStartMs = nextStart == null ? NaN : new Date(nextStart).getTime(),
                        nextEndMs   = nextEnd   == null ? NaN : new Date(nextEnd).getTime(),
                        pChanges    = {},
                        pPrevious   = {};

                    if (nextStartMs !== prev.startMs && Number.isFinite(nextStartMs)) {
                        pChanges[startField]  = nextStart instanceof Date ? nextStart : new Date(nextStartMs);
                        pPrevious[startField] = prev.startDate
                    }

                    if (nextEndMs !== prev.endMs && Number.isFinite(nextEndMs)) {
                        pChanges[endField]  = nextEnd instanceof Date ? nextEnd : new Date(nextEndMs);
                        pPrevious[endField] = prev.endDate
                    }

                    if (Object.keys(pChanges).length) {
                        let receipt = {
                            changes  : pChanges,
                            endDate  : nextEnd,
                            previous : pPrevious,
                            record   : parent,
                            startDate: nextStart
                        };
                        movedParents.push(receipt);
                        cascadedByKey.set(strKey, receipt)
                    }
                }

                if (movedParents.length && me.cascadeDependencies && meta.cascade !== false && me.dependencyStore) {
                    for (let entry of movedParents) {
                        let downstream = me.cascade.runDependencyCascade({cyclesOut: cycles, rootRecord: entry.record});

                        for (let item of downstream) {
                            let itemKey  = String(store.getKey(item.record)),
                                existing = cascadedByKey.get(itemKey);

                            if (existing) {
                                existing.changes   = {...existing.changes, ...item.changes};
                                existing.endDate   = item.endDate;
                                existing.startDate = item.startDate
                            } else {
                                cascadedByKey.set(itemKey, item)
                            }
                        }
                    }
                }
            }
        });

        let cascaded = [...cascadedByKey.values()];

        me.scheduleAnalysis?.invalidateSchedule();
        me.syncDependencyLayer();

        if (cycles.length > 0) {
            me.fire('dependencyCycle', {cycles, record})
        }

        let published = me.publishTaskChange({
            cascaded,
            cycles,
            meta: {action, ...meta},
            previous,
            record,
            span: [record[startField] ?? 0, record[endField] ?? 0],
            updates
        });

        me.taskContextMenuInstance?.refresh();

        return published
    }

    /**
     * @summary Synchronizes delegated context-menu listeners and preventDefault registration with {@link #taskContextMenu}.
     * @protected
     */
    syncTaskContextMenu() {
        let me = this;

        me.destroyTaskContextMenu();

        if (me.taskContextMenu === false) {
            return
        }

        me.registerTaskContextMenuPreventDefault();

        me.addDomListeners({contextmenu: me.onBarContextMenu, delegate: '.neo-timeline-bar', scope: me});
        me.on({rowContextMenu: me.onTaskRowContextMenu, scope: me});
        me._taskContextMenuBound = true
    }
}

/**
 * Fires when a structural task operation's dependency cascade encounters one or more cycles, before `taskChange` publishes.
 * @event dependencyCycle
 * @param {Object}         data
 * @param {String[]}       data.cycles Identifiers of the dependency edges reported by the cascade
 * @param {Neo.data.Model} data.record The task whose operation started the cascade
 */

export default Neo.setupClass(TaskOperations);
