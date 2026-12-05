import ComponentController from '../../../src/controller/Component.mjs';
import {opening}           from './opening.mjs';

/**
 * @summary Runs the page: opens it on two pencilled lines, pencils a new line in, keeps and erases pencil, follows the
 * lines with the foot's counts and changes the voice.
 *
 * The line store is the page's one record, and it decides what is kept. The controller publishes what the foot says
 * about it to the state provider: how many lines are kept and how many are in pencil, how many commits stand behind
 * them all, and how many lines the last Keep refused for want of a source.
 *
 * @class Neo.examples.theme.daybook.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.daybook.ViewportController'
         * @protected
         */
        className: 'Neo.examples.theme.daybook.ViewportController'
    }

    /**
     * True from a Keep that left lines in pencil until none of the lines lacks a source: the foot says that they stay.
     * @member {Boolean} refusing=false
     * @protected
     */
    refusing = false

    /**
     * @summary Opens the editor on the source of a line, scrolled into sight.
     * @param {Neo.data.Model} record The line
     */
    editSource(record) {
        let grid = this.getReference('grid');

        grid.view.scrollByRows(grid.store.indexOf(record), 0);
        grid.getPlugin('grid-cell-editing')?.startEdit(record, 'source', true)
    }

    /**
     * @summary Pencils in the two lines the page opens with, then follows the lines for the foot, once the view and
     * its store exist. A line without a day of its own takes the day of the visit.
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        let me    = this,
            store = me.getStore('lines');

        opening.forEach(line => store.pencil({date: me.getState('today'), ...line}));

        store.on({
            load                : me.onLinesChange,
            recordBaselineChange: me.onLinesChange,
            recordChange        : me.onLinesChange,
            scope               : me
        });

        me.onLinesChange()
    }

    /**
     * @summary Takes the pencil off every line.
     */
    onEraseClick() {
        let me = this;

        me.refusing = false;
        me.getStore('lines').erase();
        me.onLinesChange()
    }

    /**
     * @summary Keeps the pencil of every line with a source. The first line left in pencil gets its source edited.
     */
    onKeepClick() {
        let me      = this,
            refused = me.getStore('lines').keep();

        me.refusing = refused.length > 0;
        me.onLinesChange();

        refused[0] && me.editSource(refused[0])
    }

    /**
     * @summary Publishes what the foot says about the lines.
     */
    onLinesChange() {
        let me    = this,
            tally = me.getStore('lines').getTally();

        me.refusing = me.refusing && tally.unsourced > 0;

        me.setState({kept: tally.kept, pencil: tally.pencil, refused: me.refusing ? tally.unsourced : 0, total: tally.total})
    }

    /**
     * @summary Pencils the line on the slip in, and shows it.
     */
    onPencilClick() {
        let me   = this,
            line = me.getReference('slip').take(),
            grid, index;

        if (line) {
            grid  = me.getReference('grid');
            index = grid.store.indexOf(me.getStore('lines').pencil({...line, date: me.getState('today')}));

            index > -1 && grid.view.scrollByRows(index, 0)
        }
    }

    /**
     * @summary Sets the page to the voice the picker chose.
     * @param {Object} data       The picker's change
     * @param {String} data.value A locale tag
     */
    onVoiceChange({value}) {
        this.component.getLocaleProvider().locale = value
    }
}

export default Neo.setupClass(ViewportController);
