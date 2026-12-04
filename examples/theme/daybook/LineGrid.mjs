import CellModel     from '../../../src/selection/grid/CellModel.mjs';
import GridContainer from '../../../src/grid/Container.mjs';

/**
 * @summary The page: every line on its own ruled row, in the record's face, with the search above it.
 *
 * Only the entry and the source of a line are edited, in place. A value that differs from the one its line was kept
 * with shows as pencil until Keep, and the rows below the last line stay ruled to the foot. Entry and source are what
 * a visitor typed, so their cells are text and never markup. A standing line's source is a link to its commit; any
 * other source, and a standing source a visitor edited, is plain text. The headers are the voice: they are set in the
 * language of the page, and so is the search above them, by the Engine's own catalog.
 *
 * @class Neo.examples.theme.daybook.LineGrid
 * @extends Neo.grid.Container
 */
class LineGrid extends GridContainer {
    /**
     * Where a standing line's source leads: the commit its hash names.
     * @member {String} commitUrl='https://github.com/neomjs/neo/commit/'
     * @static
     */
    static commitUrl = 'https://github.com/neomjs/neo/commit/'
    /**
     * What a commit hash looks like on the page: ten hexadecimal digits.
     * @member {RegExp} hash
     * @static
     */
    static hash = /^[0-9a-f]{10}$/

    static config = {
        /**
         * @member {String} className='Neo.examples.theme.daybook.LineGrid'
         * @protected
         */
        className: 'Neo.examples.theme.daybook.LineGrid',
        /**
         * @member {Object} body={highlightModifiedCells:true}
         */
        body: {highlightModifiedCells: true},
        /**
         * @member {Boolean} cellEditing=true
         */
        cellEditing: true,
        /**
         * @member {String[]} cls=['daybook-page']
         */
        cls: ['daybook-page'],
        /**
         * The headers are set by `applyVoice()`, from the key `daybook.column.<dataField>`.
         * @member {Object[]} columns
         */
        columns: [{
            dataField: 'no',
            width    : 64
        }, {
            dataField: 'date',
            width    : 132
        }, {
            dataField: 'kind',
            width    : 96
        }, {
            dataField: 'entry',
            editable : true,
            editor   : {clearable: false},
            flex     : 1,
            minWidth : 240,
            renderer : 'renderText'
        }, {
            cellAlign  : 'right',
            dataField  : 'commits',
            headerAlign: 'auto',
            width      : 104
        }, {
            cellCls  : ({value}) => value ? null : 'daybook-unsourced',
            dataField: 'source',
            editable : true,
            editor   : {clearable: false},
            renderer : 'renderSource',
            width    : 150
        }],
        /**
         * @member {Boolean} localized=true
         */
        localized: true,
        /**
         * @member {Object} searchToolbar={}
         */
        searchToolbar: {},
        /**
         * @member {Boolean} sortable=false
         */
        sortable: false,
        /**
         * @member {Object} view
         */
        view: {selectionModel: CellModel, stripedRows: false}
    }

    /**
     * @summary Sets the headers in the voice of the page, and the captions the search names the columns by.
     */
    applyVoice() {
        let me = this;

        me.columns.items.forEach(column => {
            let text = me.t('daybook.column.' + column.dataField);

            column.text = text;
            me.getButton(column.dataField)?.set({text})
        })
    }

    /**
     * @summary Sets the headers for the first time.
     */
    onConstructed() {
        super.onConstructed();
        this.applyVoice()
    }

    /**
     * @summary Sets the headers in the new voice.
     * @param {Object} payload What the provider says about the change
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);
        this.applyVoice()
    }

    /**
     * @summary A source is a link to its commit while it is a standing line's own hash, and the text it is otherwise.
     * @param {Object}         data        What the grid hands a renderer
     * @param {Neo.data.Model} data.record The line
     * @param {String}         data.value  The line's source
     * @returns {Object|String} The cell's VDOM
     * @protected
     */
    renderSource({record, value}) {
        return record.kind !== 'note' && LineGrid.hash.test(value)
            ? {tag: 'a', cls: ['daybook-commit'], href: LineGrid.commitUrl + value, rel: 'noopener', target: '_blank', cn: [{text: value, vtype: 'text'}]}
            : this.renderText({value})
    }

    /**
     * @summary A value as text. The grid's own default would set it as HTML.
     * @param {Object} data       What the grid hands a renderer
     * @param {String} data.value What a visitor typed, or the line's own value
     * @returns {Object|String} The cell's content
     * @protected
     */
    renderText({value}) {
        return value ? {text: value} : ''
    }
}

export default Neo.setupClass(LineGrid);
