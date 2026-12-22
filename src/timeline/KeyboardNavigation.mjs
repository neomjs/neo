import BarEditMenu from './BarEditMenu.mjs';
import Base        from '../core/Base.mjs';

/**
 * @summary Record-based keyboard focus for Scheduler and Gantt timeline bars.
 * @description The grid View remains the tab stop and owner of row selection. Enter moves into its timeline;
 * arrows navigate logical bars, including bars outside the rendered window, without editing their records.
 * Escape returns to the View so ordinary grid and tree navigation remains available.
 * @class Neo.timeline.KeyboardNavigation
 * @extends Neo.core.Base
 */
class KeyboardNavigation extends Base {
    static config = {
        /**
         * @member {String} className='Neo.timeline.KeyboardNavigation'
         * @protected
         */
        className: 'Neo.timeline.KeyboardNavigation',
        /**
         * @member {Neo.scheduler.Container|null} owner=null
         */
        owner: null
    }

    /** @member {Neo.timeline.BarEditMenu|null} editMenu=null */
    editMenu = null

    #generation = 0
    #cancelProjection = null

    /**
     * @summary Invalidates a waiting scroll/focus transition when the user has left its navigation context.
     */
    cancelPending() {
        this.#generation++;
        this.#cancelProjection?.()
    }

    /**
     * @summary Disposes the floating edit surface when its owning policy or window changes.
     * @param {Boolean} [destroy=false]
     */
    closeEditMenu(destroy=false) {
        let menu = this.editMenu;

        if (menu) {
            if (destroy) {
                menu.destroy();
                this.editMenu = null
            } else {
                menu.unmount()
            }
        }
    }

    /**
     * @summary Invalidates any projection wait before disposing the owned navigation helper.
     */
    destroy() {
        let me = this;

        me.#generation++;
        me.#cancelProjection?.();
        me.closeEditMenu(true);
        super.destroy()
    }

    /**
     * @summary Moves from the View into the selected row's timeline, or the next row with bars.
     * @param {String} fromId
     * @returns {Promise|undefined}
     */
    enter(fromId) {
        let me      = this,
            {view}  = me.owner,
            {store} = view,
            start   = Math.max(0, store.indexOf(view.selectedRecords[0]));

        for (let offset = 0; offset < store.count; offset++) {
            let record = store.getAt((start + offset) % store.count),
                bars   = me.getBars(record);

            if (bars.length) return me.focusBar({record, bar: bars[0], fromId})
        }
    }

    /**
     * @summary Waits for the exact logical row and bar to be projected before moving focus. A newer
     * navigation, replacement of the row store or owner destruction invalidates the pending request.
     * @param {Object} data
     * @param {Neo.data.Model} data.record
     * @param {Object} data.bar
     * @param {String} data.fromId
     * @returns {Promise<String|null>}
     */
    async focusBar({record, bar, fromId}) {
        let me                     = this,
            {owner}                = me,
            {view, timelineColumn} = owner,
            {store}                = view,
            eventStore             = owner.getTimelineRecordStore(),
            generation             = ++me.#generation,
            valid                  = () => !me.isDestroyed && !owner.isDestroyed && generation === me.#generation &&
                view.store === store && owner.getTimelineRecordStore() === eventStore &&
                owner.resolveEventRecord(bar.bar) === bar.bar &&
                owner.timelineColumn === timelineColumn && store.indexOf(record) !== -1,
            find = () => {
                let row = owner.body?.getRow(record);
                return row?.record === record ? timelineColumn.getBarNodeId(row.vdom, bar.barKey) : null
            },
            horizontallyVisible = () => {
                let start = Math.abs(timelineColumn.scrollLeft),
                    left  = timelineColumn.axisLeft + bar.left;

                return left + bar.width > start && left < start + timelineColumn.effectiveViewportWidth
            },
            rowOffset = () => {
                let index = store.indexOf(record);
                return view.rowGeometry?.offsetAt(index) ?? index * view.rowHeight
            },
            verticallyVisible = () => {
                let index  = store.indexOf(record),
                    top    = rowOffset(),
                    height = view.rowGeometry?.heightAt(index) ?? view.rowHeight;

                return top + height > view.scrollTop && top < view.scrollTop + view.availableHeight
            },
            focus = (id, expectedFocusId) => Neo.main.DomAccess.focus({
                id, expectedFocusId, modality: 'keyboard', preventScroll: true, windowId: owner.windowId
            }),
            ready = () => valid() && horizontallyVisible() && verticallyVisible() && find(),
            id = ready();

        me.#cancelProjection?.();

        if (!id) {
            // Moving focus to the stable entry before either scroll prevents a recycled row from
            // leaving focus on the document body. A user who tabs away wins the later focus compare.
            if (fromId !== view.id) {
                let receipt = await focus(view.id, fromId);

                if (!valid() || !receipt?.focused) return null;
                fromId = view.id
            }

            id = await new Promise(resolve => {
                let finished = false,
                    finish   = () => {
                        if (finished) return;
                        finished = true;
                        clearTimeout(timer);
                        cleanups.forEach(cleanup => cleanup());
                        if (me.#cancelProjection === finish) me.#cancelProjection = null;
                        resolve(ready() || null)
                    },
                    check = () => queueMicrotask(() => (!valid() || ready()) && finish()),
                    cleanups = [
                        me.observeConfig(view, 'scrollTop', check),
                        me.observeConfig(timelineColumn, 'scrollLeft', check)
                    ],
                    timer = setTimeout(finish, 1000);

                me.#cancelProjection = finish;

                if (!verticallyVisible()) view.scrollToOffset(rowOffset());
                if (!horizontallyVisible()) {
                    owner.scrollToDate(new Date(Math.max(bar.startDate.getTime(), owner.timeAxis.start.getTime()))).then(check, finish)
                }

                check()
            })
        }

        if (!valid() || !id) return null;
        await view.promiseUpdate();
        if (!valid() || ready() !== id) return null;

        let receipt = await focus(id, fromId);

        if (!valid() || !receipt?.focused) return null;

        let model    = view.rowSelectionModel,
            recordId = view.getRecordId(record);

        if (model && !model.isSelectedRow(recordId)) {
            model.selectRow(recordId);
            view.fire('select', {record});
            model.fireRowSelectionChange()
        }

        return id
    }

    /**
     * @summary Orders the bars of a single logical row, not just its horizontally projected window.
     * @param {Neo.data.Model} record
     * @returns {Object[]}
     */
    getBars(record) {
        let {timelineColumn, timeAxis} = this.owner;

        return timelineColumn && timeAxis
            ? timelineColumn.getRowBars(record, timeAxis.start, timeAxis.end).sort((a, b) =>
                a.left - b.left || a.lane - b.lane || String(a.barKey).localeCompare(String(b.barKey)))
            : []
    }

    /**
     * @summary Resolves the focused bar against its resource row as well as its event id.
     * @param {Object[]} path
     * @returns {Object|null}
     */
    getTarget(path) {
        let {owner}                 = this,
            {barNode}               = owner.extractBarTarget(path),
            {store, timelineColumn} = owner,
            resourceId              = barNode?.data?.resourceId,
            record                  = path.map(node => Neo.getComponent(node.id)?.record).find(row =>
                row && store.indexOf(row) !== -1 && String(timelineColumn.getResourceId(row)) === resourceId);

        if (!barNode || !record) return null;

        let bars  = this.getBars(record),
            index = bars.findIndex(bar => String(bar.barKey) === barNode.data.eventId);

        return index === -1 ? null : {record, bars, index}
    }

    /**
     * @summary Abandons pending timeline focus and returns to ordinary grid navigation.
     */
    leave() {
        this.cancelPending();
        this.owner.view.focus({modality: 'keyboard'})
    }

    /**
     * @summary Resolves horizontal chronological and vertical nearest-time navigation without changing records.
     * @param {Object} data
     * @returns {Promise|undefined}
     */
    async navigate(data) {
        let me         = this,
            {owner}    = me,
            {view}     = owner,
            {store}    = view,
            {barNode}  = owner.extractBarTarget(data.path || []),
            target     = me.getTarget(data.path || []),
            generation = ++me.#generation,
            key        = data.key;

        if (!target) return;

        let {bars, index, record} = target,
            source                = bars[index];

        if (key === 'ArrowLeft' || key === 'ArrowRight') {
            let rtl = owner.mounted && owner.windowId && Neo.main?.DomAccess?.getComputedStyle
                    ? await owner.syncRtlDirection()
                    : owner.isRtlDirection,
                next = bars[index + (key === 'ArrowRight' ? 1 : -1) * (rtl ? -1 : 1)];

            if (generation === me.#generation && next) return me.focusBar({record, bar: next, fromId: barNode.id});
            return
        }

        let step = key === 'ArrowDown' ? 1 : -1;

        for (let rowIndex = store.indexOf(record) + step; rowIndex >= 0 && rowIndex < store.count; rowIndex += step) {
            let nextRecord = store.getAt(rowIndex),
                nextBars   = me.getBars(nextRecord);

            if (nextBars.length) return me.focusBar({record: nextRecord, bar: me.nearest(source, nextBars), fromId: barNode.id})
        }
    }

    /**
     * @summary Chooses the nearest bar on a neighbouring row, preferring overlapping time spans.
     * @param {Object} source
     * @param {Object[]} bars
     * @returns {Object}
     */
    nearest(source, bars) {
        let center   = source.left + source.width / 2,
            distance = bar => Math.max(bar.left - center, center - bar.left - bar.width, 0);

        return bars.reduce((best, bar) => distance(bar) < distance(best) ? bar : best)
    }
    /**
     * @summary Opens the explicit snap-edit menu for the focused row without requiring a system shortcut.
     * @param {Object} data
     * @returns {Neo.timeline.BarEditMenu|undefined}
     */
    openEditMenu(data) {
        let me        = this,
            {owner}   = me,
            {barNode} = owner.extractBarTarget(data.path || []),
            target    = me.getTarget(data.path || []);

        if (!target || owner.editable || barNode?.data?.keyboardEditMenu !== 'true') return;

        let {record, bars, index} = target,
            event                 = bars[index].bar,
            menu                  = me.editMenu;

        if (!owner.canKeyboardStep(event)) return;

        me.cancelPending();

        if (!menu || menu.windowId !== owner.windowId) {
            me.closeEditMenu(true);
            menu = me.editMenu = Neo.create({
                module         : BarEditMenu,
                appName        : owner.appName,
                owner,
                parentComponent: owner,
                parentId       : 'document.body',
                theme          : owner.getTheme(),
                windowId       : owner.windowId,
                ...owner.barEditMenuConfig
            })
        }

        menu.openFor({
            column    : owner.timelineColumn,
            event,
            eventId   : barNode.data.eventId,
            eventStore: owner.getTimelineRecordStore(),
            row       : record,
            rowStore  : owner.view.store,
            targetId  : barNode.id,
            windowId  : owner.windowId
        });

        return menu
    }
}

export default Neo.setupClass(KeyboardNavigation);
