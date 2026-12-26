import MenuList from '../menu/List.mjs';

/**
 * @summary Floating task command menu for {@link Neo.gantt.Container}.
 * @description Opens on a task bar or task row via pointer right-click or keyboard (`ContextMenu` / `Shift+F10`),
 * projects context-aware task operations whose strings come from {@link Neo.gantt.Container#labels}, disables
 * inapplicable operations, and restores keyboard focus to the invoking task bar on close.
 * @class Neo.gantt.TaskContextMenu
 * @extends Neo.menu.List
 */
class TaskContextMenu extends MenuList {
    /**
     * Built-in task commands ordered by weight. Subclasses can extend this map; instances customize via {@link #actions}.
     * @member {Object} defaultActions
     * @static
     */
    static defaultActions = {
        addTask        : {weight: 10, labelKey: 'addTask',            handler: 'onAddTask'},
        addSubtask     : {weight: 20, labelKey: 'addSubtask',         handler: 'onAddSubtask'},
        indent         : {weight: 30, labelKey: 'indentTask',         handler: 'onIndentTask'},
        outdent        : {weight: 40, labelKey: 'outdentTask',        handler: 'onOutdentTask'},
        toggleMilestone: {weight: 50, labelKey: 'convertToMilestone', handler: 'onToggleMilestone'},
        dependencies   : {weight: 55},
        deleteTask     : {weight: 60, labelKey: 'deleteTask',         handler: 'onDeleteTask', separatorBefore: true}
    }

    static config = {
        /**
         * @member {String} className='Neo.gantt.TaskContextMenu'
         * @protected
         */
        className: 'Neo.gantt.TaskContextMenu',
        /**
         * @member {String} ntype='gantt-task-context-menu'
         * @protected
         */
        ntype: 'gantt-task-context-menu',
        /**
         * Keyed overrides over {@link #defaultActions}. A `null` entry removes a command; custom entries accept
         * `text`, `labelKey`, `weight`, `iconCls`, `disabled` (boolean or predicate), `separatorBefore`, and a
         * `handler` invoked with `{gantt, menu, record, task}`.
         * @member {Object|null} actions_=null
         * @reactive
         */
        actions_: null,
        /**
         * @member {String[]} cls=['neo-gantt-task-context-menu']
         */
        cls: ['neo-gantt-task-context-menu'],
        /**
         * @member {String} displayField='text'
         */
        displayField: 'text',
        /**
         * @member {Boolean} floating=true
         */
        floating: true,
        /**
         * Owning Gantt chart.
         * @member {Neo.gantt.Container|null} gantt=null
         */
        gantt: null,
        /**
         * @member {Boolean} hidden=true
         */
        hidden: true,
        /**
         * @member {Boolean} keepFocusIndex=true
         */
        keepFocusIndex: true,
        /**
         * @member {Boolean} useInternalId=false
         */
        useInternalId: false
    }

    /**
     * Live task invocation context for the current menu opening.
     * @member {Object|null} invocation=null
     * @protected
     */
    invocation = null
    /**
     * Monotonic opening counter distinguishing DOM row ids across invocations.
     * @member {Number} opening=0
     * @protected
     */
    opening = 0

    /**
     * @summary Reprojects an open menu when action overrides change.
     * @protected
     */
    afterSetActions() {
        this.refresh()
    }

    /**
     * @summary Clears the live invocation once the menu unmounts.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (!value) {
            this.invocation = null
        }
    }

    /**
     * @summary Closes the menu for a command and returns focus to the invoking task once the command has run.
     * @param {Object}   ctx       Live invocation the menu was opened for
     * @param {Function} operation The command's own work, run after the menu is gone
     * @protected
     */
    closeForCommand(ctx, operation) {
        let me                       = this,
            gantt                    = me.gantt,
            focused                  = me.containsFocus || ctx.keyboard,
            {focusReturnId, taskKey} = ctx,
            modality                 = ctx.keyboard ? 'keyboard' : undefined;

        // Clear invocation before unmount so revertFocusOnDeparture does not race the operation's DOM update
        me.invocation = null;
        me.unmount();

        operation();

        if (focused && focusReturnId) {
            me.restoreTaskFocus({focusReturnId, gantt, modality, restoreFrom: me.id, taskKey})
        }
    }

    /**
     * @summary Projects one action descriptor into menu record(s) for the active task invocation.
     * @param {Object} action Merged action descriptor including `key`
     * @param {Object} ctx    Live invocation accepted by {@link #isCurrent}
     * @returns {Object[]}
     * @protected
     */
    createActionItems(action, ctx) {
        let me                                                                 = this,
            gantt                                                              = me.gantt,
            {task}                                                             = ctx,
            {disabled, handler, iconCls, key, labelKey, separatorBefore, text} = action,
            id                                                                 = `${me.opening}-action-${key}`,
            labels                                                             = gantt?.labels || {},
            dependencyItems,
            isDisabled;

        if (key === 'dependencies' && !handler) {
            dependencyItems = me.createDependencyItems(ctx);

            if (!dependencyItems.length) {
                return []
            }
        }

        if (typeof disabled === 'function') {
            isDisabled = Boolean(disabled({gantt, menu: me, task}))
        } else if (disabled !== undefined) {
            isDisabled = Boolean(disabled)
        } else if (key === 'indent') {
            isDisabled = !gantt.canIndentTask(task)
        } else if (key === 'outdent') {
            isDisabled = !gantt.canOutdentTask(task)
        } else if (key === 'toggleMilestone') {
            isDisabled = !gantt.canConvertToMilestone(task)
        } else {
            isDisabled = false
        }

        let resolvedText = text;

        if (resolvedText == null) {
            if (key === 'toggleMilestone') {
                resolvedText = task.milestone ? labels.convertToTask : labels.convertToMilestone
            } else if (key === 'dependencies' && dependencyItems) {
                resolvedText = labelKey ? labels[labelKey] : String(labels.dependencyList ?? '').replace('{count}', dependencyItems.length)
            } else if (labelKey) {
                resolvedText = labels[labelKey]
            }
        }

        let row = {
            disabled: isDisabled,
            iconCls,
            id,
            text    : resolvedText ?? key
        };

        if (dependencyItems) {
            row.items = dependencyItems
        } else {
            row.handler = record => {
                if (!me.isCurrent(ctx) || me.store.get(id) !== record) {
                    return
                }

                me.closeForCommand(ctx, () => me.callback(handler, me, [{gantt, menu: me, record, task}]))
            }
        }

        return separatorBefore
            ? [{id: `${me.opening}-sep-${key}`, separator: true}, row]
            : [row]
    }

    /**
     * @summary Projects one link into a menu row whose submenu selects or removes exactly that record.
     * @param {Object}                   data
     * @param {Object}                   data.ctx   Live task invocation accepted by {@link #isCurrent}
     * @param {Neo.gantt.DependencyModel} data.edge  The link record
     * @param {Number}                   data.index Position in the relationship list, keeping row ids unique
     * @returns {Object} A menu record carrying its own `items`
     * @protected
     */
    createDependencyItem({ctx, edge, index}) {
        let me        = this,
            gantt     = me.gantt,
            labels    = gantt?.labels || {},
            from      = gantt?.resolveTaskRecord(edge.fromId),
            to        = gantt?.resolveTaskRecord(edge.toId),
            direction = String(edge.toId) === String(ctx.taskKey) ? 'dependencyIncoming' : 'dependencyOutgoing',
            lag       = gantt?.dependencyLayer?.formatLag(edge.lag, edge.lagUnit) || '',
            template  = lag ? labels.dependencySummary : labels.dependencySummaryNoLag,
            type      = String(edge.type || 'FS').toUpperCase(),
            values    = {
                direction: labels[direction],
                from     : from?.[gantt?.titleField] ?? String(edge.fromId),
                lag,
                to       : to?.[gantt?.titleField] ?? String(edge.toId),
                type     : labels[`dependencyType${type}`] || type
            },
            id        = `${me.opening}-dependency-${index}`,
            command   = name => () => me.runDependencyCommand({command: name, ctx, edge});

        return {
            id,
            text : String(template ?? '').replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match),
            items: [{
                id     : `${id}-select`,
                handler: command('select'),
                text   : labels.selectDependency
            }, {
                disabled: !gantt?.canLinkTasks(from, to),
                id      : `${id}-remove`,
                handler : command('remove'),
                text    : labels.removeDependency
            }]
        }
    }

    /**
     * @summary Builds the link rows for the invoking task from both link directions.
     * @param {Object} ctx Live task invocation
     * @returns {Object[]} One submenu row per link, empty without links
     * @protected
     */
    createDependencyItems(ctx) {
        let me      = this,
            gantt   = me.gantt,
            taskKey = ctx.taskKey,
            store   = gantt?.dependencyStore,
            edges   = store ? [...new Set([...store.getPredecessors(taskKey), ...store.getSuccessors(taskKey)])] : [];

        if (!edges.length) {
            return []
        }

        // Before a command can speak: a live region that arrives together with its first sentence is often skipped
        gantt?.ensureKeyboardLinkStatus?.();

        return edges.map((edge, index) => me.createDependencyItem({ctx, edge, index}))
    }

    /**
     * @summary Merges class defaults with instance overrides and builds ordered menu records.
     * @param {Object} ctx Live invocation
     * @returns {Object[]}
     * @protected
     */
    getActionItems(ctx) {
        let me        = this,
            defaults  = me.constructor.defaultActions,
            overrides = me.actions || {},
            keys      = new Set([...Object.keys(defaults), ...Object.keys(overrides)]),
            rawItems  = [...keys]
                .filter(key => overrides[key] === undefined ? defaults[key] : overrides[key])
                .map(key => ({...defaults[key], ...overrides[key], key}))
                .sort((a, b) => (a.weight ?? 0) - (b.weight ?? 0))
                .flatMap(action => me.createActionItems(action, ctx)),
            items     = [];

        for (let item of rawItems) {
            if (item.separator && (!items.length || items[items.length - 1].separator)) {
                continue
            }
            items.push(item)
        }

        if (items.length && items[items.length - 1].separator) {
            items.pop()
        }

        return items
    }

    /**
     * @summary Verifies that `ctx` still belongs to the active opening, chart, store, and live task.
     * @param {Object|null} ctx
     * @returns {Boolean}
     * @protected
     */
    isCurrent(ctx) {
        let gantt = this.gantt;

        return Boolean(
            ctx &&
            this.invocation === ctx &&
            gantt &&
            !gantt.isDestroyed &&
            gantt.store === ctx.store &&
            gantt.resolveTaskRecord(ctx.taskKey)
        )
    }

    /**
     * @summary Adds a subtask under the active task.
     * @param {Object} ctx
     * @protected
     */
    onAddSubtask({gantt, task}) {
        gantt.addTask({parentId: gantt.store.getKey(task)}, {source: 'contextMenu'})
    }

    /**
     * @summary Adds a sibling task immediately after the active task.
     * @param {Object} ctx
     * @protected
     */
    onAddTask({gantt, task}) {
        gantt.addTask({afterId: gantt.store.getKey(task), parentId: task.parentId ?? null}, {source: 'contextMenu'})
    }

    /**
     * @summary Deletes the active task subtree and its links.
     * @param {Object} ctx
     * @protected
     */
    onDeleteTask({gantt, task}) {
        gantt.deleteTask(task, {source: 'contextMenu'})
    }

    /**
     * @summary Indents the active task under its preceding sibling.
     * @param {Object} ctx
     * @protected
     */
    onIndentTask({gantt, task}) {
        gantt.indentTask(task, {source: 'contextMenu'})
    }

    /**
     * @summary Outdents the active task to its grandparent level after its former parent.
     * @param {Object} ctx
     * @protected
     */
    onOutdentTask({gantt, task}) {
        gantt.outdentTask(task, {source: 'contextMenu'})
    }

    /**
     * @summary Toggles the active leaf task between a regular task and a milestone.
     * @param {Object} ctx
     * @protected
     */
    onToggleMilestone({gantt, task}) {
        gantt.convertTaskToMilestone({meta: {source: 'contextMenu'}, milestone: !task.milestone, taskIdOrRecord: task})
    }

    /**
     * @summary Opens or repositions the menu for `task` at pointer coordinates or anchored to a bar id.
     * @param {Neo.data.Model|String|Number} task                 Task record or key
     * @param {Object}                       [options={}]         Alignment and focus options
     * @param {String|null}                  [options.focusReturnId] DOM node id to return focus to on close
     * @param {Boolean}                      [options.keyboard=false] True when opened from the keyboard
     * @param {Boolean}                      [options.synthetic=false] True for browser-synthesized 0,0 contextmenu events
     * @param {String|null}                  [options.targetId]   DOM node id to align to (keyboard invocation)
     * @param {Number}                       [options.x]          Pointer clientX coordinate
     * @param {Number}                       [options.y]          Pointer clientY coordinate
     * @returns {Boolean} True when opened
     */
    openFor(task, options={}) {
        let me     = this,
            gantt  = me.gantt,
            record = gantt?.resolveTaskRecord(task);

        if (!record) {
            return false
        }

        let taskKey = gantt.store.getKey(record);

        if (!me.hidden && me.invocation?.taskKey === taskKey && options.synthetic) {
            return true
        }

        me.destroySubMenus();
        me.opening++;

        me.invocation = {
            focusReturnId: options.focusReturnId || options.targetId || null,
            keyboard     : Boolean(options.keyboard),
            store        : gantt.store,
            task         : record,
            taskKey
        };

        let align = options.targetId
            ? {
                axisLock   : true,
                constrainTo: 'document.body',
                edgeAlign  : 't0-b0',
                target     : options.targetId
            }
            : {
                axisLock   : true,
                constrainTo: 'document.body',
                edgeAlign  : 't0-b0',
                target     : {x: options.x ?? 0, y: options.y ?? 0, width: 0, height: 0}
            };

        me.set({
            align,
            dir  : gantt.dir,
            theme: gantt.getTheme()
        });

        me.changeVdomRootKey('aria-label', String(record[gantt.titleField] ?? taskKey));
        me.refresh();

        if (me.hidden) {
            me.hidden = false
        } else {
            me.alignTo()
        }

        return true
    }

    /**
     * @summary Rebuilds menu rows for the active task or closes if the task left the store.
     */
    refresh() {
        let me  = this,
            ctx = me.invocation;

        if (!ctx) {
            return
        }

        if (!me.isCurrent(ctx)) {
            me.unmount();
            return
        }

        me.store.data = me.getActionItems(ctx)
    }

    /**
     * @summary Restores keyboard focus to the task's bar id, falling back gracefully if the task was deleted.
     * @param {Object}              data
     * @param {String|null}         data.focusReturnId DOM node id to fall back to when still present
     * @param {Neo.gantt.Container} data.gantt         Target Gantt chart
     * @param {String}              [data.modality]    Optional input modality (`'keyboard'` | `'pointer'`)
     * @param {String}              data.restoreFrom   Departing menu id guarding against stolen focus
     * @param {String|Number|null}  data.taskKey       Store key of the active task
     * @protected
     */
    restoreTaskFocus({focusReturnId, gantt, modality, restoreFrom, taskKey}) {
        if (!gantt || gantt.isDestroyed) {
            return
        }

        let targetId = taskKey != null ? gantt.findBarId?.(taskKey) : null;

        if (!targetId && focusReturnId) {
            let exists = taskKey == null || Boolean(gantt.resolveTaskRecord?.(taskKey));

            if (exists) {
                targetId = focusReturnId
            } else {
                let firstRecord = gantt.store?.getAt(0),
                    firstKey    = firstRecord ? gantt.store.getKey(firstRecord) : null;

                targetId = (firstKey != null && gantt.findBarId?.(firstKey)) || gantt.id
            }
        }

        if (targetId) {
            gantt.focus({id: targetId, modality, preventScroll: true, restoreFrom})
        }
    }

    /**
     * @summary Returns focus to the invoking bar node when the menu closes while holding focus (e.g. Escape).
     * @protected
     */
    revertFocusOnDeparture() {
        let me  = this,
            ctx = me.invocation;

        if (me.containsFocus && ctx?.focusReturnId && me.gantt && !me.gantt.isDestroyed) {
            me.restoreTaskFocus({
                focusReturnId: ctx.focusReturnId,
                gantt        : me.gantt,
                modality     : ctx.keyboard ? 'keyboard' : undefined,
                restoreFrom  : me.id,
                taskKey      : ctx.taskKey
            });
            return
        }

        super.revertFocusOnDeparture()
    }

    /**
     * @summary Applies a relationship command to the record it was projected from, announces the result, and
     * closes the menu, returning focus to the invoking task.
     * @param {Object}                   data
     * @param {String}                   data.command `'select'` or `'remove'`
     * @param {Object}                   data.ctx     The invocation the row was projected for
     * @param {Neo.gantt.DependencyModel} data.edge    The link record the row was projected from
     * @protected
     */
    runDependencyCommand({command, ctx, edge}) {
        let me      = this,
            gantt   = me.gantt,
            store   = gantt?.dependencyStore,
            key     = store?.getKey(edge),
            current = store?.get(key),
            from    = current && gantt.resolveTaskRecord(current.fromId),
            to      = current && gantt.resolveTaskRecord(current.toId),
            titles  = {
                from: from?.[gantt.titleField] ?? String(current?.fromId ?? edge.fromId),
                to  : to?.[gantt.titleField] ?? String(current?.toId ?? edge.toId)
            },
            labels  = gantt?.labels || {},
            text;

        // A record removed or replaced under its key while the menu was open is not the one the row named
        if (!me.isCurrent(ctx) || !current || current !== edge) {
            text = labels.dependencyStale
        } else if (command === 'select') {
            gantt.selectedDependencyIds = [key];
            text = String(labels.dependencySelected ?? '').replace(/\{(from|to)\}/g, (match, end) => titles[end])
        } else {
            let result = gantt.unlinkTasks(current);

            text = result?.status === 'committed'
                ? String(labels.dependencyRemoved ?? '').replace(/\{(from|to)\}/g, (match, end) => titles[end])
                : result?.message || (result?.reason === 'unknown-link' ? labels.dependencyStale : labels.dependencyRemoveRefused)
        }

        me.closeForCommand(ctx, () => gantt?.announceLinkStatus?.(text))
    }
}

export default Neo.setupClass(TaskContextMenu);
