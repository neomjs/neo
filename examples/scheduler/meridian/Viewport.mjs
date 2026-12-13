import Button                                                                                                              from '../../../src/button/Base.mjs';
import CardModel                                                                                                           from '../../../src/board/CardModel.mjs';
import Container                                                                                                           from '../../../src/container/Base.mjs';
import DependencyStore                                                                                                     from '../../../src/gantt/DependencyStore.mjs';
import ObservationScheduler                                                                                                from './ObservationScheduler.mjs';
import RequestBoard                                                                                                        from './RequestBoard.mjs';
import Sequence                                                                                                            from './Sequence.mjs';
import Signal                                                                                                              from './Signal.mjs';
import TaskStore                                                                                                           from '../../../src/gantt/TaskStore.mjs';
import ThemeSwitcher                                                                                                       from '../../../src/button/ThemeSwitcher.mjs';
import Viewport                                                                                                            from '../../../src/container/Viewport.mjs';
import {at, axis, clock, evaluateSlot, initialCards, initialLinks, initialTasks, minuteOf, occultation, place, telescopes} from './Night.mjs';

const layout = {ntype: 'base'};

/**
 * @summary Operates a simulated observing night with a native Task Board, Scheduler and dependency Gantt.
 * A held observation uses isolated task and dependency records. A release revalidates the displayed option
 * against the current desk before the same Gantt writer places it on the live plan.
 * @class Neo.examples.scheduler.meridian.Viewport
 * @extends Neo.container.Viewport
 */
class Observatory extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.meridian.Viewport'
         * @protected
         */
        className: 'Neo.examples.scheduler.meridian.Viewport',
        /**
         * @member {String[]} cls=['meridian-desk']
         */
        cls: ['meridian-desk'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            cls   : ['meridian-mast'],
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items : [
                {ntype: 'component', cls: ['meridian-station'], text: 'MERIDIAN  /  SCIENCE OPERATIONS'},
                {ntype: 'component', cls: ['meridian-mast-spacer'], flex: 1},
                {ntype: 'component', cls: ['meridian-night'], text: '23 NOV 2026   ·   NIGHT SHIFT   /   UTC'},
                {module: ThemeSwitcher, cls: ['meridian-theme-switcher']}
            ]
        }, {
            cls      : ['meridian-heading'],
            reference: 'masthead',
            vdom     : {
                cn: [
                    {cls: ['meridian-kicker'], text: 'Campaign 17   /   Occultation'},
                    {tag: 'h1', text: 'Meridian Observatory'},
                    {tag: 'p', cls: ['meridian-brief'], text: 'A star disappears at 22:14. Hold ARC-17 over a telescope to compare a four-minute exposure.'}
                ]
            }
        }, {
            module: Container,
            cls   : ['meridian-workspace'],
            layout,
            items : [{
                module: Container,
                cls   : ['meridian-left'],
                layout,
                items : [{
                    module: Container,
                    cls   : ['meridian-panel'],
                    layout,
                    items : [
                        Observatory.heading('Request board', 'Crew clearance'),
                        {
                            module   : RequestBoard,
                            reference: 'board',
                            store    : {model: CardModel, data: initialCards()},
                            columns  : [{status: 'queue', title: 'Queue'}, {status: 'cleared', title: 'Cleared'}, {status: 'booked', title: 'Booked'}],
                            listeners: {cardMove: 'up.onClearance'}
                        }
                    ]
                }, {
                    module: Container,
                    cls   : ['meridian-panel'],
                    layout,
                    items : [
                        {module: Signal, reference: 'signal'},
                        {
                            module: Container,
                            cls   : ['meridian-actions'],
                            layout,
                            items : [
                                Observatory.button({cls: 'meridian-primary', handler: 'compare', text: 'Compare slots'}),
                                Observatory.button({handler: 'observe',    text: 'Run observation'}),
                                Observatory.button({handler: 'resetNight', text: 'Reset night'})
                            ]
                        },
                        {
                            module   : Container,
                            cls      : ['meridian-actions'],
                            hidden   : true,
                            layout,
                            reference: 'comparison',
                            items    : [
                                Observatory.button({handler: 'switchScope', text: 'Switch telescope'}),
                                Observatory.button({handler: 'earlier',     text: '−1 min'}),
                                Observatory.button({handler: 'later',       text: '+1 min'}),
                                Observatory.button({cls: 'meridian-primary', handler: 'book', text: 'Book this slot'}),
                                Observatory.button({handler: 'cancelComparison', text: 'Cancel'})
                            ]
                        }
                    ]
                }]
            }, {
                module: Container,
                cls   : ['meridian-right'],
                layout,
                items : [{
                    module: Container,
                    cls   : ['meridian-panel'],
                    layout,
                    items : [
                        Observatory.heading('Telescope allocation', 'Occultation band · 22:14–22:16 UTC'),
                        {
                            module         : ObservationScheduler,
                            reference      : 'scheduler',
                            ...axis(),
                            store          : {model: {fields: [{name: 'id'}, {name: 'name'}]}, data: telescopes},
                            eventStore     : {},
                            rowHeight      : 48,
                            resourceColumns: [{dataField: 'name', text: 'Telescope', width: 132, locked: 'start'}]
                        }
                    ]
                }, {
                    module: Container,
                    cls   : ['meridian-panel'],
                    layout,
                    items : [
                        {...Observatory.heading('Observation sequence', 'Guide lock moves its successors'), reference: 'sequenceHeading'},
                        {module: Sequence, reference: 'gantt', ...axis(), listeners: {taskChange: 'up.onSequenceChange'}}
                    ]
                }, {
                    module   : Container,
                    cls      : ['meridian-verdict'],
                    layout,
                    reference: 'verdict',
                    items    : [
                        {tag: 'strong', reference: 'verdictTitle',  cls: ['meridian-verdict-title'],  vdom: {role: 'status'}},
                        {tag: 'span',   reference: 'verdictDetail', cls: ['meridian-verdict-detail']}
                    ]
                }]
            }]
        }],
        /**
         * @member {Object} layout={ntype:'base'}
         */
        layout
    }

    /**
     * Active speculative comparison token.
     * @member {Object|null} #hold=null
     * @private
     */
    #hold = null
    /**
     * Live task and dependency stores owned by this desk.
     * @member {Object|null} #live
     * @private
     */
    #live
    /**
     * Unshifted mosaic start minute for live restoration.
     * @member {Number} #mosaicStart=13
     * @private
     */
    #mosaicStart = 13
    /**
     * Whether the currently booked exposure has been observed.
     * @member {Boolean} #observed=false
     * @private
     */
    #observed = false
    /**
     * Re-entrancy guard while applying an allocation to stores.
     * @member {Boolean} #placing=false
     * @private
     */
    #placing = false
    /**
     * Isolated rehearsal task and dependency stores for slot comparison.
     * @member {Object|null} #proposal
     * @private
     */
    #proposal
    /**
     * Monotonic plan revision used to reject stale slot commits.
     * @member {Number} #revision=0
     * @private
     */
    #revision = 0
    /**
     * Monotonic observation run counter.
     * @member {Number} #runId=0
     * @private
     */
    #runId = 0

    /**
     * @summary The native clearance board for this desk.
     * @returns {Neo.board.Container}
     */
    get board() {
        return this.getReference('board')
    }

    /**
     * @summary Whether ARC-17 has a committed telescope.
     * @returns {Boolean}
     */
    get hasBooking() {
        return Boolean(this.#live?.tasks.get('arc17')?.resourceId)
    }

    /**
     * @summary The native resource schedule belonging to this desk.
     * @returns {Neo.scheduler.Container}
     */
    get scheduler() {
        return this.getReference('scheduler')
    }

    /**
     * @summary The native chart displaying the live or isolated sequence.
     * @returns {Neo.gantt.Container}
     */
    get sequence() {
        return this.getReference('gantt')
    }

    /**
     * @summary Books a feasible request and publishes its resource, card status and dependency result together.
     * @param {Object} result
     */
    applyAllocation(result) {
        let me = this;

        me.#placing = true;

        try {
            place(me.sequence, result, me.#mosaicStart);
            me.board.store.get('arc17').set({status: 'booked', tags: [result.resource, clock(result.start)]});
            me.#observed = false;
            me.#revision++;
            me.publishSchedule()
        } finally {
            me.#placing = false
        }

        me.presentLive()
    }

    /**
     * @summary Starts a speculative observation without changing any committed request or booking.
     * @param {Neo.data.Model} record
     * @returns {Object|null}
     */
    beginRequest(record) {
        let me = this;

        if (record !== me.board.store.get('arc17')) return null;
        if (me.#hold) me.cancelRequest(me.#hold);

        let source   = me.snapshotNight(),
            snapshot = JSON.stringify(source);

        me.#proposal.tasks.clear();
        me.#proposal.tasks.add(source.tasks);
        me.#proposal.links.clear();
        me.#proposal.links.add(source.links);
        me.getReference('observe').disabled = true;

        return me.#hold = {revision: me.#revision, snapshot, record, slot: null, result: null}
    }

    /**
     * @summary Takes the compared slot and returns focus to the entry control.
     */
    book() {
        let me = this;

        if (me.#hold?.keyboard) {
            me.commitRequest(me.#hold, me.#hold.slot);
            me.getReference('compare').focus()
        }
    }

    /**
     * @summary Protects operations whose time is determined by a dependency or a telescope reservation.
     * @param {String} id
     * @param {Object} changes
     * @returns {Boolean}
     */
    canEditTask(id, changes) {
        let me = this;

        if (me.#hold) {
            me.notice('Finish or cancel the slot comparison first.');
            return false
        }

        if (id === 'guide') return true;

        if (id === 'mosaic') {
            if (me.hasBooking) {
                let arc  = me.#live.tasks.get('arc17'),
                    read = me.#live.tasks.get('readout'),
                    row  = me.#live.tasks.get('mosaic');

                if (arc.resourceId === 'north' && +new Date(changes.startDate ?? row.startDate) < +read.endDate &&
                    +new Date(changes.endDate ?? row.endDate) > +arc.startDate) {
                    me.notice('North is reserved through detector readout.');
                    return false
                }
            }

            return true
        }

        me.notice('Move Guide lock to shift the sequence, or place ARC-17 in Telescope allocation.');
        return false
    }

    /**
     * @summary Discards the keyboard comparison.
     */
    cancelComparison() {
        let me = this;

        me.cancelRequest(me.#hold);
        me.getReference('compare').focus()
    }

    /**
     * @summary Clears speculative geometry and returns the chart to its original records and selection.
     * @param {Object} token
     */
    cancelRequest(token) {
        let me = this;

        if (!token || token !== me.#hold) return;

        me.board.sortZone?.invalidateRequest(token);
        me.#hold = null;
        me.getReference('comparison').hidden = true;
        me.scheduler.clearCandidate();
        me.showSequence(false);
        me.presentLive()
    }

    /**
     * @summary Commits the exact displayed slot once, provided its request and revision are still current.
     * @param {Object} token
     * @param {Object} slot
     * @returns {Boolean}
     */
    commitRequest(token, slot) {
        let me = this;

        if (!token || token !== me.#hold) return false;

        let same   = token.revision === me.#revision && token.snapshot === JSON.stringify(me.snapshotNight()) &&
                token.record === me.board.store.get('arc17') &&
                slot && slot.resourceId === token.slot?.resourceId && +slot.startDate === +token.slot.startDate,
            result = same && me.inspectSlot(slot);

        me.cancelRequest(token);

        if (!result?.accepted) {
            me.notice(result?.short || 'The plan changed. Compare the current slot before booking.');
            return false
        }

        me.applyAllocation(result);
        return true
    }

    /**
     * @summary Opens comparison controls on an accessible, initially feasible slot.
     */
    compare() {
        let me    = this,
            token = me.beginRequest(me.board.store.get('arc17'));

        token.keyboard = true;
        me.getReference('comparison').hidden = false;
        me.previewRequest(token, {resourceId: 'north', startDate: at(13)});
        me.getReference('switchScope').focus()
    }

    /**
     * @summary Releases stores borrowed by the native chart.
     * @param {...*} args
     */
    destroy(...args) {
        let stores = [this.#live, this.#proposal];

        super.destroy(...args);

        for (let pair of stores) {
            pair?.tasks.destroy();
            pair?.links.destroy()
        }
    }

    /**
     * @summary Compares one minute earlier.
     */
    earlier() {
        this.step(-1)
    }

    /**
     * @summary Routes a native Scheduler move through the same booking and conflict policy.
     * @param {Object} data
     * @param {Object} data.changes
     * @param {Object} [data.meta={}]
     * @param {Neo.data.Model} data.record
     * @returns {Object|null}
     */
    editBooking({changes, meta={}, record}) {
        let me = this;

        if (me.#hold) me.cancelRequest(me.#hold);

        if (record.id === 'mosaic') {
            if ((changes.resourceId ?? record.resourceId) !== 'north') {
                me.notice('The mosaic is reserved on North.');
                return null
            }

            return me.sequence.moveTask('mosaic', changes, meta)?.updates || null
        }

        if (record.id !== 'arc17') {
            me.notice('This is a fixed reservation. Move the ARC-17 exposure.');
            return null
        }

        let slot   = {resourceId: changes.resourceId ?? record.resourceId, startDate: changes.startDate ?? record.startDate},
            result = me.inspectSlot(slot);

        if (!result.accepted || (changes.endDate && +new Date(changes.endDate) !== +at(result.end))) {
            me.notice(result.accepted ? 'ARC-17 requires four minutes of exposure.' : result.short);
            return null
        }

        me.applyAllocation(result);
        return {startDate: at(result.start), endDate: at(result.end), resourceId: result.resourceId}
    }

    /**
     * @summary Keeps both UTC axes aligned with the measured scheduling surface while allowing small screens to pan.
     * @param {Object} data
     * @param {Object} data.borderBoxSize
     * @param {String} data.id
     */
    fitTimeline({borderBoxSize, id}) {
        let me = this;

        if (id !== me.scheduler.id || !borderBoxSize?.inlineSize) return;

        let size = Math.max(28 * 21, Math.floor(borderBoxSize.inlineSize) - 134);

        me.scheduler.timeAxis.size = me.sequence.timeAxis.size = size
    }

    /**
     * @summary Reports the committed records independently of a forecast currently displayed in the Gantt.
     * @returns {Object}
     */
    getNightState() {
        let me    = this,
            tasks = me.#live.tasks,
            arc   = tasks.get('arc17');

        return {
            booked     : me.hasBooking,
            mosaicStart: minuteOf(tasks.get('mosaic').startDate),
            proposed   : me.sequence.store === me.#proposal.tasks,
            resource   : arc.resourceId,
            revision   : me.#revision,
            stackStart : minuteOf(tasks.get('stack').startDate),
            stage      : me.board.store.get('arc17').status,
            start      : minuteOf(arc.startDate)
        }
    }

    /**
     * @summary Reads the independent telescope, crew and timing constraints for the displayed proposal.
     * @param {Object} slot
     * @returns {Object}
     */
    inspectSlot(slot) {
        let me     = this,
            tasks  = me.#live.tasks,
            mosaic = tasks.get('mosaic');

        return evaluateSlot(slot, {
            cleared       : me.board.store.get('arc17').status !== 'queue',
            guideEnd      : minuteOf(tasks.get('guide').endDate),
            mosaicDuration: minuteOf(mosaic.endDate) - minuteOf(mosaic.startDate),
            mosaicStart   : me.#mosaicStart
        })
    }

    /**
     * @summary Compares one minute later.
     */
    later() {
        this.step(1)
    }

    /**
     * @summary Explains a refused interaction at the desk.
     * @param {String} text
     */
    notice(text) {
        this.getReference('verdictTitle').text = text
    }

    /**
     * @summary Runs the simulated instrument for the accepted schedule.
     */
    observe() {
        let me  = this,
            arc = me.#live.tasks.get('arc17');

        if (!me.#hold && me.hasBooking && me.inspectSlot({resourceId: arc.resourceId, startDate: arc.startDate}).accepted) {
            me.#runId++;
            me.#observed = true;
            me.presentLive()
        }
    }

    /**
     * @summary Releasing or withdrawing crew clearance also releases the telescope reservation.
     * @param {Object} data
     * @param {Neo.data.Model} data.record
     */
    onClearance({record}) {
        let me = this;

        if (record.id !== 'arc17' || me.#placing) return;

        me.#revision++;
        if (me.#hold) me.cancelRequest(me.#hold);

        if (record.status !== 'booked' && me.hasBooking) {
            let link = me.#live.links.get('read-mosaic');

            if (link) me.#live.links.remove(link);
            me.#live.tasks.get('arc17').set({resourceId: null});

            let mosaic = me.#live.tasks.get('mosaic'),
                length = minuteOf(mosaic.endDate) - minuteOf(mosaic.startDate);

            me.#placing = true;

            try {
                me.sequence.moveTask('mosaic', {startDate: at(me.#mosaicStart), endDate: at(me.#mosaicStart + length)})
            } finally {
                me.#placing = false
            }
        }

        record.set({tags: ['Occultation', '4 min']});
        me.#observed = false;
        me.publishSchedule();
        me.presentLive()
    }

    /**
     * @summary Makes each desk the owner of its independent sequence, records and gesture.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.#live     = {tasks: Neo.create(TaskStore), links: Neo.create(DependencyStore)};
        me.#proposal = {tasks: Neo.create(TaskStore), links: Neo.create(DependencyStore)};
        me.board.planningController = me.scheduler.planningController = me.sequence.planningController = me;
        me.addDomListeners({keydown: me.onDeskKeyDown, scope: me});
        me.scheduler.addDomListeners({resize: me.fitTimeline, scope: me});

        let mast = me.getReference('masthead');

        mast.style = {backgroundImage: `url("${Neo.config.resourcesPath}examples/meridian/observatory.jpg")`};
        me.resetNight()
    }

    /**
     * @summary Escape exits the accessible comparison without committing the highlighted option.
     * @param {Object} event
     * @param {String} event.key
     */
    onDeskKeyDown({key}) {
        if (key === 'Escape' && this.#hold?.keyboard) this.cancelComparison()
    }

    /**
     * @summary Reflects native Gantt edits and cascaded dates in the telescope schedule and signal.
     * @param {Object} data
     * @param {Neo.data.Model} data.record
     */
    onSequenceChange({record}) {
        let me = this;

        if (me.#placing || me.sequence.store !== me.#live.tasks) return;
        if (record.id === 'mosaic') me.#mosaicStart = minuteOf(record.startDate);

        me.#revision++;
        me.#observed = false;
        if (me.#hold) me.cancelRequest(me.#hold);
        me.publishSchedule();
        me.presentLive()
    }

    /**
     * @summary Displays the visible decision and its simulated event samples.
     * @param {Object|null} result
     * @param {String} mode
     */
    present(result, mode) {
        let me     = this,
            title  = result ? (mode === 'observed' ? 'Observation recorded · ' + result.samples + ' samples' :
                mode === 'committed' && result.accepted ? 'Booked · ' + result.short : result.short) : 'Awaiting a telescope',
            detail = result?.detail || (me.board.store.get('arc17').status === 'queue'
                ? 'Move ARC-17 into Cleared for crew approval.' : 'North samples faster. South keeps the mosaic on time.');

        me.getReference('verdict').cls        = ['meridian-verdict', result ? result.accepted ? 'meridian-ok' : 'meridian-refused' : 'meridian-neutral'];
        me.getReference('verdictTitle').text  = title;
        me.getReference('verdictDetail').text = detail;
        me.getReference('signal').reading     = {
            fps     : result?.fps ?? null,
            ingress : result?.ingress ?? false,
            mode    : mode === 'observed' ? 'observed' : 'forecast',
            resource: result?.resource ?? null,
            runId   : mode === 'observed' ? me.#runId : null,
            samples : result?.samples ?? 0,
            start   : result?.start ?? null
        }
    }

    /**
     * @summary Shows a committed slot or the original science window without altering it.
     */
    presentLive() {
        let me     = this,
            arc    = me.#live.tasks.get('arc17'),
            result = arc.resourceId && me.inspectSlot({resourceId: arc.resourceId, startDate: arc.startDate});

        me.getReference('observe').disabled = !result?.accepted || Boolean(me.#hold);
        me.present(result || null, me.#observed ? 'observed' : 'committed')
    }

    /**
     * @summary Compares a candidate against the live night and redraws only when the snapped slot changes.
     * @param {Object} token
     * @param {Object|null} slot
     * @returns {Object|null}
     */
    previewRequest(token, slot) {
        let me = this;

        if (!token || token !== me.#hold) return null;

        if (!slot) {
            token.slot = token.result = null;
            me.showSequence(false);
            me.scheduler.clearCandidate();
            me.presentLive();
            return null
        }

        if (token.slot?.resourceId === slot.resourceId && +token.slot.startDate === +slot.startDate) return token.result;

        let result = me.inspectSlot(slot);

        token.slot   = slot;
        token.result = result;
        me.showSequence(result.accepted);
        if (result.accepted) place(me.sequence, result, me.#mosaicStart);
        me.scheduler.showCandidate(slot, result.accepted, occultation.exposure);
        me.present(result, 'forecast');
        me.getReference('book').disabled = !result.accepted;

        return result
    }

    /**
     * @summary Rebuilds just the resource reservations from the five native tasks; unallocated requests stay on the board.
     */
    publishSchedule() {
        let me     = this,
            tasks  = me.#live.tasks,
            arc    = tasks.get('arc17'),
            mosaic = tasks.get('mosaic'),
            rows   = [
                {id: 'standard', title: 'Flux standard', resourceId: 'south', startDate: at(8), endDate: at(12), cls: ['meridian-standard']},
                {id: 'mosaic', title: mosaic.title, resourceId: 'north', startDate: mosaic.startDate, endDate: mosaic.endDate, cls: ['meridian-mosaic']}
            ];

        if (arc.resourceId) {
            let read = tasks.get('readout');

            rows.push(
                {id: arc.id,  title: 'ARC-17',  resourceId: arc.resourceId, startDate: arc.startDate,  endDate: arc.endDate,  cls: ['meridian-exposure']},
                {id: read.id, title: 'Readout', resourceId: arc.resourceId, startDate: read.startDate, endDate: read.endDate, cls: ['meridian-readout']}
            )
        }

        let store = me.scheduler.eventStore;

        for (let row of [...store.items]) if (!rows.some(next => next.id === row.id)) store.remove(row);

        for (let row of rows) {
            let existing = store.get(row.id);

            if (existing) existing.set(row); else store.add(row)
        }
    }

    /**
     * @summary Restores the original night and retires any pending comparison.
     */
    resetNight() {
        let me = this;

        me.#revision++;
        if (me.#hold) me.board.sortZone?.invalidateRequest(me.#hold);
        me.#hold        = null;
        me.#observed    = false;
        me.#mosaicStart = 13;
        me.#live.tasks.clear();
        me.#live.tasks.add(initialTasks());
        me.#live.links.clear();
        me.#live.links.add(initialLinks());
        me.showSequence(false);
        me.board.store.clear();
        me.board.store.add(initialCards());
        me.getReference('comparison').hidden = true;
        me.scheduler.clearCandidate();
        me.publishSchedule();
        me.presentLive()
    }

    /**
     * @summary Reselects the live sequence or its isolated rehearsal records and marks committed starts.
     * @param {Boolean} proposed
     */
    showSequence(proposed) {
        let me    = this,
            chart = me.sequence,
            pair  = proposed ? me.#proposal : me.#live;

        if (chart.store === pair.tasks) return;

        let selected = chart.view.selectedRows.slice();

        chart.baseline        = proposed ? me.#live.tasks : null;
        chart.store           = pair.tasks;
        chart.dependencyStore = pair.links;
        // Both stores intentionally use the same task keys. Rebind pooled rows to this store's records.
        chart.repaintCells();

        for (let key of selected) if (pair.tasks.get(key)) chart.view.rowSelectionModel?.selectRow(key, true);

        chart.toggleCls('meridian-proposed', proposed);

        let header = me.getReference('sequenceHeading');

        header.getVdomRoot().cn[1].text = proposed ? 'Forecast · ticks mark committed starts' : 'Guide lock moves its successors';
        header.update()
    }

    /**
     * @summary Snapshots the small live sequence and its constraints so a changed night cannot accept an old preview.
     * @returns {Object}
     */
    snapshotNight() {
        let me = this;

        return {
            links      : me.#live.links.items.map(({id, fromId, toId, type, lag, lagUnit}) => ({id, fromId, toId, type, lag, lagUnit})),
            mosaicStart: me.#mosaicStart,
            stage      : me.board.store.get('arc17').status,
            tasks      : me.#live.tasks.items.map(({id, title, startDate, endDate, resourceId}) =>
                ({id, title, startDate, endDate, resourceId, durationUnit: 'minute', isLeaf: true, parentId: null}))
        }
    }

    /**
     * @summary Moves the compared start by one minute.
     * @param {Number} minutes
     */
    step(minutes) {
        let me = this;

        if (!me.#hold?.keyboard) return;

        let {slot} = me.#hold;

        me.previewRequest(me.#hold, {...slot, startDate: at(Math.max(8, Math.min(32, minuteOf(slot.startDate) + minutes)))})
    }

    /**
     * @summary Compares the other instrument's suggested slot, leaving the plan untouched.
     */
    switchScope() {
        let me = this;

        if (!me.#hold?.keyboard) return;

        let north = me.#hold.slot.resourceId !== 'north';

        me.previewRequest(me.#hold, {resourceId: north ? 'north' : 'south', startDate: at(north ? 13 : 12)})
    }

    /**
     * @summary A keyboard-accessible control for the planning desk.
     * @param {Object} data
     * @param {String} [data.cls='meridian-secondary']
     * @param {String} data.handler
     * @param {String} data.text
     * @returns {Object}
     */
    static button({cls='meridian-secondary', handler, text}) {
        return {
            module   : Button,
            cls      : [cls],
            handler  : 'up.' + handler,
            reference: handler,
            text
        }
    }

    /**
     * @summary A panel heading that identifies a native planning surface.
     * @param {String} title
     * @param {String} detail
     * @returns {Object}
     */
    static heading(title, detail) {
        return {
            cls : ['meridian-section'],
            vdom: {
                cn: [
                    {tag: 'h2', text: title},
                    {tag: 'small', text: detail}
                ]
            }
        }
    }
}

export default Neo.setupClass(Observatory);
