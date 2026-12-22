import Catalog  from '../localization/Catalog.mjs';
import MenuList from '../menu/List.mjs';

/**
 * @summary Explicit snap edits for timelines that permit keyboard changes but disable the draft editor.
 * @description Ordinary Enter or Space reaches the same guarded schedule writer as the optional Control
 * shortcuts, including on systems that intercept Control+Arrow before the browser sees it.
 * @class Neo.timeline.BarEditMenu
 * @extends Neo.menu.List
 */
class BarEditMenu extends MenuList {
    static i18n = {
        'neo.scheduler.keyboard.commands': {
            context: 'Accessible name for the snap edit command menu',
            default: 'Scheduling commands'
        },
        'neo.scheduler.keyboard.earlier': {
            context: 'Move a booking earlier by one snap interval',
            default: 'Move earlier'
        },
        'neo.scheduler.keyboard.later': {
            context: 'Move a booking later by one snap interval',
            default: 'Move later'
        },
        'neo.scheduler.keyboard.shorten': {
            context: 'Shorten a booking by one snap interval',
            default: 'Shorten'
        },
        'neo.scheduler.keyboard.lengthen': {
            context: 'Lengthen a booking by one snap interval',
            default: 'Lengthen'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.timeline.BarEditMenu'
         * @protected
         */
        className: 'Neo.timeline.BarEditMenu',
        /**
         * @member {String} displayField='text'
         */
        displayField: 'text',
        /**
         * @member {Boolean} floating=true
         */
        floating: true,
        /**
         * @member {Boolean} hidden=true
         */
        hidden: true,
        /**
         * @member {Neo.scheduler.Container|null} owner=null
         */
        owner: null,
        /**
         * @member {Boolean} useInternalId=false
         */
        useInternalId: false
    }

    /** @member {Object|null} invocation=null */
    invocation = null
    /** @member {Number} opening=0 */
    opening = 0

    /**
     * @summary Invalidates the opening after departure, including outside dismissal.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);
        if (!value) this.invocation = null
    }

    /**
     * @summary Applies one explicit command through the same validated writer as the immediate shortcuts.
     * @param {Object} data
     * @param {Object} data.ctx
     * @param {String} data.key
     * @param {Boolean} data.shiftKey
     */
    commit({ctx, key, shiftKey}) {
        let me      = this,
            {owner} = me;

        if (!me.isCurrent(ctx) || owner.editable || !owner.canKeyboardStep(ctx.event)) return;

        let focused = me.containsFocus;

        me.invocation = null;
        me.unmount();

        owner.applyBarKeyStep({eventId: ctx.eventId, isRtl: false, key, shiftKey});

        if (focused) me.restore(ctx)
    }

    /**
     * @summary Checks the exact live row, event and window before performing a command or returning focus.
     * @param {Object} ctx
     * @returns {Boolean}
     */
    isCurrent(ctx) {
        let {owner} = this;

        return Boolean(ctx && ctx === this.invocation && !owner.isDestroyed && owner.mounted &&
            owner.windowId === ctx.windowId && owner.view.store === ctx.rowStore &&
            owner.timelineColumn === ctx.column &&
            owner.getTimelineRecordStore() === ctx.eventStore &&
            ctx.rowStore.indexOf(ctx.row) !== -1 && owner.resolveEventRecord(ctx.eventId) === ctx.event &&
            owner.keyboardNavigation.getBars(ctx.row).some(bar => bar.bar === ctx.event && String(bar.barKey) === ctx.eventId))
    }

    /**
     * @summary Opens a chronological edit command menu tied to the exact focused resource and booking.
     * @param {Object} ctx
     */
    openFor(ctx) {
        let me      = this,
            {owner} = me;

        me.invocation = ctx;
        me.opening++;
        me.set({
            align: {axisLock: true, constrainTo: 'document.body', edgeAlign: 't0-b0', target: ctx.targetId},
            dir  : owner.dir,
            theme: owner.getTheme()
        });

        let commands = [
            ['earlier', 'ArrowLeft', false],
            ['later', 'ArrowRight', false]
        ];

        if (owner.resizableBars && !ctx.event.milestone) {
            commands.push(['shorten', 'ArrowLeft', true], ['lengthen', 'ArrowRight', true])
        }

        me.changeVdomRootKey('aria-label', me.t('neo.scheduler.keyboard.commands'));
        me.items = commands.map(([command, key, shiftKey]) => ({
            id     : me.opening + '-' + command,
            text   : me.t('neo.scheduler.keyboard.' + command),
            handler: () => me.commit({ctx, key, shiftKey})
        }));

        me.hidden = false
    }

    /**
     * @summary Returns focus to the same resource's projected bar, or the stable grid entry if it left view.
     * @param {Object} ctx
     */
    restore(ctx) {
        let {owner} = this;

        if (owner.isDestroyed || owner.windowId !== ctx.windowId) return;

        let row = owner.view.store === ctx.rowStore && owner.body?.getRow(ctx.row),
            id  = row?.record === ctx.row && owner.resolveEventRecord(ctx.eventId) === ctx.event
                ? owner.timelineColumn.getBarNodeId(row.vdom, ctx.eventId)
                : null;

        owner.focus({id: id || owner.view.id, modality: 'keyboard', preventScroll: true, restoreFrom: this.id})
    }

    /**
     * @summary Cancel or outside dismissal never commits a schedule change.
     */
    revertFocusOnDeparture() {
        let me = this;

        if (me.invocation && me.containsFocus) {
            me.restore(me.invocation);
            return
        }

        super.revertFocusOnDeparture()
    }
}

Catalog.registerDefaults(BarEditMenu.i18n, 'Neo.timeline.BarEditMenu');
export default Neo.setupClass(BarEditMenu);
