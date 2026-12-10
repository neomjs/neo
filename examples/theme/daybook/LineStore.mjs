import LineModel  from './LineModel.mjs';
import Store      from '../../../src/data/Store.mjs';
import {standing} from './standing.mjs';

/**
 * @summary The lines of the page, and what "kept" means for them.
 *
 * A line is kept while its values equal the ones it was last kept with. A line the store was loaded with is kept
 * from the start; a line that is pencilled in is made empty and then filled, so every filled value is pencil, and it
 * has no kept values until Keep. `keep()` accepts the pencil of every line that has a source, `erase()` takes the pencil
 * off: an edited line goes back to the values it was last kept with, a line that was never kept leaves the page. A
 * record tells that a value differs from its kept one, not what that value was, so the store remembers those values.
 *
 * @class Neo.examples.theme.daybook.LineStore
 * @extends Neo.data.Store
 */
class LineStore extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.daybook.LineStore'
         * @protected
         */
        className: 'Neo.examples.theme.daybook.LineStore',
        /**
         * @member {Object[]} data=standing
         */
        data: standing,
        /**
         * @member {Neo.data.Model} model=LineModel
         */
        model: LineModel
    }

    /**
     * The values each line was last kept with, by the key of the line.
     * @member {Map} kept
     * @default new Map()
     * @protected
     */
    kept = new Map()

    /**
     * @summary Remembers the values of every line the store was loaded with: they are the kept ones.
     * @param {Object[]|null} value    The lines that were loaded
     * @param {Object[]|null} oldValue The lines they replace
     * @protected
     */
    afterSetData(value, oldValue) {
        super.afterSetData(value, oldValue);

        let me = this;

        me.configsApplied && me.items.forEach(record => me.snapshot(record))
    }

    /**
     * @summary Takes the pencil off: an edited line returns to the values it was last kept with, a line that was never
     * kept leaves the page. Kept values stay as they are.
     */
    erase() {
        let me      = this,
            removed = [];

        me.getPencilled().forEach(record => {
            let values = me.kept.get(me.getKey(record));

            values ? record.reset(values) : removed.push(record)
        });

        removed.length > 0 && me.asContinuation(() => me.remove(removed))
    }

    /**
     * @summary The lines with a value that is not kept yet, in the order of the page.
     * @returns {Neo.data.Model[]}
     */
    getPencilled() {
        return this.items.filter(record => record.isModified)
    }

    /**
     * @summary Counts the lines the page speaks about: kept, in pencil and still without a source, and the commits
     * that stand behind the kept ones. A line in pencil adds none, and neither does a line without a number.
     * @returns {{kept: Number, pencil: Number, total: Number, unsourced: Number}}
     */
    getTally() {
        let me        = this,
            lines     = me.items,
            pencilled = me.getPencilled();

        return {
            kept     : lines.length - pencilled.length,
            pencil   : pencilled.length,
            total    : lines.reduce((sum, record) => sum + (record.isModified ? 0 : record.commits || 0), 0),
            unsourced: pencilled.filter(record => !me.hasSource(record)).length
        }
    }

    /**
     * @summary Whether a line names a source: nothing is kept without one.
     * @param {Neo.data.Model} record The line
     * @returns {Boolean}
     */
    hasSource(record) {
        return String(record.source ?? '').trim() !== ''
    }

    /**
     * @summary Keeps the pencil of every line that has a source. A line without one stays in pencil.
     * @returns {Neo.data.Model[]} The lines that stay in pencil because they have no source
     */
    keep() {
        let me      = this,
            refused = [];

        me.getPencilled().forEach(record => {
            me.hasSource(record) ? record.reset(me.snapshot(record)) : refused.push(record)
        });

        return refused
    }

    /**
     * @summary Writes a new line on the next row, numbered one past the highest number on the page: a number a
     * removed line left is not given again. The line is made empty and then filled, so every value in it is pencil,
     * and it does not scroll the page.
     * @param {Object} line               What the slip held, or a line the page opens with
     * @param {Number} [line.commits]     The commits that stand behind it, when it is a commit's line
     * @param {String} line.date          The day the line is written, `YYYY-MM-DD`
     * @param {String} line.entry         What the line says
     * @param {String} [line.kind='note'] What kind of line it is
     * @param {String} [line.source]      Where it comes from, when it names a source
     * @returns {Neo.data.Model} The new line
     */
    pencil({commits, date, entry, kind = 'note', source}) {
        let me     = this,
            record = me.createRecord({}),
            last   = Math.max(0, ...me.items.map(item => Number(item.no) || 0)),
            line   = {date, entry, kind, no: String(last + 1).padStart(3, '0')};

        commits && (line.commits = commits);
        source  && (line.source  = source);

        record.setSilent(line);
        me.asContinuation(() => me.add(record));

        return record
    }

    /**
     * @summary Remembers the current values of a line, without its key, as the ones it was kept with.
     * @param {Neo.data.Model} record The line
     * @returns {Object} The values
     */
    snapshot(record) {
        let me     = this,
            values = record.toJSON();

        delete values[me.getKeyProperty()];
        me.kept.set(me.getKey(record), values);

        return values
    }
}

export default Neo.setupClass(LineStore);
