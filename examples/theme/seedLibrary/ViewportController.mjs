import '../../../src/component/Toast.mjs';
import ComponentController from '../../../src/controller/Component.mjs';
import Tooltip             from '../../../src/tooltip/Base.mjs';

/**
 * @summary Tends the slips: opens a returned one, deposits a mended one, refuses one that still fails, starts a new one.
 *
 * Nothing here paints. A returned record knows its cracks, so the ledger shows them at rest. Opening a slip runs the
 * form's own validation, so its cracks show again as failing fields, in the danger role. Depositing changes its
 * record's `status` under the grid's change mark, marks it `landed` and keeps its cracks in `mended`: its Status
 * reads in the success role until the
 * visitor's next act returns it to ink, a toast confirms it and leaves by itself, and the ledger keeps a seam under
 * each mended value, which says on hover what came back. A new slip lands without one: what a visitor fixes before
 * a deposit never reached the ledger.
 * When the last returned slip lands, the tally reads in the success role with it. After a landing the slip starts
 * over as a new one. The tally, the slip's heading and its note's count and errors are state provider data, kept
 * current here.
 * @class Neo.examples.theme.seedLibrary.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    /**
     * Number words for the counts a sentence says
     * @member {String[]} countWords=['No','One','Two','Three','Four','Five','Six','Seven']
     * @static
     */
    static countWords = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven']

    static config = {
        /**
         * @member {String} className='Neo.examples.theme.seedLibrary.ViewportController'
         * @protected
         */
        className: 'Neo.examples.theme.seedLibrary.ViewportController'
    }

    /**
     * The latest landing, whose Status stays green until the visitor's next act
     * @member {Neo.examples.theme.seedLibrary.Deposit|null} landedRecord=null
     */
    landedRecord = null
    /**
     * The returned slip the form shows, or null while it shows a new one
     * @member {Neo.examples.theme.seedLibrary.Deposit|null} record=null
     */
    record = null
    /**
     * The ledger's one tooltip, delegated to its seams: it says what the hovered seam mended
     * @member {Neo.tooltip.Base|null} seamTooltip=null
     */
    seamTooltip = null

    /**
     * @summary Returns the latest landing to ink: the green arrives once and never stays past the next act.
     *
     * An act works on the ledger or the slip: choosing a line, writing, opening a slip, starting one, depositing.
     * A scheme switch is a change of view, not an act, so the landing stays and the moment reads in both schemes.
     */
    clearLanding() {
        let me = this;

        if (me.landedRecord) {
            me.landedRecord.set({landed: false});
            me.landedRecord = null;
            me.getStateProvider().setData('tallyLanded', false)
        }
    }

    /**
     * @summary Says a count in words, as the page's sentences do.
     * @param {Number} count
     * @returns {String}
     */
    countToWord(count) {
        return ViewportController.countWords[count] ?? String(count)
    }

    /**
     * @summary Lands the slip: a returned one in its own line with the seams of its mends, a new one at the top of
     * the ledger. The last returned slip to land lands the tally with it.
     * @param {Object} values The slip's values, as the form reports them
     */
    deposit(values) {
        let me     = this,
            store  = me.getReference('ledger').store,
            record = me.record,
            data   = {
                ...values,
                germination: +values.germination,
                harvested  : +values.harvested,
                landed     : true,
                mended     : record ? record.cracks : null,
                packets    : +values.packets,
                source     : values.source || '',
                status     : 'Deposited'
            },
            id;

        if (record) {
            record.set(data)
        } else {
            id = Math.max(...store.items.map(item => item.id)) + 1;
            store.insert(0, {...data, id});
            record = store.get(id)
        }

        me.landedRecord = record;
        me.getStateProvider().setData('tallyLanded', !!me.record && !store.getReturned().length);

        Neo.toast({
            appName : me.component.appName,
            cls     : ['neo-toast-success'],
            maxWidth: 400,
            msg     : `${data.variety}, ${data.packets} ${data.packets === 1 ? 'packet' : 'packets'}, is in drawer ${data.drawer}.`,
            position: 'bottom-end',
            theme   : me.component.getTheme(),
            windowId: me.component.windowId
        })
    }

    /**
     * @summary Destroys the seam tooltip with the controller: it lives outside the component tree.
     * @param {...*} args
     */
    destroy(...args) {
        this.seamTooltip?.destroy();
        super.destroy(...args)
    }

    /**
     * @summary What the note lists: each field that shows an error, in the slip's order, with the error it shows.
     * A field shows its error once it is no longer clean, so a new slip lists nothing until the visitor acts.
     * @param {Neo.form.field.Text[]} fields
     * @returns {Object[]} `{label, text}` per field that shows an error
     */
    getErrors(fields) {
        return fields
            .filter(field => !field.clean && field.error)
            .map(field => ({label: field.labelText, text: field.error}))
    }

    /**
     * @summary The sentence a refused deposit leaves on the slip: how many fields still need mending.
     * @param {Number} count The failing fields
     * @returns {String} The sentence, or an empty string once nothing fails
     */
    getMendingNote(count) {
        if (!count) {
            return ''
        }

        return `${this.countToWord(count)} ${count === 1 ? 'field still needs' : 'fields still need'} mending.`
    }

    /**
     * @summary What a seam says: its column and the value the slip came back with, under the one that mended it.
     * @param {Neo.examples.theme.seedLibrary.Deposit} record
     * @param {String}                                 field
     * @returns {String}
     */
    getMendText(record, field) {
        let label = this.getReference('ledger').columns.items.find(column => column.dataField === field)?.text ?? field,
            value = record.mended?.[field];

        return value === '' || value == null ? `Mended: ${label} came back blank.` : `Mended: ${label} came back as ${value}.`
    }

    /**
     * Wires the ledger's selection, the visitor's edits of the slip and the width that decides the ledger's locks,
     * and writes the first tally.
     */
    onComponentConstructed() {
        let me     = this,
            ledger = me.getReference('ledger');

        // The anchor points at the seam it names: below the cell, the label would otherwise read as the next row's
        me.seamTooltip = Neo.create(Tooltip, {
            anchor     : true,
            appName    : ledger.appName,
            componentId: ledger.id,
            delegate   : '.seed-library-mended',
            windowId   : ledger.windowId
        });

        me.seamTooltip.on({scope: me, targetOver: me.onSeamOver});

        // The tally follows the ledger, whoever changes it, and with it the instruction and "Next returned slip"
        ledger.store.on({mutate: me.publishTally, recordChange: me.publishTally, scope: me});
        ledger.view.selectionModel.on('selectionChange', me.onLedgerSelectionChange, me);
        me.getReference('slip').on('fieldUserChange', me.onSlipFieldUserChange, me);
        me.component.addDomListeners({resize: me.onViewportResize, scope: me});
        me.publishTally()
    }

    /**
     * @summary Locks Variety and Status where the slip stands beside the ledger (from 760px, the stylesheet's
     * breakpoint), so the columns between them scroll. A phone stacks the slip above the ledger: there the locks
     * would leave the middle no width, so the ledger scrolls whole.
     * @param {Object} data The root's resize event
     * @param {Object} [data.borderBoxSize] The root's size; it fills the window
     */
    onViewportResize({borderBoxSize}) {
        if (!borderBoxSize?.inlineSize) {
            return
        }

        const wide  = borderBoxSize.inlineSize >= 760,
              locks = {status: 'end', variety: 'start'};

        this.getReference('ledger').columns.items.forEach(column => {
            const locked = Object.hasOwn(locks, column.dataField) && wide ? locks[column.dataField] : null;

            if (Object.hasOwn(locks, column.dataField) && column.locked !== locked) {
                column.locked = locked
            }
        })
    }

    /**
     * @summary Deposits the slip if it holds, else names how many fields still need mending, lists why under the
     * actions and focuses the first.
     * @returns {Promise<void>}
     */
    async onDepositClick() {
        let me      = this,
            slip    = me.getReference('slip'),
            fields  = await slip.getFields(),
            failing = fields.filter(field => !field.validate(false));

        me.clearLanding();

        if (failing.length) {
            me.getStateProvider().setData({errors: me.getErrors(fields), note: me.getMendingNote(failing.length)});
            failing[0].focus();
            return
        }

        me.deposit(await slip.getValues());
        await me.startNewSlip()
    }

    /**
     * @summary Choosing a line is an act, so it ends the latest landing. A returned slip opens; a deposited line is
     * only selected. The deselect after a deposit carries no record and leaves the landing alone.
     * @param {Object}                                       data
     * @param {Neo.examples.theme.seedLibrary.Deposit[]} data.records
     * @returns {Promise<void>}
     */
    async onLedgerSelectionChange({records}) {
        let me     = this,
            record = records[0];

        if (record) {
            me.clearLanding()
        }

        if (record?.status === 'Returned' && record !== me.record) {
            await me.openSlip(record)
        }
    }

    /**
     * @summary Starts a new slip.
     * @returns {Promise<void>}
     */
    async onNewSlipClick() {
        this.clearLanding();
        await this.startNewSlip()
    }

    /**
     * @summary Opens the returned slip after the one the form shows, and marks its line.
     * @returns {Promise<void>}
     */
    async onNextReturnedClick() {
        let me       = this,
            ledger   = me.getReference('ledger'),
            returned = ledger.store.getReturned(),
            next     = returned[(returned.indexOf(me.record) + 1) % returned.length];

        if (next) {
            await me.openSlip(next);
            ledger.view.selectionModel.selectRow(ledger.view.getRecordId(next))
        }
    }

    /**
     * @summary Sets the seam tooltip's text for the hovered seam, before it aligns: the cell's grid body resolves its
     * record, the cell names its field.
     * @param {Object} event
     * @param {Object} event.data The delegated mouseenter: `currentTarget` is the cell, `path` its ancestors
     */
    onSeamOver({data}) {
        let me     = this,
            cell   = data.path?.find(node => node.id === data.currentTarget),
            body   = Neo.getComponent(data.path?.find(node => node.cls?.includes('neo-grid-body'))?.id),
            record = body?.getRecord(data.currentTarget);

        if (cell && record) {
            me.seamTooltip.text = me.getMendText(record, cell.data.field)
        }
    }

    /**
     * @summary A visitor's edit is an act: it ends the latest landing and keeps the note true. Its list follows the
     * errors the fields show, and a refusal's count counts down and leaves with the last failing field.
     * `fieldUserChange` fires for typing only, never for the reset after a deposit, which keeps the landing visible
     * until the visitor moves on.
     * @returns {Promise<void>}
     */
    async onSlipFieldUserChange() {
        let me       = this,
            provider = me.getStateProvider(),
            fields, data;

        me.clearLanding();

        fields = await me.getReference('slip').getFields();
        data   = {errors: me.getErrors(fields)};

        if (provider.getData('note')) {
            data.note = me.getMendingNote(fields.filter(field => !field.isValid()).length)
        }

        provider.setData(data)
    }

    /**
     * @summary Shows a returned slip as it was written and lets the form say what fails: its cracks, as errors.
     * @param {Neo.examples.theme.seedLibrary.Deposit} record
     * @returns {Promise<void>}
     */
    async openSlip(record) {
        let me   = this,
            slip = me.getReference('slip');

        me.clearLanding();
        me.record = record;

        me.getStateProvider().setData({
            errors   : null,
            note     : '',
            slipTitle: `Returned: ${record.variety || 'a slip without a variety'}`
        });

        await slip.showRecord(record);
        await slip.validate();

        me.getStateProvider().setData('errors', me.getErrors(await slip.getFields()))
    }

    /**
     * @summary Writes the tally: the lines on the shelves and the slips still out. It runs once at construction and
     * then on every change of the ledger's store, so a slip that returns by any path brings its count back.
     */
    publishTally() {
        let me                    = this,
            {deposited, returned} = me.getReference('ledger').store.getCounts();

        me.getStateProvider().setData({
            returned,
            tally: returned
                ? `${deposited} deposits on the shelves. ${me.countToWord(returned)} ${returned === 1 ? 'slip' : 'slips'} came back to be mended.`
                : `Every slip is mended and on the shelves: ${deposited} deposits.`
        })
    }

    /**
     * @summary Clears the slip for a new deposit, with nothing shown as failing until the visitor writes.
     * @returns {Promise<void>}
     */
    async startNewSlip() {
        let me = this;

        me.record = null;

        me.getStateProvider().setData({errors: null, note: '', slipTitle: 'A new slip'});
        me.getReference('ledger').view.selectionModel.deselectAllRows();

        await me.getReference('slip').reset()
    }
}

export default Neo.setupClass(ViewportController);
