import ThreadModel      from './ThreadModel.mjs';
import TreeStore        from '../../../src/data/TreeStore.mjs';
import {areas, threads} from './logbook.mjs';

/**
 * @summary The watch's record as a tree: four areas and the threads below them.
 *
 * The store owns what "kept" means. An edit leaves a thread's saved values untouched, so its record reports the
 * edited fields as modified (`getOpenEdits()`). `keep()` accepts a record's current values as its new saved values,
 * `tie()` closes a thread and keeps it, and `keepAll()` is the handover: every open edit is kept at once. The store
 * also counts the threads still open below each area (`openCount`), which decides whether the area shows its quiet
 * sentence.
 *
 * @class Neo.examples.theme.middleWatch.ThreadStore
 * @extends Neo.data.TreeStore
 */
class ThreadStore extends TreeStore {
    /**
     * The fields a watchkeeper edits. Tree bookkeeping such as `collapsed` never counts as an open edit.
     * @member {String[]} editableFields=['heldBy','limit','nextCheck','note','planned','reading','state']
     * @static
     */
    static editableFields = ['heldBy', 'limit', 'nextCheck', 'note', 'planned', 'reading', 'state']

    static config = {
        /**
         * @member {String} className='Neo.examples.theme.middleWatch.ThreadStore'
         * @protected
         */
        className: 'Neo.examples.theme.middleWatch.ThreadStore',
        /**
         * @member {Neo.data.Model} model=ThreadModel
         */
        model: ThreadModel
    }

    /**
     * The saved values of each thread's editable fields, by thread id. A record tells whether a field differs from
     * its saved value, not what that value is; a form field needs the value as its clean baseline.
     * @member {Map} saved
     * @protected
     */
    saved = new Map()

    /**
     * @summary Fresh rows for one desk: each area, expanded, followed by its threads.
     * @returns {Object[]}
     */
    static createNodes() {
        return areas.flatMap(area => {
            let rows = threads.filter(thread => thread.parentId === area.id);

            return [{
                ...area,
                collapsed: false,
                isLeaf   : false,
                openCount: rows.filter(thread => thread.state !== 'tied').length,
                parentId : null
            }, ...rows.map(thread => ({
                ...thread,
                isLeaf: true,
                log   : thread.log.map(entry => ({...entry}))
            }))]
        })
    }

    /**
     * @summary Counts the threads by state.
     * @returns {{carried: Number, open: Number, tied: Number}}
     */
    getCounts() {
        let counts = {carried: 0, open: 0, tied: 0};

        this.getThreads().forEach(thread => {
            counts[thread.state]++
        });

        return counts
    }

    /**
     * @summary The editable fields of a record whose current value differs from its saved one.
     * @param {Neo.data.Record} record
     * @returns {String[]}
     */
    getOpenEdits(record) {
        return ThreadStore.editableFields.filter(name => record.isModifiedField(name))
    }

    /**
     * @summary The saved value of one editable field of a thread.
     * @param {Neo.data.Record} record
     * @param {String}          name
     * @returns {*}
     */
    getSavedValue(record, name) {
        return this.saved.get(record.id)?.[name]
    }

    /**
     * @summary Every thread as a record, area by area, collapsed areas included.
     * @param {String} [areaId] Limits the result to one area
     * @returns {Neo.data.Record[]}
     */
    getThreads(areaId) {
        let me = this;

        return areas
            .filter(area => !areaId || area.id === areaId)
            .flatMap(area => me.getChildren(area.id).map(row => me.get(me.getKey(row))))
    }

    /**
     * @summary Accepts a record's current values as its saved values: its open edits are kept.
     * @param {Neo.data.Record} record
     * @returns {Boolean} Whether there was an open edit to keep
     */
    keep(record) {
        let me     = this,
            fields = {};

        me.getOpenEdits(record).forEach(name => {
            fields[name] = record[name]
        });

        if (Object.keys(fields).length < 1) {
            return false
        }

        record.reset(fields);
        me.snapshot(record);

        return true
    }

    /**
     * @summary The handover: keeps every open edit of every thread.
     * @returns {Number} The number of threads that had an open edit
     */
    keepAll() {
        return this.getThreads().filter(record => this.keep(record)).length
    }

    /**
     * @summary Keeps an area's `openCount` in step when one of its threads changes state.
     * @param {Object}          data
     * @param {Object[]}        data.fields
     * @param {Neo.data.Record} data.record
     */
    onRecordChange(data) {
        super.onRecordChange(data);

        let {fields, record} = data;

        if (record?.isLeaf && fields?.some(field => field.name === 'state')) {
            this.updateOpenCount(record.parentId)
        }
    }

    /**
     * @summary Remembers a thread's current editable values as its saved ones.
     * @param {Neo.data.Record} record
     */
    snapshot(record) {
        let values = {};

        ThreadStore.editableFields.forEach(name => {
            values[name] = record[name]
        });

        this.saved.set(record.id, values)
    }

    /**
     * @summary Remembers the saved values of every thread. Called once the watch's rows are loaded.
     */
    snapshotAll() {
        this.getThreads().forEach(record => this.snapshot(record))
    }

    /**
     * @summary Closes a thread at the given time and keeps it. A tied thread has no next check.
     * @param {Neo.data.Record} record
     * @param {String}          time   `HH:MM` on the ship's clock
     */
    tie(record, time) {
        let me = this;

        record.reset({
            keptAs   : record.keptAs || record.title,
            nextCheck: '',
            state    : 'tied',
            tiedAt   : time
        });

        me.keep(record);
        me.snapshot(record)
    }

    /**
     * @summary Counts the threads below an area that are not tied and stores the number on the area's record.
     * @param {String} areaId
     */
    updateOpenCount(areaId) {
        let me        = this,
            area      = me.get(areaId),
            openCount = me.getThreads(areaId).filter(thread => thread.state !== 'tied').length;

        if (area && area.openCount !== openCount) {
            area.reset({openCount})
        }
    }

    /**
     * @summary Writes one line of the watch's script into its thread: a log line, with a reading when the line
     * carries a value, the check planned next, and the tie when the line closes the thread. What it writes stays an
     * open edit, as a watchkeeper's does, until the thread is tied or the watch is handed over.
     * @param {Object}  entry
     * @param {String}  entry.at          `HH:MM` on the ship's clock
     * @param {String}  entry.id          The thread's id
     * @param {String}  [entry.keptAs]    The thread's line in the kept list, with `tie`
     * @param {String}  [entry.nextCheck] `HH:MM`
     * @param {String}  [entry.note]      The note for the relief; a note the visitor edited and has not kept stays
     * @param {String}  entry.text        The log line
     * @param {Boolean} [entry.tie]       True closes the thread at `at`
     * @param {Number}  [entry.value]     A reading
     * @returns {Neo.data.Record|null} The thread, or null when the store holds none under that id or it is tied
     */
    write({at, id, keptAs, nextCheck, note, text, tie, value}) {
        let me     = this,
            record = me.get(id),
            fields;

        if (!record || record.state === 'tied') {
            return null
        }

        fields = {log: [...record.log, value == null ? {text, time: at} : {text, time: at, value}]};

        if (value != null) {
            fields.reading = value
        }

        if (nextCheck != null) {
            fields.nextCheck = nextCheck
        }

        if (note != null && !record.isModifiedField('note')) {
            fields.note = note
        }

        if (tie && keptAs) {
            fields.keptAs = keptAs
        }

        record.set(fields);

        tie && me.tie(record, at);

        return record
    }
}

export default Neo.setupClass(ThreadStore);
