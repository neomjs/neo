import Component       from '../component/Base.mjs';
import DependencyLayer from './DependencyLayer.mjs';
import EventDragZone   from '../timeline/draggable/EventDragZone.mjs';
import VDom            from '../util/VDom.mjs';

/**
 * @summary Routes finish-terminal drops to the Gantt writer and preserves ordinary move and resize handling.
 * @class Neo.gantt.EventDragZone
 * @extends Neo.timeline.draggable.EventDragZone
 */
class GanttEventDragZone extends EventDragZone {
    static config = {
        /**
         * @member {String} className='Neo.gantt.EventDragZone'
         * @protected
         */
        className: 'Neo.gantt.EventDragZone',
        /**
         * The currently eligible link destination. A change reprojects the mounted timeline rows.
         * @member {Neo.data.Model|null} linkTarget_=null
         * @reactive
         */
        linkTarget_: null,
        /**
         * False lets the app worker position the preview, at its snapped timeline bounds.
         * @member {Boolean} moveInMainThread=false
         */
        moveInMainThread: false,
        /**
         * The task whose committed bar is behind a floating preview. A change reprojects the mounted timeline rows.
         * @member {Neo.data.Model|null} taskPreviewRecord_=null
         * @reactive
         */
        taskPreviewRecord_: null,
        /**
         * True shows a floating preview of the dragged task's bar. A link gesture switches it off while it runs.
         * @member {Boolean} useProxy=true
         */
        useProxy: true
    }

    /**
     * The listeners registered on the admission store, null without one.
     * @member {Object|null} #admissionListeners=null
     * @private
     */
    #admissionListeners = null
    /**
     * The dependency store whose changes invalidate the cached admission.
     * @member {Neo.data.Store|null} #admissionStore=null
     * @private
     */
    #admissionStore = null
    /**
     * False once the dependency graph changed after the refusal was cached.
     * @member {Boolean} #admissionValid=false
     * @private
     */
    #admissionValid = false
    /**
     * The refusal reason for the cached target, null when the link may be offered.
     * @member {String|null} #cachedRefusal=null
     * @private
     */
    #cachedRefusal = null
    /**
     * The target the cached refusal was computed for.
     * @member {Neo.data.Model|null} #cachedTarget=null
     * @private
     */
    #cachedTarget = null
    /**
     * The task under the pointer during a link gesture, before its admission is checked.
     * @member {Neo.data.Model|null} #candidateTarget=null
     * @private
     */
    #candidateTarget = null
    /**
     * The task store's mutation count the cached refusal was computed at when phases roll up, else null.
     * @member {Number|null} #hierarchyRevision=null
     * @private
     */
    #hierarchyRevision = null
    /**
     * The pointer data of the latest link move, kept to refresh the feedback when admission changes.
     * @member {Object|null} #lastLinkData=null
     * @private
     */
    #lastLinkData = null
    /**
     * Ends the observation of the owner's `dependencyStore` config that a link gesture starts.
     * @member {Function|null} #ownerAdmissionCleanup=null
     * @private
     */
    #ownerAdmissionCleanup = null

    /**
     * @summary Publishes a changed link target through the ordinary row projection.
     * @param {Neo.data.Model|null} value    Eligible destination or null
     * @param {Neo.data.Model|null} oldValue Previous destination
     * @protected
     */
    afterSetLinkTarget(value, oldValue) {
        oldValue !== undefined && this.refreshTimelineRows()
    }

    /**
     * @summary Marks only the committed task behind a live preview, reprojecting on gesture boundaries.
     * @param {Neo.data.Model|null} value    Dragged task or null after the gesture
     * @param {Neo.data.Model|null} oldValue Previous task
     * @protected
     */
    afterSetTaskPreviewRecord(value, oldValue) {
        oldValue !== undefined && this.refreshTimelineRows()
    }

    /**
     * @summary Clones the rendered bar's appearance and content without duplicating its interaction nodes.
     * @param {Object} source Rendered task bar VDOM.
     * @returns {Object} Non-interactive preview VDOM.
     */
    buildTaskPreview(source) {
        let preview = VDom.clone(source);
        preview.style = {...preview.style, insetInlineStart: '0px', left: null, top: '0px', width: '100%', height: '100%', position: 'relative'};
        preview.data = {...preview.data};
        delete preview.data.eventId;
        delete preview.role;
        delete preview.tabIndex;
        delete preview['aria-label'];
        preview.cn = preview.cn.filter(node => !node.cls?.includes('neo-timeline-bar-handle') &&
            !node.cls?.includes('neo-gantt-link-terminal'));
        return preview
    }

    /**
     * @summary Removes only this gesture's floating line on drop, cancel, failure, or teardown.
     */
    clearLinkPreview() {
        let me = this;

        me.#ownerAdmissionCleanup?.();
        me.#ownerAdmissionCleanup = null;
        if (me.#admissionStore && !me.#admissionStore.isDestroyed) me.#admissionStore.un(me.#admissionListeners);
        me.#admissionStore = me.#admissionListeners = me.#candidateTarget = me.#cachedTarget = null;
        me.#lastLinkData = null;
        me.#admissionValid = false;
        me.linkTarget = null;
        if (me.linkOrigin && !me.owner.isDestroyed) {
            me.owner.removeCls('neo-gantt-link-over');
            me.owner.removeCls('neo-gantt-link-drawing')
        }
        me.preview?.destroy(true);
        me.preview = me.linkSource = me.linkOrigin = null
    }

    /**
     * @summary Removes transient link feedback before destroying the gesture zone.
     * @param {...*} args Base destruction arguments.
     * @returns {void}
     */
    destroy(...args) {
        let me = this;

        me.clearLinkPreview();
        if (me.initialSnapshot || me.dragProxy) {
            if (me.owner?.cls) {
                super.dragEnd({cancelled: true})
            } else if (me.dragProxy) {
                me.destroyDragProxy();
                me.dragProxy = null
            }
        }
        me.taskPreviewRecord = null;
        super.destroy(...args)
    }

    /**
     * @summary Clears gesture feedback and commits an eligible link, or finishes a task move or resize.
     * @param {Object} [data={}] Final pointer data and cancellation flag.
     * @returns {void}
     */
    dragEnd(data={}) {
        let me     = this,
            source = me.linkSource;

        if (!source) {
            try {
                return super.dragEnd(data)
            } finally {
                me.taskPreviewRecord = null
            }
        }
        let target = !data.cancelled && me.dropTask(data);
        // The timeline writer must never see a link gesture as an event move.
        me.clearLinkPreview();
        me.pendingDrop = null;
        super.dragEnd(data);
        if (target && me.owner.resolveTaskRecord(source) && me.owner.resolveTaskRecord(target)) {
            me.owner.linkTasks({fromId: me.owner.store.getKey(source), toId: me.owner.store.getKey(target)})
        }
    }

    /**
     * @summary Moves the snapped task preview or the link line and highlights its eligible target.
     * @param {Object} [data={}] Current pointer and target path.
     * @returns {void}
     */
    dragMove(data={}) {
        let me = this;

        if (!me.linkSource) return super.dragMove(data);
        me.#candidateTarget = me.dropTask(data);
        me.#lastLinkData    = data;
        me.refreshLinkFeedback()
    }

    /**
     * @summary Starts a link gesture or a snapped task preview without changing the task record.
     * @param {Object} [data={}]  Pointer and path data.
     * @param {Object} [terminal] Finish terminal from the pointer path, if this is a link gesture.
     * @returns {Promise<void>}
     */
    async dragStart(data={}, terminal) {
        let me = this;

        terminal ??= me.getLinkTerminal(data.path || data.targetPath);
        me.linkSource = terminal && me.owner.canLinkTasks(me.eventRecord) &&
            me.owner.resolveTaskRecord(terminal.data.linkFrom) === me.eventRecord ? me.eventRecord : null;
        if (terminal && !me.linkSource) return;
        let useProxy = me.useProxy;
        if (me.linkSource) {
            me.useProxy = false;
            me.syncAdmissionStore();
            me.#ownerAdmissionCleanup = me.observeConfig(me.owner, 'dependencyStore', () => {
                me.syncAdmissionStore();
                me.refreshLinkFeedback()
            })
        } else if (useProxy) {
            if (me._emptyTrackSeed) {
                let seed  = me._emptyTrackSeed,
                    axis  = me.axis,
                    left  = axis.dateToOffset(seed.startDate),
                    width = Math.max(1, axis.dateToOffset(seed.endDate) - left),
                    title = String(me.eventRecord?.[me.owner.titleField] ?? '');
                me.dragProxyConfig = {
                    ...me.dragProxyConfig,
                    cls : ['neo-gantt', 'neo-gantt-task-proxy'],
                    vdom: me.buildTaskPreview({
                        cls  : ['neo-timeline-bar'],
                        style: {insetInlineStart: `${left}px`, width: `${width}px`},
                        data : {},
                        cn   : title ? [{cls: ['neo-timeline-bar-label'], text: title}] : []
                    })
                }
            } else {
                let row    = me.owner.body.items.find(item => item.record === me.eventRecord),
                    source = row && VDom.find(row.vdom, me.dragElement.id)?.vdom;
                if (!source) throw new Error('Gantt task preview requires the rendered bar');
                me.dragProxyConfig = {
                    ...me.dragProxyConfig,
                    cls : ['neo-gantt', 'neo-gantt-task-proxy'],
                    vdom: me.buildTaskPreview(source)
                }
            }
        }
        if (me.linkSource && terminal.rect) {
            me.owner.addCls('neo-gantt-link-drawing');
            let rect = terminal.rect;
            me.linkOrigin = {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
            me.preview = Neo.create(Component, {
                appName      : me.appName,
                autoInitVnode: true,
                autoMount    : true,
                cls          : ['neo-gantt-link-preview'],
                windowId     : me.windowId,
                vdom         : {'aria-hidden': 'true'}
            })
        }
        try {
            await super.dragStart(data);
            if (!me.linkSource && me.dragProxy) me.taskPreviewRecord = me.eventRecord
        } catch (error) {
            me.clearLinkPreview();
            if (me.owner?.cls) super.dragEnd({cancelled: true});
            me.taskPreviewRecord = null;
            throw error
        } finally {
            me.useProxy = useProxy
        }
    }

    /**
     * @summary Resolves a bar or pooled row only inside this Gantt's own grid.
     * @param {Object} data Pointer target path.
     * @returns {Neo.data.Model|null} The target task, if present.
     */
    dropTask(data) {
        let me      = this,
            {owner} = me,
            path    = data.targetPath || [],
            root    = path.find(node => node?.cls?.includes('neo-gantt'));

        if (root?.id !== owner.id) return null;

        let bar = owner.extractBarTarget(path).barNode;
        if (bar) return owner.resolveTaskRecord(bar.data?.eventId);
        let node = path.find(item => item?.cls?.includes('neo-grid-row')),
            row  = node?.id ? Neo.getComponent(node.id) : null;
        return row?.parent?.gridContainer === owner ? owner.resolveTaskRecord(row.record) : null
    }

    /**
     * @summary Positions the preview over the task row at its snapped timeline bounds.
     * @param {Object} next Candidate dates.
     * @param {Object} data Pointer data.
     * @returns {Object} Proxy position and size.
     */
    getDragProxyStyle(next, data) {
        let me     = this,
            style  = super.getDragProxyStyle(next, data),
            offset = parseFloat(style.left);

        if (me.eventRecord?.milestone && me.eventRecord.isLeaf !== false) {
            let half = me.owner?.dependencyLayer?.constructor?.milestoneHalfSize?.(me.owner?.rowHeight)
                    ?? DependencyLayer.milestoneHalfSize(me.owner?.rowHeight),
                size = half * 2,
                left = me.rtl ? me.trackOrigin - offset - half : me.trackOrigin + offset - half;

            return {
                ...style,
                height: `${size}px`,
                left  : `${left}px`,
                top   : `${me.dragElementRect.top}px`,
                width : `${size}px`
            }
        }

        let width = Math.max(me.owner.minBarWidthPx, parseFloat(style.width)),
            left  = me.rtl ? me.trackOrigin - offset - width : me.trackOrigin + offset;

        return {...style, left: `${left}px`, width: `${width}px`, top: `${me.dragElementRect.top}px`}
    }

    /**
     * @summary Finds a finish endpoint in the pointer path. A configured drag zone may provide its own terminal.
     * @param {Object[]} [path=[]] The pointer path, as vdom nodes
     * @returns {Object|undefined}
     * @protected
     */
    getLinkTerminal(path=[]) {
        return path.find(node => node?.cls?.includes('neo-gantt-link-terminal'))
    }

    /**
     * @summary Checks the configured policy and caches structural admission for the current target.
     * @param {Neo.data.Model|null} target Candidate destination.
     * @returns {Boolean} Whether the link can be offered by the native graph.
     */
    isEligibleLinkTarget(target) {
        let me      = this,
            {owner} = me;

        me.syncAdmissionStore();
        if (!target || owner.resolveTaskRecord(me.linkSource) !== me.linkSource ||
            owner.resolveTaskRecord(target) !== target ||
            !owner.canLinkTasks(me.linkSource, target) || !me.#admissionStore) return false;
        let tasks             = owner.store,
            hierarchyRevision = tasks?.rollupParents ? tasks.getCountMutations() : null;
        if (!me.#admissionValid || me.#cachedTarget !== target || hierarchyRevision !== me.#hierarchyRevision) {
            let input = {fromId: tasks.getKey(me.linkSource), toId: tasks.getKey(target)};
            me.#cachedRefusal = typeof me.#admissionStore.getFinishToStartRefusal === 'function'
                ? me.#admissionStore.getFinishToStartRefusal(input, tasks)
                : me.#admissionStore.constructor.getFinishToStartRefusal({input, store: me.#admissionStore, tasks});
            me.#hierarchyRevision = hierarchyRevision;
            me.#cachedTarget      = target;
            me.#admissionValid    = true
        }
        return !me.#cachedRefusal
    }

    /**
     * @summary Reconciles the target ring, chart state and line style against current link admission.
     * @returns {void}
     */
    refreshLinkFeedback() {
        let me     = this,
            target = me.#candidateTarget,
            origin = me.linkOrigin,
            data   = me.#lastLinkData;

        if (origin && me.preview && data) {
            let dx       = data.clientX - origin.x,
                dy       = data.clientY - origin.y,
                eligible = me.isEligibleLinkTarget(target);
            me.linkTarget = eligible ? target : null;
            if (me.owner.cls.includes('neo-gantt-link-over') !== eligible) {
                me.owner[eligible ? 'addCls' : 'removeCls']('neo-gantt-link-over')
            }
            me.preview.style = {
                borderTopStyle: eligible ? 'solid' : 'dashed',
                left          : origin.x + 'px',
                top           : origin.y + 'px',
                transform     : 'rotate(' + Math.atan2(dy, dx) + 'rad)',
                width         : Math.hypot(dx, dy) + 'px'
            }
        }
    }

    /**
     * @summary Reprojects the mounted timeline rows, so their link-target and preview-source classes follow the gesture.
     * @protected
     */
    refreshTimelineRows() {
        let {owner} = this;
        owner && !owner.isDestroyed && owner.timelineColumn?.refreshMountedRows()
    }

    /**
     * @summary Observes the current dependency store and invalidates cached admission on graph changes.
     * @returns {void}
     */
    syncAdmissionStore() {
        let me    = this,
            store = me.owner.dependencyStore;

        if (store === me.#admissionStore) return;
        if (me.#admissionStore && !me.#admissionStore.isDestroyed) me.#admissionStore.un(me.#admissionListeners);
        me.#admissionStore = store;
        me.#admissionValid = false;
        if (store) {
            let changed = () => {
                me.#admissionValid = false;
                me.refreshLinkFeedback()
            };
            me.#admissionListeners = {filter: changed, mutate: changed, recordChange: changed};
            store.on(me.#admissionListeners)
        } else {
            me.#admissionListeners = null
        }
    }
}

export default Neo.setupClass(GanttEventDragZone);
