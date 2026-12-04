import ComponentController  from '../../../src/controller/Component.mjs';
import ThreadModel          from './ThreadModel.mjs';
import ThreadStore          from './ThreadStore.mjs';
import WatchTimeline        from './WatchTimeline.mjs';
import {areas, now, relief} from './logbook.mjs';
import {declaredScheme}     from '../../../src/util/Theme.mjs';

/**
 * @summary Stands the watch: selects a thread, writes edits to its record, ties it, and hands the watch over.
 *
 * The thread store is the one record. Everything else on the desk is a projection the controller publishes from
 * it: the counts, the kept list, the timeline's events, and the selected thread's kicker, readings and log. The
 * watch is a state of the desk: stood at 03:12, or handed over and read by the relief at 04:00. The scheme tells
 * the same story where the theme has both: a dark theme is the watch being stood, a light one is the relief.
 *
 * @class Neo.examples.theme.middleWatch.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    /**
     * What an editable field is called in the hint below the record.
     * @member {Object} editLabels
     * @static
     */
    static editLabels = {
        heldBy   : 'with',
        limit    : 'limit',
        nextCheck: 'next check',
        note     : 'the note for the relief',
        planned  : 'planned',
        reading  : 'reading',
        state    : 'state'
    }
    /**
     * What a thread's state reads as in the record's kicker.
     * @member {Object} statePhrases
     * @static
     */
    static statePhrases = {
        carried: thread => 'carried over from the first watch',
        open   : thread => `open since ${thread.since}`,
        tied   : thread => `tied at ${thread.tiedAt}`
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.theme.middleWatch.ViewportController'
         * @protected
         */
        className: 'Neo.examples.theme.middleWatch.ViewportController'
    }

    /**
     * True while the desk writes record values into the form, so those writes are not read as edits.
     * @member {Boolean} syncing=false
     * @protected
     */
    syncing = false
    /**
     * The selected thread.
     * @member {Neo.data.Record|null} thread=null
     */
    thread = null

    /**
     * @summary One timeline event for a thread: from when it was opened, or midnight, to when it was tied, or now.
     * @param {Neo.data.Record} thread
     * @returns {Object}
     */
    createEvent(thread) {
        let start = Math.max(+WatchTimeline.at(thread.since), WatchTimeline.midnight),
            end   = +WatchTimeline.at(thread.state === 'tied' && thread.tiedAt || this.getClock());

        return {
            cls       : 'mw-bar-' + thread.state,
            endDate   : new Date(Math.max(end, start + 360000)),
            id        : thread.id,
            resourceId: thread.parentId,
            startDate : new Date(start),
            title     : thread.title
        }
    }

    /**
     * @summary The selected thread's log as list rows, newest first, below the check still to come.
     * @param {Neo.data.Record} thread
     * @returns {Object[]}
     */
    createLogRows(thread) {
        let me   = this,
            side = thread.limitKind === 'max' ? 'over' : 'under',
            rows = thread.log.map((entry, index) => {
                let breached = ThreadModel.isBreached(entry.value, thread);

                return {
                    breached,
                    id   : 'entry-' + index,
                    next : false,
                    text : breached ? `${entry.text}, ${side} the limit` : entry.text,
                    time : entry.time,
                    value: entry.value == null ? '' : me.formatValue(entry.value, thread.unit)
                }
            }).reverse();

        if (thread.nextCheck) {
            rows.unshift({
                breached: false,
                id      : 'next',
                next    : true,
                // The relief reads at 04:00: a check the watch planned before that is due now
                text : WatchTimeline.isDue(thread.nextCheck, me.getClock()) ? 'Next check, due' : 'Next check',
                time : thread.nextCheck,
                value: ''
            })
        }

        return rows
    }

    /**
     * @summary Formats a reading with its unit. Pressures and distances keep one decimal.
     * @param {Number} value
     * @param {String} unit
     * @returns {String}
     */
    formatValue(value, unit) {
        let digits = unit === 'bar' || unit === 'nm' ? 1 : 0,
            text   = value.toLocaleString(Neo.config.locale, {
                maximumFractionDigits: 1,
                minimumFractionDigits: Number.isInteger(value) ? digits : 1
            }).replace('-', '−');

        return unit ? `${text} ${unit}` : text
    }

    /**
     * @summary The ship's clock: 03:12 while the watch is stood, 04:00 once it is handed over.
     * @returns {String}
     */
    getClock() {
        return this.getStateProvider().getData('day') ? relief : now
    }

    /**
     * @summary Says which of the selected thread's values are not kept yet, and what a single one was before.
     * @param {Neo.data.Record} thread
     * @returns {String}
     */
    getHint(thread) {
        let store  = this.getStore('threads'),
            edits  = store.getOpenEdits(thread),
            labels = edits.map(name => ViewportController.editLabels[name]).join(', '),
            saved;

        if (edits.length < 1) {
            return thread.state === 'tied' ? `Tied at ${thread.tiedAt}. Everything here is kept.` : 'Everything here is kept.'
        }

        saved = edits.length === 1 && edits[0] !== 'note' ? store.getSavedValue(thread, edits[0]) : null;

        return `Not kept yet: ${labels}` + (saved == null || saved === '' ? '' : `, was ${saved}`)
    }

    /**
     * @summary The configured sibling of a theme that shows a watch the theme itself does not: its light scheme for
     * the relief, its dark one for the watch being stood.
     * @param {String}  theme
     * @param {Boolean} day
     * @returns {String|null} Null when the theme already shows that watch, or has no such sibling
     */
    getSchemeSibling(theme, day) {
        let target = day ? theme.replace(/-dark$/, '-light') : theme.replace(/-light$/, '-dark');

        return target !== theme && this.isDayTheme(theme) !== day && Neo.config.themes.includes(target) ? target : null
    }

    /**
     * @summary Whether a theme is a light one: the relief's paper.
     * @param {String} theme
     * @returns {Boolean}
     */
    isDayTheme(theme) {
        return (declaredScheme(theme) || (theme?.endsWith('-light') ? 'light' : 'dark')) === 'light'
    }

    /**
     * @summary Writes a reading into a thread's log at the current time, replacing one already written at that time.
     * @param {Neo.data.Record} thread
     * @param {Number}          value
     * @returns {Object[]} The new log
     */
    logReading(thread, value) {
        let time = this.getClock(),
            log  = thread.log.filter(entry => !(entry.time === time && entry.value != null));

        log.push({text: 'Reading', time, value});

        return log
    }

    /**
     * @summary Selects the thread whose bar was picked on the timeline, in the grid too.
     * @param {Object} data
     * @param {String} data.id
     */
    onBarPick({id}) {
        let me     = this,
            thread = me.getStore('threads').get(id),
            {view} = me.getReference('thread-grid');

        if (thread) {
            view.selectionModel.selectRow(view.getRecordId(thread));
            me.selectThread(thread)
        }
    }

    /**
     * @summary Carries the selected thread over to the next watch.
     */
    onCarryClick() {
        this.thread?.set({state: 'carried'})
    }

    /**
     * @summary Writes a form field's value to the selected thread. Choosing "Tied" ties the thread.
     * @param {Object}               data
     * @param {Neo.form.field.Base}  data.component
     */
    onFieldChange({component}) {
        let me       = this,
            {thread} = me,
            {name}   = component,
            value    = component.getSubmitValue(),
            fields;

        if (me.syncing || !thread || thread[name] === value || (name === 'nextCheck' && value && !component.isValid())) {
            return
        }

        if (name === 'state' && value === 'tied') {
            me.tieThread()
        } else {
            fields = {[name]: value};

            if (name === 'reading' && value != null) {
                fields.log = me.logReading(thread, value)
            }

            thread.set(fields)
        }
    }

    /**
     * @summary The handover moves the watch on: to the relief at 04:00, and from there back to 03:12. Where the
     * theme has the other scheme, the scheme turns and takes the watch with it (`onThemeChange()`). A theme with
     * one scheme keeps its look, and the watch still changes hands.
     * @param {Object} data The click
     * @returns {Promise<void>}
     */
    async onHandoverClick(data) {
        let me     = this,
            view   = me.component,
            day    = !me.getStateProvider().getData('day'),
            target = me.getSchemeSibling(view.theme, day);

        if (!target) {
            me.setWatch(day);
            return
        }

        if (!Neo.config.prefersReducedMotion && Neo.main.DomAccess?.startViewTransition) {
            try {
                await Neo.main.DomAccess.startViewTransition({
                    delay   : 100,
                    reveal  : {x: data?.clientX, y: data?.clientY},
                    windowId: view.windowId
                })
            } catch {
                // The reveal is decoration: without it the scheme still changes
            }
        }

        if (!view.isDestroyed) {
            view.theme = target
        }
    }

    /**
     * @summary Lights the pane the watchkeeper entered.
     * @param {Object}                              data
     * @param {Neo.examples.theme.middleWatch.Pane} data.pane
     */
    onPaneEnter({pane}) {
        this.getStateProvider().setData('lit', pane.reference)
    }

    /**
     * @summary Follows the theme. The theme the desk opens in, and every step from one scheme to the other, moves
     * the watch: a light theme is the relief reading the record at 04:00. Another look in the same scheme does not.
     * @param {String}      theme
     * @param {String|null} [oldTheme]
     */
    onThemeChange(theme, oldTheme) {
        let me  = this,
            day = me.isDayTheme(theme);

        if (!oldTheme || me.isDayTheme(oldTheme) !== day) {
            me.setWatch(day)
        }
    }

    /**
     * @summary Republishes the desk after a thread changed or was kept.
     * @param {Object}          data
     * @param {Neo.data.Record} data.record
     */
    onThreadChange({record}) {
        let me = this;

        if (!record.isLeaf) {
            return
        }

        me.publishDesk();

        if (record === me.thread) {
            me.publishThread();
            me.syncFields(false)
        }
    }

    /**
     * @summary Follows the grid's selection, by pointer, by key or by a starting edit: the selected row's thread
     * becomes the selected thread. An area's row selects nothing, and a click that deselects the selected thread's
     * row puts it back, so the desk always shows where the watchkeeper is.
     */
    onThreadSelect() {
        let me       = this,
            {view}   = me.getReference('thread-grid'),
            model    = view.selectionModel,
            recordId = model.selectedRows[0],
            record   = recordId == null ? null : model.getRowRecord(recordId);

        if (record?.isLeaf) {
            me.selectThread(record)
        } else if (recordId == null && me.thread) {
            model.selectRow(view.getRecordId(me.thread))
        }
    }

    /**
     * @summary Ties the selected thread.
     */
    onTieClick() {
        this.tieThread()
    }

    /**
     * @summary Opens the watch as it stands at 03:12: the record loaded, one value changed and not kept yet, and
     * the port generator's thread selected.
     */
    openWatch() {
        let me       = this,
            store    = me.getStore('threads'),
            grid     = me.getReference('thread-grid'),
            timeline = me.getReference('timeline'),
            thread;

        store.data = ThreadStore.createNodes();
        store.snapshotAll();

        thread = store.get('eng-1');
        thread.set({nextCheck: '03:30'});

        timeline.store.data = areas.map(({id, lane}) => ({id, lane}));

        store.on({
            recordBaselineChange: me.onThreadChange,
            recordChange        : me.onThreadChange,
            scope               : me
        });

        grid.view.selectionModel.on('selectionChange', me.onThreadSelect, me);
        grid.view.selectionModel.selectRow(grid.view.getRecordId(thread));

        me.selectThread(thread);
        me.onThemeChange(me.component.theme)
    }

    /**
     * @summary Publishes what the whole desk reads from the record: the counts, the kept list and the timeline.
     */
    publishDesk() {
        let me      = this,
            store   = me.getStore('threads'),
            threads = store.getThreads(),
            counts  = store.getCounts();

        me.getStateProvider().setData({
            counts   : `${counts.open} open · ${counts.carried} carried over · ${counts.tied} tied`,
            keptCount: `${counts.tied} tied`
        });

        me.getStore('kept').data = threads
            .filter(thread => thread.state === 'tied')
            .sort((a, b) => b.tiedAt.localeCompare(a.tiedAt))
            .map(({id, keptAs, tiedAt}) => ({id, keptAs, tiedAt}));

        me.getReference('timeline').getEventStore().data = threads.map(thread => me.createEvent(thread))
    }

    /**
     * @summary Publishes what the record pane reads from the selected thread.
     */
    publishThread() {
        let me       = this,
            {thread} = me,
            area     = areas.find(item => item.id === thread.parentId),
            readings = thread.log.filter(entry => entry.value != null);

        me.getStateProvider().setData({
            breached   : thread.breached,
            canCarry   : thread.state === 'open',
            canTie     : thread.state !== 'tied',
            hasReadings: readings.length > 1,
            heading    : thread.title,
            hint       : me.getHint(thread),
            kicker     : `${area.title} · ${ViewportController.statePhrases[thread.state](thread)}`,
            lastReading: thread.reading == null ? '' : me.formatValue(thread.reading, thread.unit),
            limit      : thread.limit,
            limitText  : thread.limit == null ? '' : `limit ${me.formatValue(thread.limit, thread.unit)}`,
            opened     : thread.opened,
            readingAt  : readings.map(entry => +WatchTimeline.at(entry.time) / 60000),
            readings   : readings.map(entry => entry.value),
            trendLabel : readings.length > 0 ? `Readings since ${readings[0].time}` : '',
            unit       : thread.unit,
            watchNote  : `${thread.title} · ${thread.since} to ${thread.state === 'tied' ? thread.tiedAt : 'now'}`
        });

        me.getStore('log').data = me.createLogRows(thread)
    }

    /**
     * @summary Makes a thread the selected one and shows its record.
     * @param {Neo.data.Record} thread
     */
    selectThread(thread) {
        let me = this;

        if (thread !== me.thread) {
            me.thread = thread;
            me.getReference('timeline').highlight(thread.id);
            me.publishThread();
            me.syncFields(true)
        }
    }

    /**
     * @summary Moves the watch: stood at 03:12, or handed over and read by the relief at 04:00. A watch that was
     * handed over has nothing open, so every edit is kept.
     * @param {Boolean} day True for the relief
     */
    setWatch(day) {
        let me = this,
            clock;

        me.getStateProvider().setData('day', day);

        clock = me.getClock();

        me.getReference('thread-grid').body.clock = clock;
        me.getReference('timeline').setClock(clock);

        if (me.thread) {
            day && me.getStore('threads').keepAll();

            me.publishDesk();
            me.publishThread();
            me.syncFields(true)
        }
    }

    /**
     * @summary Writes the selected thread's values into the form.
     * @param {Boolean} baseline True also resets each field's clean value to the record's saved one, so a field
     * is dirty exactly while its edit is open
     */
    syncFields(baseline) {
        let me       = this,
            {thread} = me,
            store    = me.getStore('threads');

        if (!thread) {
            return
        }

        me.syncing = true;

        ThreadStore.editableFields.forEach(name => {
            let field = me.getReference('field-' + name),
                value = thread[name];

            baseline && field.reset(store.getSavedValue(thread, name));

            if (field.getSubmitValue() !== value) {
                field.value = value
            }
        });

        me.syncing = false
    }

    /**
     * @summary Ties the selected thread at the current time and shows it as kept.
     */
    tieThread() {
        let me = this;

        if (me.thread) {
            me.getStore('threads').tie(me.thread, me.getClock());
            me.syncFields(true)
        }
    }
}

export default Neo.setupClass(ViewportController);
