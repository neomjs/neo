import ComponentController     from '../../../src/controller/Component.mjs';
import {find, logbook, spares} from './panel.mjs';

/**
 * @summary Runs the repair on panel F: follows the selected relay, enables the log once the repair is complete, and
 * logs it.
 *
 * The repair is complete when the selected relay is the one that failed, its reading is corrected and not logged
 * yet, and the replacement names a spare in stock. Logging accepts the corrected reading as the panel's, which clears
 * its unsaved mark, and adds the find to the logbook with the moth taped beside it.
 * @class Neo.examples.theme.firstActualCase.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    /**
     * The moth, taped into the logbook beside the entry. It paints in the text colour of its line.
     * @member {String} mothSvg
     * @static
     */
    static mothSvg = '<svg class="fac-moth" viewBox="0 0 64 40" role="img" aria-label="A moth, taped in">' +
        '<rect class="fac-tape" x="2" y="14" width="60" height="12" rx="1"/>' +
        '<path fill="currentColor" d="M32 10c-2 0-3 2-3 5v15c0 3 1 5 3 5s3-2 3-5V15c0-3-1-5-3-5z"/>' +
        '<path fill="currentColor" opacity=".7" d="M29 16C22 6 8 4 6 10c-2 6 8 11 23 10zM35 16c7-10 21-12 23-6 2 6-8 11-23 10z"/>' +
        '<path fill="currentColor" opacity=".5" d="M29 23c-8 0-17 4-15 9 2 4 11 1 15-6zM35 23c8 0 17 4 15 9-2 4-11 1-15-6z"/>' +
        '</svg>'

    static config = {
        /**
         * @member {String} className='Neo.examples.theme.firstActualCase.ViewportController'
         * @protected
         */
        className: 'Neo.examples.theme.firstActualCase.ViewportController'
    }

    /**
     * The record of the relay the selection points at, else `null`.
     * @member {Neo.data.Model|null} relay=null
     */
    relay = null

    /**
     * @summary Whether the repair can be logged: the selected relay failed the test, its reading is corrected and not
     * logged yet, and the replacement names a spare in stock.
     * @returns {Boolean}
     */
    get repairComplete() {
        let {relay} = this;

        return Boolean(relay?.isModifiedField('measured') && relay.measured === relay.expected &&
            this.getReference('replacement-field').isValid())
    }

    /**
     * @summary Renders the logbook's entries, the moth taped beside the one that carries it.
     * @param {Object[]} entries
     * @returns {String}
     */
    getEntriesHtml(entries) {
        return entries.map(({moth, text, time}) =>
            `<li class="fac-entry"><span class="fac-time">${time}</span><span class="fac-text">${text}</span>` +
            (moth ? ViewportController.mothSvg : '') + '</li>'
        ).join('')
    }

    /**
     * @summary Follows the panel's selection and the readings, opens the logbook page, and shows the slip's
     * replacement as the find it is: S-12 is no spare in stock, so its brackets close from the start.
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        let me            = this,
            {store, view} = me.getReference('panel');

        view.selectionModel.on('selectionChange', me.onRelaySelect, me);
        store.on('recordChange', me.updateLogButton, me);

        me.getReference('entries').html = me.getEntriesHtml(logbook);
        me.getReference('replacement-field').validate(false)
    }

    /**
     * @summary Logs the repair: the corrected reading becomes the panel's, the find joins the logbook, and the panel
     * has nothing left to log.
     */
    onLogClick() {
        let me      = this,
            entries = me.getReference('entries'),
            {relay} = me;

        if (!me.repairComplete) {
            return
        }

        relay.reset({measured: relay.measured});

        entries.html = me.getEntriesHtml([...logbook, ...find]);
        me.updateLogButton()
    }

    /**
     * @summary Fills the relay field from the selected row.
     */
    onRelaySelect() {
        let me       = this,
            model    = me.getReference('panel').view.selectionModel,
            recordId = model.selectedRows[0];

        me.relay = recordId == null ? null : model.getRowRecord(recordId);
        me.getReference('relay-field').value = me.relay ? String(me.relay.relay) : null;
        me.updateLogButton()
    }

    /**
     * @summary Re-checks the log button when the replacement changes.
     */
    onRepairChange() {
        this.updateLogButton()
    }

    /**
     * @summary Enables the log button exactly while the repair is complete.
     */
    updateLogButton() {
        this.getReference('log-button').disabled = !this.repairComplete
    }

    /**
     * @summary The replacement must name a spare in stock.
     * @param {Neo.form.field.Text} field
     * @returns {Boolean|String} `true`, or the error the field shows
     */
    validateSpare(field) {
        return spares.includes(field.value) || `${field.value} is not a spare in stock`
    }
}

export default Neo.setupClass(ViewportController);
