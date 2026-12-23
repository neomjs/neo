import Button    from '../../src/button/Base.mjs';
import Component from '../../src/component/Base.mjs';
import Container from '../../src/container/Base.mjs';
import Ledger    from './Ledger.mjs';
import Schedule  from './Schedule.mjs';
import Select    from '../../src/form/field/Select.mjs';

/**
 * @summary Owns the unfiled proposal so Dock reparenting can move it without creating a second writer.
 * @class Neo.examples.tidewatch.SchedulePane
 * @extends Neo.container.Base
 */
class SchedulePane extends Container {
    static config = {
        /** @member {String} className='Neo.examples.tidewatch.SchedulePane' */
        className: 'Neo.examples.tidewatch.SchedulePane',
        /** @member {String[]} cls Scopes the example styling and browser assertions. */
        cls: ['tidewatch-scheduler-pane'],
        /** @member {Object[]} items Composes the action row and the native Scheduler. */
        items: [
            {module: Component, reference: 'status', role: 'status', flex: 'none'},
            {module: Container, flex: 'none', layout: {ntype: 'hbox', align: 'end', wrap: 'wrap'}, items: [
                {
                    module      : Select,
                    customizable: false,
                    labelText   : 'Proposed South Weir slot UTC',
                    listeners   : {userChange: 'up.onSelectStart'},
                    reference   : 'slot',
                    width       : 210
                },
                {module: Container, flex: 'none', layout: {ntype: 'hbox', align: 'center'}, items: [
                    {module: Button, text: 'File this move', reference: 'file', disabled: true, handler: 'up.onFile'},
                    {module: Button, text: 'Discard draft', reference: 'discard', disabled: true, handler: 'up.onDiscard'}
                ]}
            ]},
            {module: Schedule, flex: 1, listeners: {proposeMove: 'up.onPropose'}}
        ],
        /** @member {Object} layout Stacks the example views vertically. */
        layout: {ntype: 'vbox', align: 'stretch'}
    }

    /** @member {Object|null} */
    #proposal = null

    /** @member {String} */
    #notice = ''

    /** @member {Number|null} The filed slot that seeded the native options. */
    slotOptionsStart = null

    /**
     * @summary Watches the filed revision so a proposal cannot silently become current again.
     */
    onAfterConstructed() {
        super.onAfterConstructed();
        let me = this;
        me.refreshStatus();
        me.observeConfig(Ledger, 'snapshot', () => me.refreshStatus())
    }

    /**
     * @summary Discards only the local proposal.
     */
    onDiscard() {
        let me = this;
        me.#proposal = null;
        me.#notice   = '';
        me.refreshStatus()
    }

    /**
     * @summary Asks the ledger to commit a single valid, current proposal.
     */
    onFile() {
        let me       = this,
            proposal = me.#proposal;
        me.#proposal = null;
        if (!Ledger.file(proposal)) {
            me.#proposal = proposal;
            me.refreshStatus();
            return
        }

        me.#notice = 'Move filed at R' + Ledger.snapshot.revision + '.';
        me.refreshStatus()
    }

    /**
     * @summary Records a same-crew, unpinned move inside the access window without filing it.
     * @param {Object} move
     * @param {String} move.id
     * @param {Number} move.start
     * @param {String} move.resourceId
     */
    onPropose({id, start, resourceId}) {
        let me = this;
        me.#proposal = null;
        if (id === 'jetty') {
            me.#notice = 'North Jetty is pinned.';
        } else if (id !== 'weir' || resourceId !== 'heron' || !Ledger.isAllowedStart(start)) {
            me.#notice = 'Choose a different five-minute slot inside the South Weir access window.';
        } else {
            me.#proposal = {revision: Ledger.snapshot.revision, start};
            me.#notice   = ''
        }

        me.refreshStatus()
    }

    /**
     * @summary Stages any legal exact slot without dragging or filing.
     * @param {Object} data
     * @param {Number|null} data.value
     */
    onSelectStart({value}) {
        if (value === null) this.onDiscard();
        else this.onPropose({id: 'weir', start: value, resourceId: 'heron'})
    }

    /**
     * @summary Displays committed time separately from the tentative move and disables stale filing.
     */
    refreshStatus() {
        let me       = this,
            proposal = me.#proposal,
            snapshot = Ledger.snapshot,
            slot     = me.getReference('slot'),
            stale    = proposal && proposal.revision !== snapshot.revision,
            detail   = stale ? 'The watch changed. Discard this stale draft.'
                : proposal ? 'Draft ' + Ledger.formatTime(proposal.start) + ' UTC, not filed.'
                : me.#notice,
            value    = proposal?.start ?? null;
        if (me.slotOptionsStart !== snapshot.start) {
            me.slotOptionsStart = snapshot.start;
            slot.set({options: Ledger.allowedStarts().map(id => ({id, name: Ledger.formatTime(id)})), value})
        } else {
            slot.value = value
        }
        me.getReference('status').text      = 'Filed ' + Ledger.formatTime(snapshot.start) + ' UTC · R' + snapshot.revision + '. ' + detail;
        me.getReference('file').disabled    = !proposal || !!stale;
        me.getReference('discard').disabled = !proposal
    }
}

export default Neo.setupClass(SchedulePane);
