import ComponentController          from '../../../src/controller/Component.mjs';
import ThreadModel                  from './ThreadModel.mjs';
import ThreadStore                  from './ThreadStore.mjs';
import WatchTimeline                from './WatchTimeline.mjs';
import {areas, now, relief, script} from './logbook.mjs';
import {declaredScheme}             from '../../../src/util/Theme.mjs';

/**
 * @summary Stands the watch: selects a thread, writes edits to its record, ties it, and hands the watch over.
 *
 * The thread store is the one record. Everything else on the desk is a projection the controller publishes from
 * it: the counts, the kept list, the timeline's events, and the selected thread's kicker, readings and log. The
 * watch is a state of the desk: stood from 03:12, or handed over and read by the relief at 04:00. The scheme tells
 * the same story where the theme has both: a dark theme is the watch being stood, a light one is the relief.
 *
 * The ship's clock is part of that state. Held, it stands at 03:12. Running, it moves a minute at a time and the
 * watch writes what the logbook's script holds for each minute (`standTo()`); at 04:00 it hands the watch over by
 * itself. A handover that comes earlier, by the button or by the scheme, stands the remaining minutes at once, so
 * the relief always reads the same record. While the visitor has picked no thread, the desk follows the lines the
 * script marks; the first thread they pick, or value they edit, makes the desk theirs.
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
     * True while the desk turns to the threads the watch writes about. The visitor's first pick or edit ends it
     * until the next watch.
     * @member {Boolean} following=true
     */
    following = true
    /**
     * The id of the thread the desk selected itself last, which tells its own selection from the visitor's.
     * @member {String|null} picked=null
     * @protected
     */
    picked = null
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
     * Cancels the wait for the ship's clock's next minute.
     * @member {AbortController|null} tickAbort=null
     * @protected
     */
    tickAbort = null
    /**
     * How many lines of the logbook's script the watch has written.
     * @member {Number} written=0
     * @protected
     */
    written = 0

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
     * @summary The ship's clock as `HH:MM`: from 03:12 while the watch is stood, 04:00 once it is handed over.
     * @returns {String}
     */
    getClock() {
        return this.getStateProvider().getData('clock')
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
     * @summary Hands the watch over, or opens a new one. Where the theme has the other scheme, the scheme turns and
     * takes the watch with it (`onThemeChange()`): the day rises from the bottom edge, and a new watch's night falls
     * from the top. A theme with one scheme keeps its look, and the watch still changes hands.
     * @param {Boolean} day True for the relief at 04:00, false for a new watch at 03:12
     * @returns {Promise<void>}
     */
    async handOver(day) {
        let me     = this,
            view   = me.component,
            target = me.getSchemeSibling(view.theme, day);

        me.holdWatch();

        if (!target) {
            me.setWatch(day);
            return
        }

        if (!Neo.config.prefersReducedMotion && Neo.main.DomAccess?.startViewTransition) {
            try {
                await Neo.main.DomAccess.startViewTransition({
                    delay   : 100,
                    reveal  : {duration: 2400, edge: day ? 'bottom' : 'top'},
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
     * @summary Holds the ship's clock where it stands.
     */
    holdWatch() {
        let me = this;

        me.tickAbort?.abort();
        me.tickAbort = null;

        me.getStateProvider().setData('running', false)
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
     * @summary Opens the logbook's record as it stands at 03:12: one value changed and not kept yet, the port
     * generator's thread selected, no line of the script written, the desk following the watch, and no cell edit of
     * the last watch left open.
     */
    loadRecord() {
        let me    = this,
            store = me.getStore('threads'),
            thread;

        me.set({
            following: true,
            thread   : null,
            written  : 0
        });

        // The cancel needs the edited record: it goes before the records do
        me.getReference('thread-grid').getPlugin('grid-cell-editing')?.cancelEdit();

        store.data = ThreadStore.createNodes();
        store.snapshotAll();

        thread = store.get('eng-1');
        thread.set({nextCheck: '03:30'});

        me.pickThread(thread)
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
            thread = me.getStore('threads').get(id);

        if (thread) {
            me.following = false;
            me.pickThread(thread)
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

        // A value the visitor edits makes the desk theirs: it stays on this thread
        me.following = false;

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
     * @summary The handover moves the watch on: to the relief at 04:00, and from there to a new watch at 03:12.
     * @returns {Promise<void>}
     */
    async onHandoverClick() {
        await this.handOver(!this.getStateProvider().getData('day'))
    }

    /**
     * @summary Puts the lamp out, or lights it again. Out, the night is the wall alone, as it was without a lamp.
     */
    onLampToggle() {
        let provider = this.getStateProvider();

        provider.setData('lampOn', !provider.getData('lampOn'))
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
     * @summary Holds the ship's clock, or lets it run again from where it stands.
     */
    onRunToggle() {
        let me = this;

        me.getStateProvider().getData('running') ? me.holdWatch() : me.runWatch()
    }

    /**
     * @summary Follows the theme. The theme the desk opens in, and every step from one scheme to the other, moves
     * the watch: a light theme is the relief reading the record at 04:00. Another look in the same scheme does not.
     * Every theme names the lamp's sibling anew: a dark theme's light one, which the lit pane takes at night while
     * the lamp is on.
     * @param {String}      theme
     * @param {String|null} [oldTheme]
     */
    onThemeChange(theme, oldTheme) {
        let me  = this,
            day = me.isDayTheme(theme);

        // A lamp needs a dark theme's light sibling: by day, and under a theme with one scheme, there is none
        me.getStateProvider().setData('lampSibling', me.getSchemeSibling(theme, true));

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
            // A thread the desk did not select itself is the visitor's pick: the desk stays with them
            if (record.id !== me.picked) {
                me.following = false
            }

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
     * @summary Opens the desk: its lanes and its listeners, then the watch the theme names. A dark theme opens the
     * watch at 03:12, a light one the relief reading the record the watch left at 04:00.
     */
    openWatch() {
        let me = this;

        me.getReference('timeline').store.data = areas.map(({id, lane}) => ({id, lane}));

        me.getStore('threads').on({
            recordBaselineChange: me.onThreadChange,
            recordChange        : me.onThreadChange,
            scope               : me
        });

        me.getReference('thread-grid').view.selectionModel.on('selectionChange', me.onThreadSelect, me);

        me.onThemeChange(me.component.theme)
    }

    /**
     * @summary Selects a thread in the grid and shows its record, as the desk's own choice.
     * @param {Neo.data.Record} thread
     */
    pickThread(thread) {
        let me     = this,
            {view} = me.getReference('thread-grid');

        me.picked = thread.id;

        view.selectionModel.selectRow(view.getRecordId(thread));
        me.selectThread(thread)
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

        me.publishTimeline()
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
     * @summary Publishes the timeline's bars: one per thread, an open one reaching to the ship's clock.
     */
    publishTimeline() {
        let me = this;

        me.getReference('timeline').getEventStore().data = me.getStore('threads').getThreads().map(thread => me.createEvent(thread))
    }

    /**
     * @summary Lets the ship's clock run from where it stands: a minute per `minuteMs`, each minute stood as it
     * comes, and at 04:00 the handover. Holding the clock, a handover or the end of the desk ends the run.
     * @param {Number} [rest=0] Milliseconds the clock stands still before its first minute, for a new watch
     * @returns {Promise<void>}
     */
    async runWatch(rest=0) {
        let me       = this,
            provider = me.getStateProvider(),
            signal, time, written;

        if (provider.getData('day')) {
            return
        }

        // One run at a time: a second call takes the clock over
        me.tickAbort?.abort();

        ({signal} = me.tickAbort = new AbortController());

        provider.setData('running', true);

        try {
            rest > 0 && await me.timeout(rest, {signal});

            while (me.getClock() !== relief) {
                await me.timeout(me.component.minuteMs, {signal});

                time    = WatchTimeline.format(+WatchTimeline.at(me.getClock()) + 60000);
                written = me.written;

                me.setClock(time);
                me.standTo(time);

                // A minute nothing was written in still moves the open bars
                me.written === written && me.publishTimeline()
            }
        } catch {
            // Held, handed over, or the desk is gone
            return
        }

        await me.handOver(true)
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
     * @summary Moves the ship's clock, and with it the rows whose check it has reached and the timeline's now.
     * @param {String} time `HH:MM`
     */
    setClock(time) {
        let me = this;

        me.getStateProvider().setData('clock', time);

        me.getReference('thread-grid').body.clock = time;
        me.getReference('timeline').setClock(time)
    }

    /**
     * @summary Moves the watch. A new watch opens the logbook's record at 03:12 and, on a desk that runs, starts
     * the ship's clock. The relief reads the record at 04:00: the minutes the clock had not reached are stood at
     * once, every open edit is kept, a valid draft still open in a grid cell included, and the desk, if the visitor
     * left it to the watch, shows the port generator, whose check is due.
     * @param {Boolean} day True for the relief
     */
    setWatch(day) {
        let me    = this,
            store = me.getStore('threads');

        me.holdWatch();

        // The relief may open a desk no watch was stood on: it reads the same record
        (!day || !me.thread) && me.loadRecord();

        me.getStateProvider().setData('day', day);
        me.setClock(day ? relief : now);

        if (day) {
            me.standTo(relief);

            // An open cell edit is checked and written as Enter does
            me.getReference('thread-grid').getPlugin('grid-cell-editing')?.completeEdit();
            store.keepAll();

            me.following && me.pickThread(store.get('eng-1'))
        }

        me.publishDesk();
        me.publishThread();
        me.syncFields(true);

        !day && me.component.running && me.runWatch(me.component.restMs)
    }

    /**
     * @summary Stands the watch up to a time: writes every line of the script that has fallen due by then, each
     * once. A line marked `look` that is written in its own minute turns the desk to its thread, while the visitor
     * has picked none.
     * @param {String} time `HH:MM` on the ship's clock
     */
    standTo(time) {
        let me    = this,
            store = me.getStore('threads'),
            entry, thread;

        while ((entry = script[me.written]) && WatchTimeline.isDue(entry.at, time)) {
            me.written++;

            thread = store.write(entry);

            if (thread && entry.look && entry.at === time && me.following) {
                me.pickThread(thread)
            }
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
