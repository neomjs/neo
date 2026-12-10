import Base       from '../../plugin/Base.mjs';
import VDomUpdate from '../../manager/VDomUpdate.mjs';

/**
 * @summary Animates the rows of a grid view across all bodies to their new positions after a sort or a filter.
 *
 * Attached once to {@link Neo.grid.View} instead of once per body, so start, center, and end regions share one
 * Step-1 hold flush and one Step-2 transition flush with no static sibling map and no replaced body methods.
 *
 * The rows are a fixed pool (`learn/guides/datahandling/PooledGridAnimation.md`), so this plugin follows records,
 * never rows. Before the View re-binds, it notes each displayed record's index. After the silent re-bind across
 * all bodies, every row shows its new record at that record's previous offset, and a record that was not displayed
 * starts transparent. One paint frame later, the rows move to their new offsets and fade in under
 * `neo-animate-rows-moving`. Scrolling (`isScrollingChange`) and the next store change settle the transition.
 *
 * With `contentSizedRows` the plugin stands aside: it removes `neo-animate-rows` from the View, warns once, and
 * lets the View handle store events directly.
 * @class Neo.grid.plugin.AnimateRows
 * @extends Neo.plugin.Base
 */
class AnimateRows extends Base {
    /**
     * Valid values for transitionEasing
     * @member {String[]} transitionEasings=['ease','ease-in','ease-out','ease-in-out','linear']
     * @protected
     * @static
     */
    static transitionEasings = ['ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear']

    static config = {
        /**
         * @member {String} className='Neo.grid.plugin.AnimateRows'
         * @protected
         */
        className: 'Neo.grid.plugin.AnimateRows',
        /**
         * @member {String} ntype='plugin-grid-animate-rows'
         * @protected
         */
        ntype: 'plugin-grid-animate-rows',
        /**
         * Time in ms for the background-color, opacity & transform transitions
         * @member {Number} transitionDuration_=500
         * @reactive
         */
        transitionDuration_: 500,
        /**
         * The easing used for fadeIn, fadeOut and position changes.
         * Valid values: 'ease','ease-in','ease-out','ease-in-out','linear'
         * @member {String} transitionEasing_='ease-out'
         * @reactive
         */
        transitionEasing_: 'ease-out'
    }

    /**
     * Counts store changes and settles, so a step scheduled for an older change leaves the rows alone.
     * @member {Number} #change=0
     */
    #change = 0
    /**
     * Rows held at their records' previous offsets awaiting Step 2.
     * @member {Map<Neo.grid.Row, Object>|null} #pending=null
     */
    #pending = null
    /**
     * The id of the setTimeout() call which ends the current transition.
     * @member {Number|null} transitionTimeoutId=null
     * @protected
     */
    transitionTimeoutId = null
    /**
     * Rows whose Step 2 target offsets were staged for a View update that has not landed yet.
     * @member {Map<Neo.grid.Row, Object>|null} #unlanded=null
     */
    #unlanded = null
    /**
     * @member {Boolean} #warned=false
     */
    #warned = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me      = this,
            {owner} = me;

        owner.on({
            isScrollingChange: me.onIsScrollingChange,
            rowGeometryChange: me.onRowGeometryChange,
            scope            : me
        });

        me.standAside()
    }

    /**
     * Triggered after the transitionDuration config got changed.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetTransitionDuration(value, oldValue) {
        this.owner.addStyle({'--neo-grid-animate-rows-transition-duration': value + 'ms'})
    }

    /**
     * Triggered after the transitionEasing config got changed.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTransitionEasing(value, oldValue) {
        this.owner.addStyle({'--neo-grid-animate-rows-transition-timing-function': value})
    }

    /**
     * Triggered before the transitionEasing config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetTransitionEasing(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'transitionEasing')
    }

    /**
     * @param {Object} args
     */
    destroy(...args) {
        let me      = this,
            {owner} = me;

        me.settle();

        if (!owner.isDestroyed) {
            owner.removeCls('neo-animate-rows');

            owner.un({
                isScrollingChange: me.onIsScrollingChange,
                rowGeometryChange: me.onRowGeometryChange,
                scope            : me
            });

            owner.addStyle({
                '--neo-grid-animate-rows-transition-duration'       : null,
                '--neo-grid-animate-rows-transition-timing-function': null
            })
        }

        super.destroy(...args)
    }

    /**
     * @summary Returns the current animation epoch counter (monotonically incremented on each move or settle).
     * @returns {Number}
     */
    getChangeId() {
        return this.#change
    }

    /**
     * @summary Intercepts `grid.View#onStoreFilter` to animate row reordering when not standing aside.
     * @param {Object} data
     * @returns {Boolean} True when this plugin handled the filter pass.
     */
    handleStoreFilter(data) {
        let me = this;

        me.settle();

        if (me.standAside()) {
            return false
        }

        me.updateView();
        return true
    }

    /**
     * @summary Intercepts `grid.View#onStoreLoad` on sorts to animate row reordering when not standing aside.
     * @param {Object}  data
     * @param {Boolean} [data.isSort]
     * @returns {Boolean} True when this plugin handled the sort pass.
     */
    handleStoreLoad(data) {
        let me = this;

        me.settle();

        if (me.standAside() || !data?.isSort) {
            return false
        }

        me.updateView();
        return true
    }

    /**
     * @summary Shows a row where Step 1 needs it: at its record's previous offset, or transparent when newly mounted.
     * @param {Neo.grid.Row}      row
     * @param {Number|undefined}  from The record's previous row index.
     * @protected
     */
    hold(row, from) {
        let {owner} = this,
            {style} = row.vdom;

        if (from === undefined) {
            style.opacity = 0
        } else {
            style.transform = row.getRowTransform(from * owner.rowHeight - owner.pageOffset)
        }
    }

    /**
     * @summary Re-applies Step 1 holds when a repaint or record mutation runs before Step 2 dispatches.
     */
    holdPending() {
        let me = this;

        me.#pending?.forEach(({from, record}, row) => {
            !row.isDestroyed && row.record === record && me.hold(row, from)
        })
    }

    /**
     * Scrolling recycles pooled rows through their transforms, which must not animate.
     * @param {Object}  data
     * @param {Boolean} data.value
     * @protected
     */
    onIsScrollingChange({value}) {
        value && this.settle()
    }

    /**
     * A switch to or from content-sized rows re-renders every row at the View's own offsets.
     * @protected
     */
    onRowGeometryChange() {
        this.settle();
        this.standAside()
    }

    /**
     * @summary Gives a row the opacity and offset that `Row#createVdom` gives it, in either row mode.
     * @param {Neo.grid.Row} row
     * @protected
     */
    place(row) {
        let {rowIndex, vdom} = row;

        vdom.style.opacity   = null;
        vdom.style.transform = row.getRowTransform(this.owner.getRowOffset(rowIndex))
    }

    /**
     * @summary Awaits Step 1 settlement and one browser paint frame, then dispatches one View-level Step 2 flight.
     * @param {Object}                    data
     * @param {Number}                    data.change Generation counter for this animated move
     * @param {Map<Neo.grid.Row, Object>} data.moved  Rows participating in the move with their record snapshots
     * @param {Promise<Object>}           data.step1  Promise settling once Step 1 transforms land
     * @returns {Promise<void>}
     * @protected
     */
    async runStep2({change, moved, step1}) {
        let me      = this,
            {owner} = me;

        try {
            await step1
        } catch (reason) {
            change === me.#change && !me.isDestroyed && me.settle();
            reason !== Neo.isDestroyed && console.error('grid.plugin.AnimateRows: the first step failed', reason);
            return
        }

        if (me.isDestroyed || owner.isDestroyed || change !== me.#change) {
            return
        }

        let framed = await me.waitForPaintFrame();

        if (me.isDestroyed || owner.isDestroyed || change !== me.#change) {
            return
        }

        if (!framed) {
            me.settle();
            return
        }

        me.#pending  = null;
        me.#unlanded = moved;

        moved.forEach(({record}, row) => {
            !row.isDestroyed && row.record === record && me.place(row)
        });

        // View (1) -> Body (2) -> Row (3) carries view cls and all bodies' row transform/opacity in one batch
        owner.silentVdomUpdate = true;
        owner.addCls('neo-animate-rows-moving');
        owner.silentVdomUpdate = false;

        owner.denseUpdate = true;
        owner.updateDepth = owner.updateDepth === -1 ? -1 : Math.max(owner.updateDepth || 1, 3);

        owner.promiseUpdate().then(() => {
            if (change === me.#change) {
                me.#unlanded = null
            }
        }, reason => {
            !me.isDestroyed && change === me.#change && me.settle();
            reason !== Neo.isDestroyed && console.error('grid.plugin.AnimateRows: the second step failed', reason)
        });

        me.transitionTimeoutId = setTimeout(() => {
            change === me.#change && me.settle()
        }, me.transitionDuration)
    }

    /**
     * @summary Ends any transition and puts every displaced row across all bodies back at its own offset.
     * @protected
     */
    settle() {
        let me      = this,
            {owner} = me,
            pending = me.#pending || me.#unlanded;

        me.#change++;
        me.#pending  = null;
        me.#unlanded = null;

        clearTimeout(me.transitionTimeoutId);
        me.transitionTimeoutId = null;

        if (owner.isDestroyed) {
            return
        }

        if (pending) {
            pending.forEach(({record}, row) => {
                !row.isDestroyed && row.record === record && me.place(row)
            });

            owner.denseUpdate = true;
            owner.updateDepth = owner.updateDepth === -1 ? -1 : Math.max(owner.updateDepth || 1, 3)
        }

        if (owner.cls.includes('neo-animate-rows-moving')) {
            owner.removeCls('neo-animate-rows-moving')
        } else if (pending) {
            owner.update()
        }
    }

    /**
     * Content-sized rows have no fixed-height positions to animate to. In that mode the plugin removes
     * `neo-animate-rows` from the View and warns once.
     * @returns {Boolean} True if the plugin stands aside.
     * @protected
     */
    standAside() {
        let me           = this,
            {owner}      = me,
            contentSized = !!owner.rowGeometry;

        owner[contentSized ? 'removeCls' : 'addCls']('neo-animate-rows');

        if (contentSized && !me.#warned) {
            me.#warned = true;
            console.warn('grid.plugin.AnimateRows: animatedRowSorting is ignored with contentSizedRows', owner.id)
        }

        return contentSized
    }

    /**
     * @summary Re-binds all bodies' pooled rows silently, holds moved records at their previous offsets in one
     * View Step-1 flight, then transitions them in one View Step-2 flight.
     * @protected
     */
    updateView() {
        let me       = this,
            {owner}  = me,
            change   = me.#change,
            moved    = new Map(),
            previous = new Map();

        if (!owner.store || owner.store.isLoading || owner.availableRows < 1) {
            return
        }

        for (let body of owner.bodies) {
            body.items.forEach(row => {
                row.record && previous.set(owner.getRecordId(row.record), row.rowIndex)
            });

            if (previous.size > 0) {
                break
            }
        }

        owner.renderBodies({updatePages: true});

        for (let body of owner.bodies) {
            body.items.forEach(row => {
                if (row.record) {
                    let from = previous.get(owner.getRecordId(row.record));

                    if (from !== row.rowIndex) {
                        me.hold(row, from);
                        moved.set(row, {from, record: row.record})
                    }
                }
            })
        }

        if (moved.size < 1) {
            owner.flushWindow();
            return
        }

        me.#pending = moved;

        let step1;

        if (owner.isVdomUpdating) {
            owner.prepareWindowFlush();
            step1 = new Promise(resolve => {
                VDomUpdate.registerPostUpdate(owner.id, owner.id, resolve)
            })
        } else {
            step1 = owner.flushWindow(true)
        }

        me.runStep2({change, moved, step1})
    }

    /**
     * @summary Waits for one browser animation frame so Step 1's held row transforms commit before Step 2 arrives.
     * @returns {Promise<Boolean>}
     * @protected
     */
    async waitForPaintFrame() {
        let {owner} = this,
            fn      = Neo.main?.DomAccess?.waitForNextFrame;

        if (typeof fn !== 'function') {
            return false
        }

        try {
            return await fn.call(Neo.main.DomAccess, {windowId: owner.windowId})
        } catch {
            return false
        }
    }
}

export default Neo.setupClass(AnimateRows);
