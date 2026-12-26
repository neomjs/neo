import EventModel from '../../../src/timeline/model/Event.mjs';

const SHOP_CHECK_MS = Date.parse('2026-11-09T05:30:00Z');

/**
 * @summary Event model extending `Neo.timeline.model.Event` with print-run customer, quantity, deadline, and derived status.
 * @class Neo.examples.scheduler.barRenderer.PrintJobModel
 * @extends Neo.timeline.model.Event
 */
class PrintJobModel extends EventModel {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.barRenderer.PrintJobModel'
         * @protected
         */
        className: 'Neo.examples.scheduler.barRenderer.PrintJobModel',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'customer', type: 'String', defaultValue: ''},
            {name: 'quantity', type: 'String', defaultValue: ''},
            {name: 'dueDate',  type: 'Date'},
            {
                name     : 'status',
                type     : 'String',
                depends  : ['percentDone', 'startDate', 'endDate', 'dueDate'],
                calculate: data => PrintJobModel.deriveJobStatus(data)
            }
        ]
    }

    /**
     * @summary Derives a print job's schedule status (`'on-time' | 'at-risk' | 'late'`) from completion progress and customer due time.
     * @param {Object} job
     * @returns {'on-time'|'at-risk'|'late'}
     */
    static deriveJobStatus(job) {
        let
            pct     = Number(job?.percentDone) || 0,
            startMs = job?.startDate instanceof Date ? job.startDate.getTime() : Date.parse(job?.startDate),
            endMs   = job?.endDate   instanceof Date ? job.endDate.getTime()   : Date.parse(job?.endDate),
            dueMs   = job?.dueDate   instanceof Date ? job.dueDate.getTime()   : Date.parse(job?.dueDate);

        if (pct >= 100) {
            return 'on-time'
        }

        if (endMs > dueMs || dueMs <= SHOP_CHECK_MS) {
            return 'late'
        }

        let
            slackHours  = (dueMs - endMs) / 3_600_000,
            elapsedFrac = startMs < SHOP_CHECK_MS
                ? Math.min(1, (SHOP_CHECK_MS - startMs) / Math.max(1, endMs - startMs))
                : 0;

        if (slackHours <= 2 || elapsedFrac * 100 - pct >= 25) {
            return 'at-risk'
        }

        return 'on-time'
    }
}

export default Neo.setupClass(PrintJobModel);
