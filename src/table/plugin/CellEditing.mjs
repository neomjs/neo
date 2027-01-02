import Plugin    from '../../plugin/Base.mjs';
import TextField from '../../form/field/Text.mjs';
import VdomUtil  from '../../util/VDom.mjs';

/**
 * @summary Inline cell-editing plugin mounting per-column editors on table cell double-click or keyboard activation.
 * @class Neo.table.plugin.CellEditing
 * @extends Neo.plugin.Base
 */
class CellEditing extends Plugin {
    static config = {
        /**
         * @member {String} className='Neo.table.plugin.CellEditing'
         * @protected
         */
        className: 'Neo.table.plugin.CellEditing',
        /**
         * @member {String} ntype='plugin-table-cell-editing'
         * @protected
         */
        ntype: 'plugin-table-cell-editing',
        /**
         * @member {String} cellCls='neo-table-cell'
         */
        cellCls: 'neo-table-cell',
        /**
         * @member {Boolean} disabled_=false
         * @reactive
         */
        disabled_: false,
        /**
         * @member {String[]} editorCls=['neo-table-editor']
         */
        editorCls: ['neo-table-editor'],
        /**
         * @member {Boolean} focusCells=true
         */
        focusCells: true
    }

    /**
     * Storing the latest editor instance per column
     * @member {Object} editors={}
     */
    editors = {}
    /**
     * Storing the currently mounted editor
     * @member {Neo.form.field.Base|null} mountedEditor=null
     */
    mountedEditor = null
    /**
     * True while {@link #mountEditor} is transitioning between editors, so a
     * focusLeave from the previous editor's removal does not unmount the new one.
     * @member {Boolean} isMounting=false
     * @protected
     */
    isMounting = false
    /**
     * Monotonic counter identifying the latest {@link #mountEditor} call
     * @member {Number} mountToken=0
     * @protected
     */
    mountToken = 0
    /**
     * The selection model whose `selectionChange` this plugin listens to
     * @member {Neo.selection.Model|null} observedSelectionModel=null
     * @protected
     */
    observedSelectionModel = null
    /**
     * In-flight {@link #unmountEditor} update promise, if any
     * @member {Promise<void>|null} unmountPromise=null
     * @protected
     */
    unmountPromise = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me               = this,
            {owner}          = me,
            {selectionModel} = owner.body || {};

        owner.on({
            cellDoubleClick: me.onCellDoubleClick,
            focusLeave     : me.onFocusLeave,
            scope          : me
        });

        // selection.Model#register() fires selectionModelChange on the view it registered, the table body
        owner.body?.on('selectionModelChange', me.onSelectionModelChange, me);

        // Connect an already registered selectionModel instance
        if (Neo.typeOf(selectionModel) === 'NeoInstance') {
            me.onSelectionModelChange({value: selectionModel})
        }

        owner.body.keys.add(me.getBodyKeys())
    }

    /**
     * @summary Propagates `appName` changes to cached column editor instances.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAppName(value, oldValue) {
        Object.values(this.editors).forEach(editor => {
            editor.appName = value
        })
    }

    /**
     * @summary Closes an open editor once the plugin gets disabled.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDisabled(value, oldValue) {
        value && this.unmountEditor()
    }

    /**
     * @summary Propagates `windowId` changes to cached column editor instances.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        Object.values(this.editors).forEach(editor => {
            editor.windowId = value
        })
    }

    /**
     * @summary Destroys the cached editors. A table which outlives its plugin also gets its cell back, and loses the
     * listeners and keys `construct()` added.
     * @param {Array} args
     */
    destroy(...args) {
        let me      = this,
            {owner} = me,
            {body}  = owner || {};

        // A table being destroyed takes its body and selection model with it, so there is nothing to restore
        if (owner && !owner.isDestroying && !owner.isDestroyed) {
            me.unmountEditor();

            owner.un({
                cellDoubleClick: me.onCellDoubleClick,
                focusLeave     : me.onFocusLeave,
                scope          : me
            });

            body && !body.isDestroyed && body.un('selectionModelChange', me.onSelectionModelChange, me);

            me.observeSelectionModel(null);
            body?.keys?.removeKeys(me.getBodyKeys())
        }

        Object.values(me.editors).forEach(editor => {
            editor.destroy(false, true)
        });

        super.destroy(...args)
    }

    /**
     * @summary The keys which open an editor on the selected cell, in the shape `KeyNavigation` stores and removes them.
     * @returns {Object[]}
     * @protected
     */
    getBodyKeys() {
        return ['Enter', 'Space'].map(key => ({fn: 'onTableKeyDown', key, scope: this}))
    }

    /**
     * @summary Opens a fresh editor on a cell. The record holds what {@link #submitEditor} writes: the field's submit value.
     * @param {Object} record
     * @param {String} dataField
     * @returns {Promise<void>}
     */
    async mountEditor(record, dataField) {
        if (this.disabled) {
            return
        }

        let me = this;

        if (me.mountedEditor?.record === record && me.mountedEditor?.dataField === dataField) {
            me.mountedEditor.focus();
            return
        }

        let token               = ++me.mountToken,
            {appName, windowId} = me,
            {body}              = me.owner,
            cellId              = body.getCellId(record, dataField),
            column              = me.owner.headerToolbar.getColumn(dataField),
            value               = record[dataField],
            cellNode, editor, keys;

        me.isMounting = true;

        try {
            if (me.unmountPromise) {
                await me.unmountPromise
            }

            if (me.mountedEditor) {
                await me.unmountEditor();
                await me.timeout(10)
            }

            if (me.mountToken !== token || me.isDestroyed || me.disabled || !column?.editable) {
                return
            }

            cellNode = VdomUtil.find(body.vdom, cellId)?.vdom;

            if (!cellNode) {
                return
            }

            // A field reads a submit value only while it is constructed, so a reused editor would reopen on a store key
            me.editors[dataField]?.destroy(true, true);

            me.editors[dataField] = editor = Neo.create({
                module                   : TextField,
                appName,
                cls                      : me.editorCls,
                dataField,
                hideLabel                : true,
                initialValueIsSubmitValue: true,
                parentId                 : body.id,
                record,
                value,
                windowId,

                ...column.editor
            });

            keys = {
                Enter : 'onEditorKeyEnter',
                Escape: 'onEditorKeyEscape',
                Tab   : 'onEditorKeyTab',
                scope : me
            };

            if (editor.keys) {
                editor.keys.add(keys)
            } else {
                editor.keys = keys
            }

            me.mountedEditor = editor;

            cellNode.cn = [editor.createVdomReference()];
            delete cellNode.html;

            body.updateDepth = -1;

            await body.promiseUpdate();

            await me.timeout(30);

            if (me.mountToken === token && !me.isDestroyed && me.mountedEditor === editor) {
                editor.focus()
            }
        } finally {
            if (me.mountToken === token) {
                me.isMounting = false
            }
        }
    }

    /**
     * @summary Moves the `selectionChange` listener to the given selection model, or only drops it for `null`.
     * @param {Neo.selection.Model|null} selectionModel
     * @protected
     */
    observeSelectionModel(selectionModel) {
        let me       = this,
            previous = me.observedSelectionModel;

        if (previous && !previous.isDestroyed) {
            previous.un('selectionChange', me.onSelectionChange, me)
        }

        selectionModel?.on('selectionChange', me.onSelectionChange, me);

        me.observedSelectionModel = selectionModel
    }

    /**
     *
     * @param {Object} data
     * @param {Neo.table.Body} data.body
     * @param {Object}         data.data
     * @param {String}         data.dataField
     * @param {Object}         data.record
     * @returns {Promise<void>}
     */
    async onCellDoubleClick({body, data, dataField, record}) {
        await this.mountEditor(record, dataField)
    }

    /**
     * @param {Object} data
     * @param {Neo.form.field.Base} field
     * @returns {Promise<void>}
     */
    async onEditorKeyEnter(data, field) {
        let me = this;

        await me.submitEditor();
        await me.timeout(20);
        me.selectCell(data)
    }

    /**
     * @param {Object} data
     * @param {Neo.form.field.Base} field
     * @returns {Promise<void>}
     */
    async onEditorKeyEscape(data, field) {
        let me = this;

        await me.unmountEditor();
        await me.timeout(20);
        me.selectCell(data)
    }

    /**
     * @param {Object} event
     * @param {Neo.form.field.Base} field
     * @returns {Promise<void>}
     */
    async onEditorKeyTab(event, field) {
        // A held Tab still reaches an editor that the previous Tab has closed
        if (field !== this.mountedEditor) {
            return
        }

        let me           = this,
            {store}      = me.owner,
            oldIndex     = store.indexOf(field.record),
            countRecords = store.getCount(),
            index        = (oldIndex + (event.altKey ? -1 : 1) + countRecords) % countRecords,
            record       = store.getAt(index);

        await me.submitEditor();
        await me.mountEditor(record, field.dataField)
    }

    /**
     * @param {Object} data
     * @returns {Promise<void>}
     */
    async onFocusLeave(data) {
        if (this.isMounting) {
            return
        }

        await this.unmountEditor()
    }

    /**
     * @param {Object} data
     */
    onSelectionChange(data) {
        // todo: Once we separate cell selections & focus, we can use this event to mount editors
        // console.log('onSelectionChange', data);
    }

    /**
     * @param {Object} data
     */
    onSelectionModelChange(data) {
        let selectionModel = data.value;

        this.observeSelectionModel(selectionModel?.ntype?.includes('cell') ? selectionModel : null)
    }

    /**
     * @param {Object} data
     * @returns {Promise<void>}
     */
    async onTableKeyDown(data) {
        let me       = this,
            {target} = data,
            {body}   = me.owner,
            dataField, record;

        if (!me.mountedEditor && target.cls?.includes('neo-selected')) {
            dataField = body.getCellDataField(target.id);
            record    = body.getRecord(target.id);

            await me.mountEditor(record, dataField)
        }
    }

    /**
     * @param {Object} data
     * @param {Object[]} data.path
     */
    selectCell({path}) {
        let me               = this,
            {selectionModel} = me.owner.body || {},
            i                = 0,
            len              = path.length,
            cellId;

        for (; i < len; i++) {
            if (path[i].cls?.includes(me.cellCls)) {
                cellId = path[i].id;
                break
            }
        }

        if (cellId) {
            selectionModel?.deselect(cellId, true); // the cell might still count as selected => silent deselect first
            selectionModel?.select(cellId);
            me.focusCells && me.owner.focus(cellId)
        }
    }

    /**
     * If the field is valid:
     * Updates the record field, in case the value of the editor changed,
     * otherwise unmounts the editor
     * @returns {Promise<void>}
     */
    async submitEditor() {
        let me    = this,
            field = me.mountedEditor;

        if (field?.isValid()) {
            if (field.isDirty) {
                me.mountedEditor = null;
                field.record[field.dataField] = field.getSubmitValue()
            } else {
                await me.unmountEditor()
            }
        }
    }

    /**
     * @summary Closes the open editor and renders its row again. A record the store no longer holds has no row to render.
     * @returns {Promise<void>}
     */
    async unmountEditor() {
        let me = this;

        if (!me.mountedEditor) {
            return
        }

        let record   = me.mountedEditor.record,
            {body}   = me.owner,
            rowIndex = body.store.indexOf(record);

        me.mountedEditor = null;

        if (rowIndex < 0) {
            return
        }

        body.getVdomRoot().cn[rowIndex] = body.createRow({record, rowIndex});

        let promise = body.promiseUpdate();
        me.unmountPromise = promise;

        try {
            await promise
        } finally {
            if (me.unmountPromise === promise) {
                me.unmountPromise = null
            }
        }
    }
}

export default Neo.setupClass(CellEditing);
