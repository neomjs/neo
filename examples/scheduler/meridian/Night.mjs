import Base from '../../../src/core/Base.mjs';

/**
 * @summary The simulated instrument limits, initial sequence and allocation rules for one observing night.
 * Both the projected and committed sequences use the native Gantt writer for dependent task dates.
 *
 * Five views share one night, so it is a singleton: importers call its methods on the instance, which keeps
 * them reachable for subclasses and `Neo.overwrites`.
 *
 * @class Neo.examples.scheduler.meridian.Night
 * @extends Neo.core.Base
 * @singleton
 */
class Night extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.meridian.Night'
         * @protected
         */
        className: 'Neo.examples.scheduler.meridian.Night',
        /**
         * 22:00 UTC on the observing night, in milliseconds since the Unix epoch. Fixture times count minutes from it.
         * @member {Number} epoch=Date.UTC(2026, 10, 23, 22)
         */
        epoch: Date.UTC(2026, 10, 23, 22),
        /**
         * The occultation window and the exposure length, in minutes past 22:00 UTC.
         * @member {Object} occultation={start: 14, end: 16, exposure: 4}
         */
        occultation: {start: 14, end: 16, exposure: 4},
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * The telescopes of this run and their camera frame rates.
         * @member {Object[]} telescopes
         */
        telescopes: [
            {id: 'north', name: 'North · 5 fps', fps: 5},
            {id: 'south', name: 'South · 2 fps', fps: 2}
        ]
    }

    /**
     * @summary Converts minutes from 22:00 UTC to the Gantt and Scheduler time base.
     * @param {Number} minute Minutes past 22:00 UTC
     * @returns {Date}
     */
    at(minute) {
        return new Date(this.epoch + minute * 60000)
    }

    /**
     * @summary Returns separate geometry configs with matching UTC and snap for both native timeline views.
     * @returns {Object}
     */
    axis() {
        return {
            timeAxis       : {start: this.at(8), end: this.at(36), timeZone: 'UTC', tickUnit: 'minute', tickStep: 4, pxPerMinute: 21, snapMinutes: 1},
            minimumDuration: 1, majorTickUnit: 'hour',
            majorFormatter : () => '23 NOV   /   UTC', minorFormatter: tick => tick.date.toISOString().slice(11, 16)
        }
    }

    /**
     * @summary Formats a fixture time as a UTC clock label.
     * @param {Number} minute Minutes past 22:00 UTC
     * @returns {String}
     */
    clock(minute) {
        return this.at(minute).toISOString().slice(11, 16)
    }

    /**
     * @summary Evaluates this run's immutable shutter window and programme constraints at a candidate slot.
     * @param {Object} slot   Resource and snapped start date
     * @param {Object} inputs Current guide end, crew clearance and North's unshifted mosaic reservation (minutes)
     * @returns {Object} Timing, samples during occultation and a human-readable disposition
     */
    evaluateSlot({resourceId, startDate}, {cleared, guideEnd, mosaicStart, mosaicDuration}) {
        let me          = this,
            occultation = me.occultation,
            scope       = me.telescopes.find(row => row.id === resourceId),
            start       = me.minuteOf(startDate), end = start + occultation.exposure, release = end + 4,
            overlap     = Math.max(0, Math.min(end, occultation.end) - Math.max(start, occultation.start)),
            samples     = Math.round(overlap * 60 * (scope?.fps || 0)),
            ingress     = start <= occultation.start && end >= occultation.end,
            conflict    = resourceId === 'north' && start < mosaicStart + mosaicDuration && release > mosaicStart,
            delay       = conflict ? release - mosaicStart : 0,
            resource    = scope?.name.split(' · ')[0] || 'Unknown',
            reason;

        if (!scope || !Number.isInteger(start) || start < 8 || release > 36) reason = 'Outside this observing run';
        else if (!cleared) reason = 'Crew clearance required';
        else if (start < guideEnd) reason = 'Guide lock is still in progress';
        else if (resourceId === 'south' && start < 12) reason = 'Flux standard has the South camera until 22:12';
        else if (!ingress) reason = start > 14 ? 'Misses ingress at 22:14' : 'Ends before egress at 22:16';

        return {
            accepted: !reason, short: reason || `${resource} · ${samples} samples`, resource, resourceId,
            start, end, release, fps: scope?.fps || 0, samples, ingress, delay,
            detail: reason ? `${reason}. ${samples} of ${(scope?.fps || 0) * 120} event samples.` :
                `${me.clock(start)}–${me.clock(end)} UTC · ${scope.fps} fps · camera free ${me.clock(release)}. ` +
                (delay ? `North mosaic starts ${me.clock(mosaicStart + delay)}, ${delay} min later.` : 'North mosaic keeps its slot.')
        }
    }

    /**
     * @summary Paints the fixed physical event in the shared UTC coordinates of a native timeline row.
     * @param {Neo.timeline.TimeAxis} timeAxis
     * @returns {Object}
     */
    eventBand(timeAxis) {
        let me          = this,
            occultation = me.occultation,
            left        = timeAxis.dateToOffset(me.at(occultation.start));

        return {cls: ['meridian-event-window'], 'aria-hidden': 'true',
            style: {position: 'absolute', pointerEvents: 'none', left: left + 'px', width: (timeAxis.dateToOffset(me.at(occultation.end)) - left) + 'px'}}
    }

    /**
     * @summary Seeds observing requests and the other programmes on the desk.
     * @returns {Object[]}
     */
    initialCards() {
        return [
            {id: 'bias', title: 'Bias library', status: 'queue', tags: ['Calibration'], color: '#9daabc'},
            {id: 'arc17', title: 'ARC-17', status: 'cleared', tags: ['Occultation', '4 min'], color: '#7ce5ce'},
            {id: 'mosaic', title: 'Galaxy mosaic', status: 'booked', tags: ['North'], color: '#f2bf75'},
            {id: 'standard', title: 'Flux standard', status: 'booked', tags: ['South'], color: '#a0a3ed'}
        ].map((card, order) => ({...card, order: (order + 1) * 1000}))
    }

    /**
     * @summary Returns independent dependency data for the native chart.
     * @returns {Object[]}
     */
    initialLinks() {
        return [
            {id: 'guide-arc', fromId: 'guide', toId: 'arc17', type: 'FS', lag: 2, lagUnit: 'minute'},
            {id: 'arc-read', fromId: 'arc17', toId: 'readout', type: 'FS'},
            {id: 'mosaic-stack', fromId: 'mosaic', toId: 'stack', type: 'FS'}
        ]
    }

    /**
     * @summary Seeds the readout chain and the North mosaic's reduction chain.
     * @returns {Object[]}
     */
    initialTasks() {
        return [
            ['guide',   'Guide lock',      8, 10, null],
            ['arc17',   'ARC-17 exposure', 12, 16, null],
            ['readout', 'Detector read',   16, 20, null],
            ['mosaic',  'North mosaic',    13, 21, 'north'],
            ['stack',   'Stack frames',    21, 25, null]
        ].map(([id, title, start, end, resourceId]) => ({
            id, title, isLeaf: true, parentId: null, startDate: this.at(start), endDate: this.at(end), resourceId, durationUnit: 'minute'
        }))
    }

    /**
     * @summary Reads minutes past 22:00 UTC on this observing night.
     * @param {Date|String} date
     * @returns {Number}
     */
    minuteOf(date) {
        return (new Date(date).getTime() - this.epoch) / 60000
    }

    /**
     * @summary Places an accepted allocation using the same native task writer on either chart. Only the collision
     * policy is specific to the observatory. FS successors and the dependency lines follow the engine.
     * @param {Object}              data
     * @param {Neo.gantt.Container} data.chart       The chart that receives the allocation
     * @param {Number}              data.mosaicStart The North programme's desired time before any displacement
     * @param {Object}              data.proposal    An accepted result of evaluateSlot()
     */
    place({chart, mosaicStart, proposal}) {
        let me                              = this,
            {resourceId, start, end, delay} = proposal,
            tasks                           = chart.store,
            links                           = chart.dependencyStore,
            mosaic                          = tasks.get('mosaic'),
            length                          = me.minuteOf(mosaic.endDate) - me.minuteOf(mosaic.startDate),
            readLink                        = links.get('read-mosaic');

        // Releasing North should return the mosaic to its preferred reservation.
        if (readLink) links.remove(readLink);
        links.get('guide-arc').set({lag: start - me.minuteOf(tasks.get('guide').endDate)});
        chart.moveTask('arc17', {startDate: me.at(start), endDate: me.at(end), fields: {resourceId}}, {source: 'allocation'});
        if (delay) links.add({id: 'read-mosaic', fromId: 'readout', toId: 'mosaic', type: 'FS'});
        chart.moveTask('mosaic', {startDate: me.at(mosaicStart + delay), endDate: me.at(mosaicStart + delay + length)}, {source: 'allocation'})
    }
}

export default Neo.setupClass(Night);
