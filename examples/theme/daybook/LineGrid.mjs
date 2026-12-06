import CellRowModel  from '../../../src/selection/grid/CellRowModel.mjs';
import GridContainer from '../../../src/grid/Container.mjs';

/**
 * @summary The lines of the sheet: every line on its own ruled row, in the record's face, from edge to edge.
 *
 * Only the entry and the source of a line are edited, in place. A value that differs from the one its line was kept
 * with shows as pencil until Keep. The sheet ends one ruled line below its last line: the grid has no height of its
 * own, is as tall as its lines and that room, and scrolls only where the window is shorter. Entry and source are what
 * a visitor typed, so their cells are text and never markup. A source that is a commit's hash links to that commit,
 * unless a visitor's note names it; any other source is plain text. The headers are the voice: they are set in the
 * language of the page.
 *
 * @class Neo.examples.theme.daybook.LineGrid
 * @extends Neo.grid.Container
 */
class LineGrid extends GridContainer {
    /**
     * Where a line's source leads: the commit its hash names.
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
         * The headers are set by `applyVoice()`, from the key `daybook.column.<dataField>`. The first and the last
         * column are wider by the sheet's margin, which their cells keep clear.
         * @member {Object[]} columns
         */
        columns: [{
            cellCls  : 'daybook-start',
            dataField: 'no',
            width    : 94
        }, {
            dataField: 'date',
            width    : 132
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
            cellCls  : ({value}) => value ? 'daybook-end' : ['daybook-end', 'daybook-unsourced'],
            dataField: 'source',
            editable : true,
            editor   : {clearable: false},
            renderer : 'renderSource',
            width    : 180
        }],
        /**
         * @member {Boolean} localized=true
         */
        localized: true,
        /**
         * @member {Boolean} sortable=false
         */
        sortable: false,
        /**
         * @member {Object} view
         */
        view: {selectionModel: CellRowModel, stripedRows: false}
    }

    /**
     * True once the page has shown its last line.
     * @member {Boolean} opened=false
     * @protected
     */
    opened = false

    /**
     * @summary Sets the headers in the voice of the page, and what the open source field asks for: an editor is made
     * anew for every edit, from its column's config.
     */
    applyVoice() {
        let me = this;

        me.columns.items.forEach(column => {
            let text = me.t('daybook.column.' + column.dataField);

            column.text = text;
            me.getButton(column.dataField)?.set({text});

            if (column.dataField === 'source') {
                column.editor = {...column.editor, placeholderText: me.t('daybook.slip.sourcePlaceholder')}
            }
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
     * @summary Shows the last line once, as soon as the grid knows its size: a daybook opens where the writing is,
     * also in a window too short for all of its lines. The first line in sight begins at the view's upper edge, so
     * no line shows as a sliver under the headers.
     * @param {Object} data What the resize observer delivers
     * @returns {Promise<void>}
     * @protected
     */
    async onResize(data) {
        await super.onResize(data);

        let me = this;

        if (!me.opened && !me.isDestroyed && me.store?.count > 0) {
            let {availableHeight, rowHeight} = me.view;

            // A grid without a size yet scrolls nowhere, and the page still has to open on its last line
            if (availableHeight > 0 && rowHeight > 0) {
                me.opened = true;
                me.view.scrollToOffset(Math.max(0, (me.store.count - Math.floor(availableHeight / rowHeight)) * rowHeight));
                me.selectFirstUnsourced()
            }
        }
    }

    /**
     * @summary A source is a link to its commit while it is a commit's hash and no visitor's note, and the text it is
     * otherwise.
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

    /**
     * @summary Selects the first line that names no source and its empty source cell, as the page opens: the line that
     * waits for its source is lit and its cell framed. No focus moves and no editor opens. A page whose lines all name
     * a source selects nothing. The row is selected by itself and not as a silent part of the cell's update: a narrow
     * window does not render the source column, and the line would stay unlit.
     * @protected
     */
    selectFirstUnsourced() {
        let me            = this,
            {store, view} = me,
            model         = view.selectionModel,
            record        = store.findBy(line => !store.hasSource(line))[0];

        if (record) {
            model.selectRow(view.getRecordId(record));
            model.select(view.getLogicalCellId(record, 'source'))
        }
    }
}

export default Neo.setupClass(LineGrid);
