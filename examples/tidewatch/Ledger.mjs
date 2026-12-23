import Base from '../../src/core/Base.mjs';

/**
 * @summary Owns the fictional watch and guards the single write from a pane-local proposal.
 * @class Neo.examples.tidewatch.Ledger
 * @extends Neo.core.Base
 * @singleton
 */
class Ledger extends Base {
    static config = {
        /** @member {String} className='Neo.examples.tidewatch.Ledger' */
        className: 'Neo.examples.tidewatch.Ledger',
        /** @member {Boolean} singleton=true */
        singleton: true,
        /**
         * @member {Object} snapshot_={revision:0, start:510}
         * @reactive
         */
        snapshot_: {revision: 0, start: 510}
    }

    /**
     * @summary Simulates another dispatcher publishing an updated watch, without moving the boat.
     */
    advance() {
        let me = this;
        me.snapshot = {...me.snapshot, revision: me.snapshot.revision + 1}
    }

    /**
     * @summary Returns every changed slot accepted by the same ledger validation used for filing.
     * @returns {Number[]}
     */
    allowedStarts() {
        return Array.from({length: 12}, (_, index) => 505 + index * 5).filter(start => start !== this.snapshot.start)
    }

    /**
     * @summary Puts a deliberate short label on bars which cannot fit the full visit name.
     * @param {Object} bar
     * @param {String} bar.title
     * @param {Number} bar.width
     * @returns {String}
     */
    barLabel({title, width}) {
        return width >= 150 ? title : width >= 80 ? title.replace(' (pinned)', '') : title.charAt(0)
    }

    /**
     * @summary Converts a minute of the synthetic watch to a stable, UTC calendar value.
     * @param {Number} minute
     * @returns {String}
     */
    dateAt(minute) {
        return new Date(Date.UTC(2026, 11, 14, 0, minute)).toISOString()
    }

    /**
     * @summary Files an accepted move exactly once against the revision the proposal was based on.
     * @param {Object} proposal
     * @returns {Boolean}
     */
    file(proposal) {
        let me = this, {snapshot} = me;
        if (!proposal || proposal.revision !== snapshot.revision || !me.isAllowedStart(proposal.start)) return false;

        me.snapshot = {revision: snapshot.revision + 1, start: proposal.start};
        return true
    }

    /**
     * @summary Formats a displayed watch time independently of the browser time zone.
     * @param {Number} minute
     * @returns {String}
     */
    formatTime(minute) {
        return this.dateAt(minute).slice(11, 16)
    }

    /**
     * @summary Accepts a changed, five-minute slot whose whole 25-minute visit stays inside the access window.
     * @param {Number} start
     * @returns {Boolean}
     */
    isAllowedStart(start) {
        return this.allowedStarts().includes(start)
    }

    /**
     * @summary Derives read-only pane data; view stores never serve as the writer.
     * @returns {Object[]}
     */
    rows() {
        let me = this, {start} = me.snapshot;
        return [
            {id: 'jetty', title: 'North Jetty (pinned)', resourceId: 'tern', leaf: true, isLeaf: true, status: 'filed',
                startDate: me.dateAt(485), endDate: me.dateAt(500), booking: '08:05 UTC · pinned'},
            {id: 'weir', title: 'South Weir', resourceId: 'heron', leaf: true, isLeaf: true, status: 'filed',
                startDate: me.dateAt(start), endDate: me.dateAt(start + 25), booking: me.formatTime(start) + ' UTC'}
        ]
    }
}

export default Neo.setupClass(Ledger);
