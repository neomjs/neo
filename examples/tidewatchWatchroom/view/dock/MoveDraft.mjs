import Button              from '../../../../src/button/Base.mjs';
import Component           from '../../../../src/component/Base.mjs';
import Container           from '../../../../src/container/Base.mjs';
import Select              from '../../../../src/form/field/Select.mjs';
import Text                from '../../../../src/form/field/Text.mjs';
import Scenario, {crews}   from '../../shift/Scenario.mjs';
import Shift               from '../../shift/Shift.mjs';
import ShiftLedger         from '../../shift/ShiftLedger.mjs';
import RelaySchedulerLogic from './RelaySchedulerLogic.mjs';

/**
 * @summary Keeps the three live inputs mounted while the booking and its guard are recalculated.
 * @class Neo.examples.tidewatchWatchroom.view.dock.MoveDraft
 */
class MoveDraft extends Container {
    static config = {
        /** @member {String} className */
        className: 'Neo.examples.tidewatchWatchroom.view.dock.MoveDraft',
        /** @member {String[]} cls */
        cls: ['tw-move-draft'],
        /** @member {Object[]} items */
        items: [{
            module: Container,
            cls   : ['tw-move-mast'],
            layout: null,
            items : [{
                module   : Component,
                reference: 'mast',
                vdom     : {cn: [{tag: 'strong'}, {tag: 'span', cls: ['tw-move-caption']}]}
            }, {
                module   : Button,
                reference: 'propose',
                cls      : ['tw-move-secondary'],
                text     : 'Propose move for selected visit',
                handler  : 'up.onPropose'
            }, {
                module   : Button,
                reference: 'discard',
                cls      : ['tw-move-secondary'],
                text     : 'Discard draft',
                handler  : 'up.onDiscard',
                hidden   : true
            }]
        }, {
            module   : Container,
            reference: 'draftForm',
            cls      : ['tw-move-form'],
            layout   : null,
            hidden   : true,
            items    : [{
                module   : Component,
                reference: 'summary',
                cls      : ['tw-move-summary'],
                vdom     : {cn: [{tag: 'strong'}, {tag: 'span'}]}
            }, {
                module      : Select,
                reference   : 'crew',
                cls         : ['tw-draft-field'],
                customizable: false,
                labelText   : 'Proposed crew',
                options     : crews.map(({id, name}) => ({id, name})),
                listeners   : {userChange: 'up.onCrewChange'}
            }, {
                module       : Text,
                reference    : 'start',
                cls          : ['tw-draft-field'],
                inputType    : 'time',
                labelPosition: 'top',
                labelText    : 'Proposed start UTC',
                listeners    : {userChange: 'up.onStartChange'}
            }, {
                module       : Text,
                reference    : 'reason',
                cls          : ['tw-draft-field', 'tw-move-reason'],
                labelPosition: 'top',
                labelText    : 'Manual move reason',
                maxLength    : 200,
                listeners    : {userChange: 'up.onReasonChange'}
            }, {
                module   : Button,
                reference: 'file',
                cls      : ['tw-move-primary'],
                text     : 'File this move',
                handler  : 'up.onFile'
            }]
        }, {
            module   : Component,
            reference: 'status',
            vdom     : {tag: 'p', role: 'status'},
            hidden   : true
        }],
        /** @member {Object|null} layout */
        layout: null
    };

    /**
     * @param {Object} options
     */
    onCrewChange({value}) {
        this.parent.edit('crew', value)
    }

    /**
     * @summary Drops the proposed edit, including the unsaved reason.
     */
    onDiscard() {
        this.parent.act('discard')
    }

    /**
     * @summary Asks the scheduler to validate and file the current draft.
     */
    onFile() {
        this.parent.act('file')
    }

    /**
     * @summary Opens a draft for the selected visit without writing the ledger.
     */
    onPropose() {
        this.parent.act('open')
    }

    /**
     * @param {Object} options
     */
    onReasonChange({value}) {
        this.parent.edit('reason', value)
    }

    /**
     * @param {Object} options
     */
    onStartChange({value}) {
        this.parent.edit('start', value)
    }

    /**
     * @summary Synchronizes field values and filing controls without replacing the editor.
     */
    paint() {
        let me                                     = this,
            {draft, reason, notice, busy, visitId} = me.parent,
            state                                  = ShiftLedger.snapshot,
            selected                               = Shift.workQueue(state).find(row => row.id === visitId),
            guard                                  = draft ? me.parent.validate(draft) : null,
            mast                                   = me.getReference('mast'),
            status                                 = me.getReference('status');

        if (!mast) {
            return
        }

        mast.vdom.cn[0].text = draft ? 'Proposed booking' : 'Crew schedule';
        mast.vdom.cn[1].text = draft ? ' · based on R' + draft.revision + ' · not filed' : ' · Drag a booking to propose a move.';
        mast.update();
        me.getReference('propose').set({
            hidden  : Boolean(draft),
            disabled: !selected?.booking || selected.status !== 'planned' || selected.booking.pinned || Boolean(state.handoff)
        });
        me.getReference('discard').hidden = !draft;
        me.getReference('draftForm').hidden = !draft;

        if (draft) {
            let summary = me.getReference('summary');

            summary.vdom.cn[0].text = draft.title;
            summary.vdom.cn[1].text = draft.before + '  →  ' + RelaySchedulerLogic.crewName(draft.crew) + ' · ' + Scenario.fmtTime(draft.start);
            summary.update();
            me.getReference('crew').value = draft.crew;
            me.getReference('start').value = Scenario.fmtTime(draft.start);
            me.getReference('reason').value = reason;
            me.getReference('file').disabled = !guard.ok || reason.trim().length < 12 || ShiftLedger.storage !== 'local' || busy;
        }

        let detail = notice || (draft && (guard.ok
            ? 'Fits the live operating limits. The route and board update only on filing.'
            : guard.detail));

        status.cls = [notice ? 'tw-move-notice' : guard?.ok ? 'tw-move-hint' : 'tw-move-error'];
        status.hidden = !detail;
        status.vdom.text = detail || '';
        status.update()
    }
}

export default Neo.setupClass(MoveDraft);
