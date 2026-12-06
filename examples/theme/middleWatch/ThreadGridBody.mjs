import GridBody      from '../../../src/grid/Body.mjs';
import WatchTimeline from './WatchTimeline.mjs';

/**
 * @summary The rows of the open threads. A row names what its record is, so the sheet can set an area apart, let a
 * tied thread go quiet and mark a check the clock has reached, and a value that differs from its record's saved one
 * keeps the modified-cell corner.
 *
 * @class Neo.examples.theme.middleWatch.ThreadGridBody
 * @extends Neo.grid.Body
 */
class ThreadGridBody extends GridBody {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.middleWatch.ThreadGridBody'
         * @protected
         */
        className: 'Neo.examples.theme.middleWatch.ThreadGridBody',
        /**
         * The ship's clock as `HH:MM`. The desk moves it with the watch.
         * @member {String|null} clock_=null
         * @reactive
         */
        clock_: null,
        /**
         * @member {Boolean} highlightModifiedCells=true
         */
        highlightModifiedCells: true
    }

    /**
     * Triggered after the clock config got changed.
     * A row changes only when the clock passes its next check, so a minute that passes none repaints nothing and
     * leaves an open cell editor alone.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetClock(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && (!value || !oldValue || me.store?.getThreads().some(({nextCheck}) =>
            WatchTimeline.isDue(nextCheck, value) !== WatchTimeline.isDue(nextCheck, oldValue)))) {
            me.view?.createViewData(false, true)
        }
    }

    /**
     * @summary Adds `mw-area` to an area's row, `mw-carried` or `mw-tied` to a thread's, and `mw-due` to a thread
     * whose next check the clock has reached.
     * @param {Neo.data.Record} record
     * @param {Number}          rowIndex
     * @returns {String[]}
     */
    getRowClass(record, rowIndex) {
        let cls     = super.getRowClass(record, rowIndex),
            {clock} = this;

        if (!record.isLeaf) {
            cls.push('mw-area')
        } else {
            record.state !== 'open' && cls.push('mw-' + record.state);
            clock && WatchTimeline.isDue(record.nextCheck, clock) && cls.push('mw-due')
        }

        return cls
    }
}

export default Neo.setupClass(ThreadGridBody);
