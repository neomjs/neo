import NeoArray  from '../../util/Array.mjs';
import Plugin    from '../../plugin/Base.mjs';
import TextField from '../../form/field/Text.mjs';

/**
 * @summary Edits grid cells in place: one logical edit session, embodied in whichever pooled cell renders it.
 *
 * A grid keeps no cell per record. {@link Neo.grid.Body} recycles a fixed pool of {@link Neo.grid.Row} instances,
 * and each Row a fixed pool of cell slots, so a cell's DOM node is a projection that another record or column
 * reuses as soon as the grid scrolls. An edit is therefore keyed by what does not move — the record id and the
 * `dataField` — and never by a row, cell or body id.
 *
 * This plugin owns that session and one editor field for it. {@link Neo.grid.Row#applyRendererOutput} embeds the
 * editor into the cell that currently renders the session, on every render, so the editor follows the record:
 *
 * - a scroll that keeps the cell rendered keeps the editor, and its focus;
 * - a scroll that rebinds the row, or moves the column out of the mounted window, drops the embodiment — the field
 *   and its draft live on in the App Worker;
 * - the next render of that cell embodies the editor again;
 * - a column lock change holds the editor out of every cell until the bodies have swapped columns;
 * - moving the grid to another browser window unmounts its DOM in the old window and mounts it in the new one while
 *   the session, its draft and its focus follow.
 *
 * Losing the projection is neutral: scrolling, lock changes and window moves never commit and never cancel.
 *
 * Keys route through {@link Neo.grid.View}, the grid's single key registry: Enter and F2 edit the selected cell —
 * or, with a row selected and no cell, that row's record ({@link #editSelectedCell}) — Enter in the editor commits,
 * Escape cancels, and Tab or Shift+Tab commits and edits the next or previous editable cell. A double-click edits any
 * editable cell. Activating another cell, or moving focus out of the editor, commits a valid draft first; an invalid
 * draft keeps its edit open. A column opts in through {@link Neo.grid.column.Base#editable_}, and
 * {@link Neo.grid.column.Base#editor} configures its field.
 * @class Neo.grid.plugin.CellEditing
 * @extends Neo.plugin.Base
 */
class CellEditing extends Plugin {
    static config = {
        /**
         * @member {String} className='Neo.grid.plugin.CellEditing'
         * @protected
         */
        className: 'Neo.grid.plugin.CellEditing',
        /**
         * @member {String} ntype='plugin-grid-cell-editing'
         * @protected
         */
        ntype: 'plugin-grid-cell-editing',
        /**
         * True cancels an active edit and ignores every activation.
         * @member {Boolean} disabled_=false
         * @reactive
         */
        disabled_: false
    }

    /**
     * The column of the grid's last edit: the keyboard's column while a row is selected and no cell
     * ({@link #editSelectedCell}).
     * @member {String|null} lastDataField=null
     * @protected
     */
    lastDataField = null

    /**
     * The active edit: the logical cell (`recordId`, `dataField`) and the `editor` field for it. `null` while nothing
     * is edited. {@link Neo.grid.Row#applyRendererOutput} reads it; only this plugin writes it. `held` counts the lock
     * changes holding the editor out of every cell ({@link #holdEdit}), `holdPromise` shares the active out-render
     * barrier across overlapping holds, `blurOwed` marks the leave a lock change owes,
     * `windowMoveBlur` marks the leave an owner unmount owes, `pendingWindowFocus` remembers focus across an owner
     * unmount so {@link #onEditorMounted} restores it in the target window, and `wasEmbodied` says whether a cell has
     * shown the editor yet — a session born suspended has that still ahead of it. `refocus` says a scroll or a lock
     * change took the editor out while it had focus, and no selection change has happened since
     * ({@link #onEditorReprojected}).
     * @member {Object|null} session=null
     * @protected
     */
    session = null

    /**
     * Triggered after the disabled config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDisabled(value, oldValue) {
        value && this.cancelEdit('disabled');

        // Whether the grid edits at all decides every cell's aria-readonly
        oldValue !== undefined && this.owner.repaintCells()
    }

    /**
     * Discards the draft and ends the session. The editor's destruction returns focus to where the edit took it from,
     * without scrolling an ancestor that clips the grid.
     *
     * No cancel is silent: the grid fires `cellEditCancel` with `{dataField, reason, record}` once the session is
     * over, so a listener may start the next edit. `reason` is `'escape'`, `'notEditable'` (the column stopped being
     * editable), `'columnHidden'` (the field was hidden), `'disabled'`, `'destroy'` (the plugin went, its grid lives on), `'projectionLoss'`
     * ({@link #onBodyRender}) or `'api'` for a caller that names none; `record` is null once the store no longer
     * holds it. A grid destroyed with its plugin fires nothing: nobody is left to hear it.
     * @param {String} [reason='api']
     */
    cancelEdit(reason='api') {
        let me        = this,
            {session} = me,
            record;

        if (session) {
            record = me.getRecord(session);

            me.setSession(null);
            me.repaint(session);
            me.destroyEditor(session.editor);

            me.owner.fire('cellEditCancel', {dataField: session.dataField, reason, record})
        }
    }

    /**
     * Writes a valid, changed draft to its record ({@link #writeEdit}) and ends the session. An invalid draft shows
     * its error and keeps the edit open, and so does a draft the write refuses: the refusal becomes the editor's error.
     * @returns {Boolean} false while the draft is invalid or refused
     */
    completeEdit() {
        let me        = this,
            {session} = me;

        // A listener of the write in progress that starts another edit finds this one already committing
        if (!session || session.writing) {
            return true
        }

        let {dataField, editor} = session,
            record, refusal;

        if (!editor.validate(false)) {
            return false
        }

        record = me.getRecord(session);

        session.writing = true;

        try {
            refusal = editor.isDirty && record ? me.writeEdit({dataField, record, value: editor.getSubmitValue()}) : null
        } finally {
            session.writing = false
        }

        // A refused write changed nothing: the session goes on with its draft
        if (refusal) {
            editor.error = refusal;
            return false
        }

        // A write repaints the record's rows through the store, and the explicit repaint covers an unchanged draft.
        // A listener of the write may have started the next edit: that session stays.
        me.session === session && me.setSession(null);
        me.repaint(session);
        me.destroyEditor(editor);

        return true
    }

    /**
     * Gives up activation and ends an open edit without writing it. A grid that outlives its plugin edits no cell, so
     * it repaints them: none stays read-only.
     * @param {Array} args
     */
    destroy(...args) {
        let me               = this,
            {owner, session} = me,
            {keys}           = owner.view || {};

        owner.un('cellDoubleClick', me.onCellDoubleClick, me);
        keys && !keys.isDestroyed && keys.removeKeys(me.getViewKeys());

        // A grid being destroyed takes the editor's cell with it, and its store and bodies are already gone, so
        // there is nothing left to render against. A plugin destroyed on its own leaves a Row that lives on, and
        // an input nothing owns would stay in its cell until an unrelated render replaced it: cancel repaints it.
        if (owner.isDestroying) {
            me.setSession(null);
            session && me.destroyEditor(session.editor)
        } else {
            me.cancelEdit('destroy')
        }

        super.destroy(...args);

        owner.isDestroying || owner.repaintCells()
    }

    /**
     * Destroys an editor through the Row it was embedded in, while that Row lives. Until the Row's own render lands,
     * the vnode it keeps still names the editor, and an ancestor render collected earlier can land first and walk into
     * that name. Destroying through the Row unlinks the name there. A Row already destroyed with its grid holds nothing
     * to unlink.
     * @param {Neo.form.field.Text} editor
     * @protected
     */
    destroyEditor(editor) {
        editor.destroy(!!editor.parent, true)
    }

    /**
     * Edits a cell wherever it is. Both scrolls move only a target that is out of sight, and an edit whose Row is not
     * rendered yet is born suspended: the render that brings it into sight embodies it.
     * @param {Object} record
     * @param {String} dataField
     * @returns {Boolean} see {@link #startEdit}
     * @protected
     */
    editInSight(record, dataField) {
        let me      = this,
            {owner} = me;

        owner.view.scrollByRows(owner.store.indexOf(record), 0);
        owner.scrollByColumns(owner.columns.indexOf(dataField), 0);

        return me.startEdit(record, dataField, true)
    }

    /**
     * Edits the keyboard's target. A selected cell names it. A selected row with no selected cell — `RowModel`, the
     * grid's default, selects no cells at all — names a record only, so the column is the one the grid last edited
     * while that is still editable, and the record's first editable one otherwise: Enter on the next row goes on in
     * the column the user is working down. With neither selected, the keyboard starts nothing.
     * @protected
     */
    editSelectedCell() {
        let me              = this,
            {columns, view} = me.owner,
            [cellId]        = view.selectedCells,
            [rowRecord]     = view.selectedRecords,
            column, dataField, record;

        if (cellId) {
            dataField = view.getDataField(cellId);
            record    = view.getRecordFromLogicalId(cellId)
        } else if (rowRecord) {
            column    = columns.get(me.lastDataField);
            dataField = (column?.editable && !column.hidden ? column : columns.items.find(item => item.editable && !item.hidden))?.dataField;
            record    = rowRecord
        }

        record && dataField && me.editInSight(record, dataField)
    }

    /**
     * @summary Returns focus to an invalid edit, bringing a suspended cell back into view before its editor mounts.
     * @param {Object} session
     * @protected
     */
    focusEdit(session) {
        let me       = this,
            {owner}  = me,
            {editor} = session,
            rowIndex = owner.store.indexOf(me.getRecord(session));

        if (me.isEmbodied(session)) {
            editor.focus()
        } else {
            editor.on('mounted', () => editor.focus(), me, {once: true});

            rowIndex >= 0 && owner.view.scrollByRows(rowIndex, 0);
            owner.scrollByColumns(owner.columns.indexOf(session.dataField), 0)
        }
    }

    /**
     * The editable cell `step` cells along from the session's, in the column order the arrow keys walk
     * ({@link Neo.selection.grid.BaseModel#dataFields}): a row's last editable cell is followed by the next record's
     * first, and its first preceded by the previous record's last. A logical target — record and `dataField` — so a
     * commit that re-sorts the store cannot move it.
     * @param {Object} session
     * @param {Number} step 1 or -1
     * @returns {{dataField: String, record: Object}|null} null past either end of the store
     * @protected
     */
    getAdjacentEditableCell(session, step) {
        let me         = this,
            {owner}    = me,
            {store}    = owner,
            dataFields = owner.columns.items.filter(column => column.editable && !column.hidden).map(column => column.dataField),
            index      = dataFields.indexOf(session.dataField) + step,
            record     = me.getRecord(session),
            rowIndex   = record ? store.indexOf(record) : -1;

        // A record the store no longer shows has no neighbours
        if (rowIndex < 0) {
            return null
        }

        if (index < 0 || index >= dataFields.length) {
            rowIndex += step;
            index     = step > 0 ? 0 : dataFields.length - 1
        }

        record = rowIndex >= 0 && store.getAt(rowIndex);

        return record ? {dataField: dataFields[index], record} : null
    }

    /**
     * @summary Resolves the session's record while the Grid has a store.
     *
     * The session's `recordId` is the id {@link Neo.grid.View#getRecordId} wrote, so it resolves strictly in the
     * identity mode that produced it: the Store's general lookup checks the business key first, so a record whose
     * key happens to equal a live internal id would receive this edit. A miss stays a miss — an absent original
     * never authorizes writing a namesake.
     * @param {Object} session
     * @returns {Neo.data.Model|null}
     * @protected
     */
    getRecord({recordId}) {
        return this.owner.getRecordById?.(recordId) ?? null
    }

    /**
     * The Row currently rendering a record in a column's body, or null while the record is outside the row pool.
     * @param {Object} record
     * @param {Neo.grid.column.Base} column
     * @returns {Neo.grid.Row|null}
     * @protected
     */
    getRow(record, column) {
        let row = column.getBody()?.getRow(record);

        return row?.record === record ? row : null
    }

    /**
     * @returns {Object[]}
     * @protected
     */
    getViewKeys() {
        let scope = this.id;

        return [
            {fn: 'onEnterKey',  key: 'Enter',  scope},
            {fn: 'onEscapeKey', key: 'Escape', scope},
            {fn: 'onF2Key',     key: 'F2',     scope},
            {fn: 'onTabKey',    key: 'Tab',    scope}
        ]
    }

    /**
     * @summary Holds the editor out of every cell until the matching {@link #releaseEdit}, sharing the active
     * out-render promise across overlapping holds.
     *
     * A column changing body shifts the cells beside it too, and a render that moves the editor between cells can lose
     * its node, so a lock change renders it out first, and the body rendering the column embeds it anew. Removing the
     * focused editor blurs it, and that one leave is owed to the lock change.
     * @returns {Promise<void>} settles once the editor is out of the DOM
     */
    holdEdit() {
        let me        = this,
            {session} = me,
            editor;

        if (!session) {
            return Promise.resolve()
        }

        // Holding an embodied edit out of its cell across a body swap destroys the old projection;
        // a column that cannot suspend cancels immediately rather than waiting on a deferred render.
        if (session.wasEmbodied && me.owner.columns.get(session.dataField)?.cancelEditOnProjectionLoss) {
            me.cancelEdit('projectionLoss');
            return Promise.resolve()
        }

        // Only the first of overlapping lock changes renders the editor out; later callers await that same render
        if (session.held++) {
            return session.holdPromise || Promise.resolve()
        }

        editor              = session.editor;
        session.blurOwed    = editor.containsFocus;
        session.holdPromise = editor.vnode ? me.repaintRow(editor.parent) : Promise.resolve();

        return session.holdPromise
    }

    /**
     * Whether the session's cell is rendered right now: its grid mounted, not held, its record inside the row pool,
     * and its column locked or inside the body's mounted column window. Read from the App Worker's own projection
     * state, so it answers for the render that dropped or restored the embodiment, whatever order its DOM events arrive in.
     * @param {Object} session
     * @returns {Boolean}
     * @protected
     */
    isEmbodied(session) {
        let me     = this,
            column = me.owner.columns.get(session.dataField),
            record = me.getRecord(session),
            body, index;

        if (!me.owner.mounted || session.held || !column || !record || !me.getRow(record, column)) {
            return false
        }

        if (column.locked) {
            return true
        }

        body  = column.getBody();
        index = body.columnPositions.indexOf(session.dataField);

        return index >= body.mountedColumns[0] && index <= body.mountedColumns[1]
    }

    /**
     * Called by every {@link Neo.grid.Body} once a render pass is through — the one place where an embodiment can
     * go. Losing it is neutral by default: the session waits, suspended, for the pass that renders its cell again.
     *
     * A column whose editor cannot be suspended ({@link Neo.grid.column.Base#cancelEditOnProjectionLoss}) cancels the
     * edit instead, with `reason: 'projectionLoss'`. Only an embodiment that existed can be lost — a session born
     * suspended, on its way into sight, is not.
     * @protected
     */
    onBodyRender() {
        let me        = this,
            {session} = me;

        if (!session) {
            return
        }

        if (me.isEmbodied(session)) {
            session.wasEmbodied = true
        } else if (session.wasEmbodied && me.owner.columns.get(session.dataField)?.cancelEditOnProjectionLoss) {
            me.cancelEdit('projectionLoss')
        }
    }

    /**
     * @param {Object} data
     * @param {String} data.dataField
     * @param {Object} data.record
     * @protected
     */
    onCellDoubleClick({dataField, record}) {
        record && dataField && this.startEdit(record, dataField)
    }

    /**
     * Ends the edit when a column stops being editable.
     * @param {Neo.grid.column.Base} column
     */
    onColumnEditableChange(column) {
        !column.editable && this.session?.dataField === column.dataField && this.cancelEdit('notEditable')
    }

    /**
     * @summary Clears deferred unmount blur and pending focus flags once the editor holds focus again.
     * @protected
     */
    onEditorFocusEnter() {
        let {session} = this;

        if (session) {
            session.pendingWindowFocus = false;
            session.windowMoveBlur     = false
        }
    }

    /**
     * Focus leaving the embodied editor — to another cell, or out of the grid — commits a valid draft. Losing the
     * embodiment to a scroll, a lock change or an owner unmount blurs the editor too, and is neutral. Scroll and lock
     * losses return focus to the View and owe it back on {@link #onEditorReprojected}; an owner unmount restores focus
     * once the editor mounts in the target window ({@link #onEditorMounted}). The projected cell can already be
     * back in range while its editor is still unmounted, so a focus leave commits only from a mounted editor.
     * @protected
     */
    onEditorFocusLeave() {
        let me        = this,
            {session} = me;

        if (session?.editor.mounted && !session.blurOwed && !session.windowMoveBlur && me.isEmbodied(session)) {
            me.completeEdit()
        } else if (session?.windowMoveBlur) {
            session.windowMoveBlur = false
        } else if (session) {
            session.blurOwed = false;
            session.refocus  = true;
            session.editor.on('mounted', me.onEditorReprojected, me, {once: true})
        }
    }

    /**
     * @summary Restores focus after an owner unmount once both the grid and its editor are mounted again.
     * @protected
     */
    onEditorMounted() {
        let me        = this,
            {session} = me;

        if (session?.pendingWindowFocus && session.editor.mounted && me.isEmbodied(session)) {
            session.pendingWindowFocus = false;
            session.editor.focus()
        }
    }

    /**
     * A suspended editor, which had focus, is embodied again. Its unmount returned focus to the View, so the editor
     * takes it back only while no newer gesture claimed it: the View still holds focus, and its selection has not
     * changed since ({@link #onSelectionChange}). A gesture moving focus elsewhere keeps the focus it made, and so
     * does one moving the selection inside the View, where DOM focus never moves — even when a later one returns the
     * selection to where it was.
     *
     * The View's focus is read at the mount, not recorded at the gesture: `manager.Focus` settles a leave one gap
     * after its focusout, and an event recorded meanwhile would lag exactly as far, while a suspension whose focus
     * return outlasts that gap would read as the View being left.
     * @protected
     */
    onEditorReprojected() {
        let me        = this,
            {session} = me;

        if (session?.refocus) {
            session.refocus = false;
            me.owner.view.containsFocus && session.editor.focus()
        }
    }

    /**
     * Enter in the editor commits; Enter on the View edits the selected cell.
     *
     * A commit that ends the edit in place leaves the cell selected, so the arrow keys have an anchor to move from.
     * The selection sits here rather than in {@link #completeEdit}, which Tab and a re-activation also call: both of
     * those go on to select a cell of their own, and selecting the edited one first would only cost a round trip.
     * @param {Object} data
     * @protected
     */
    onEnterKey(data) {
        let me = this;

        if (me.owner.body.isEditorEvent(data)) {
            // Read before the commit ends the session
            let {session}        = me,
                {view}           = me.owner,
                {selectionModel} = view,
                dataField        = session?.dataField,
                record           = session && me.getRecord(session);

            me.completeEdit() && record && selectionModel?.selectsCells &&
                selectionModel.select(view.getLogicalCellId(record, dataField))
        } else {
            me.editSelectedCell()
        }
    }

    /**
     * Escape is the one discard: it cancels the session, embodied or not, and leaves the edited cell selected the
     * way a commit does. The double-click that starts an edit deselects the cell on its way in, so without this the
     * cancel ends with nothing selected and the next arrow key is spent re-anchoring instead of moving.
     *
     * The other cancel reasons do not pass through here, which is what keeps this to the gesture a user makes: a
     * `projectionLoss` or `destroy` has no cell on screen to anchor to, and `notEditable` and `disabled` cancel
     * because the cell stopped being a legitimate target.
     * @protected
     */
    onEscapeKey() {
        let me        = this,
            {session} = me;

        if (!session) {
            return
        }

        let {view}           = me.owner,
            {selectionModel} = view,
            {dataField}      = session,
            record           = me.getRecord(session);

        // Before the cancel, not after it: `cancelEdit` fires `cellEditCancel` synchronously, and a listener may
        // destroy the grid or select something else. Selecting first leaves the anchor in place for the ordinary
        // case, lets a listener's newer intent stand as the last word, and keeps this line from reaching into a
        // grid that has already moved on. The selection change only clears the session's `refocus` flag, and the
        // session is destroyed a line later.
        record && selectionModel?.selectsCells && selectionModel.select(view.getLogicalCellId(record, dataField));

        me.cancelEdit('escape')
    }

    /**
     * @param {Object} data
     * @protected
     */
    onF2Key(data) {
        !this.owner.body.isEditorEvent(data) && this.editSelectedCell()
    }

    /**
     * @summary A navigation key on the View is leave-edit intent, including while the editor is suspended. The selection
     * model calls this before moving: a valid draft commits and anchors navigation at its cell; an invalid draft
     * reappears and vetoes navigation.
     * Keys arriving from a field or picker retain their own meaning.
     * @param {Object} data
     * @returns {Boolean} true permits the selection model's existing navigation
     * @protected
     */
    onNavigationKey(data) {
        let me        = this,
            {session} = me;

        if (!session || data.path?.[0]?.id !== me.owner.view.id) {
            return true
        }

        let {view}           = me.owner,
            {selectionModel} = view,
            {dataField}      = session,
            record           = me.getRecord(session);

        if (me.completeEdit()) {
            record && selectionModel?.selectsCells && selectionModel.select(view.getLogicalCellId(record, dataField));
            return true
        }

        me.focusEdit(session);
        return false
    }

    /**
     * Wires activation once the owner, and with it grid.View's key registry, exists.
     */
    onOwnerConstructed() {
        super.onOwnerConstructed();

        let me      = this,
            {owner} = me;

        owner.on('cellDoubleClick', me.onCellDoubleClick, me);
        owner.view.keys.add(me.getViewKeys())
    }

    /**
     * @summary Suspends the editor across an owner unmount and restores pre-move focus once mounted again.
     * Row unmount hooks only forward `mounted` to cell components, so the session editor's `mounted` state is reset
     * explicitly here so its mount in the target window fires `mounted` again.
     * @param {Boolean} mounted
     */
    onOwnerMountedChange(mounted) {
        let me        = this,
            {session} = me;

        if (!session) {
            return
        }

        if (!mounted) {
            if (session.editor.containsFocus) {
                session.windowMoveBlur     = true;
                session.pendingWindowFocus = true
            }

            session.editor.mounted = false
        } else {
            me.onEditorMounted()
        }
    }

    /**
     * @summary Moves the active session editor and View Tab preventDefault registration to the grid's new window.
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    onOwnerWindowIdChange(value, oldValue) {
        let me        = this,
            {session} = me,
            {view}    = me.owner;

        if (!session) {
            return
        }

        session.editor.windowId = value;

        if (view && value !== oldValue) {
            oldValue && Neo.main.DomEvents.unregisterPreventDefaultKeys({
                id      : view.id,
                keys    : ['Tab'],
                windowId: oldValue
            });

            value && Neo.main.DomEvents.registerPreventDefaultKeys({
                id      : view.id,
                keys    : ['Tab'],
                windowId: value
            })
        }
    }

    /**
     * A selection change is the grid's own focus moving: a click on a cell or a row, or keyboard navigation, all of
     * which leave DOM focus on the View. A suspended editor that owes its focus back gives that up
     * ({@link #onEditorReprojected}).
     * @protected
     */
    onSelectionChange() {
        let {session} = this;

        if (session) {
            session.pendingWindowFocus = false;
            session.refocus            = false
        }
    }

    /**
     * Tab in the editor commits and edits the next editable cell, Shift+Tab the previous one. An invalid draft keeps
     * its editor. A cell-selecting model follows the edit, so the arrow keys continue from where it ends, and the
     * View scrolls the new cell into sight the way it does for them.
     *
     * Past the last editable cell, and before the first, the edit commits and ends with focus on the View. With no
     * session the main thread cancels no Tab, so the next one is the browser's own and leaves the grid.
     *
     * The key arrives from the editor, or — while the session's editor is not embodied, or not focused — from the
     * View itself, whose Tab {@link #setSession} claimed. There an invalid draft cannot simply stay where it is: its
     * cell is scrolled back into sight, and the editor takes focus once it is embodied again.
     * @param {Object} data
     * @protected
     */
    onTabKey(data) {
        let me               = this,
            {owner, session} = me,
            {view}           = owner,
            {selectionModel} = view,
            target;

        // Tab on any other node inside the View keeps its default, and is not this edit's
        if (!session || !(owner.body.isEditorEvent(data) || data.path?.[0]?.id === view.id)) {
            return
        }

        // Read before the commit ends the session, and before a re-sort can move the record
        target = me.getAdjacentEditableCell(session, data.shiftKey ? -1 : 1);

        if (!me.completeEdit()) {
            me.focusEdit(session)
        } else if (target) {
            let {dataField, record} = target;

            selectionModel?.selectsCells && selectionModel.select(view.getLogicalCellId(record, dataField));

            // The session's own row is out of sight too, while it is suspended
            me.editInSight(record, dataField)
        }
    }

    /**
     * @summary Ends a {@link #holdEdit}: once the last lock change releases it, clears `holdPromise` and re-embeds
     * the editor.
     */
    releaseEdit() {
        let me        = this,
            {session} = me;

        if (session?.held && !--session.held) {
            session.holdPromise = null;
            me.repaint(session)
        }
    }

    /**
     * Re-renders the Row that shows the session's cell, if any, so the editor enters or leaves it.
     * @param {Object} session
     * @protected
     */
    repaint(session) {
        let me     = this,
            column = me.owner.columns.get(session.dataField),
            record = me.getRecord(session);

        column && record && me.repaintRow(me.getRow(record, column))
    }

    /**
     * @summary Re-renders a Row silently and flushes it through {@link Neo.grid.View#flushRowUpdates}.
     * The promise owns the render's outcome, since no caller reports it: a Row destroyed with its
     * grid rejects with `Neo.isDestroyed`, an expected end to this render; anything else is a failure.
     * @param {Neo.grid.Row|null} row
     * @returns {Promise<void>} settles once the render has landed
     * @protected
     */
    repaintRow(row) {
        let view = this.owner?.view;

        if (!row || !view) {
            return Promise.resolve()
        }

        row.createVdom(true, false);

        return view.flushRowUpdates({forceFullDepth: true, includeComponents: true, returnPromise: true, rows: [row]}).catch(reason => {
            reason !== Neo.isDestroyed && console.error('grid.plugin.CellEditing: repaint failed', {id: row.id, reason})
        })
    }

    /**
     * The single write to {@link #session}. While a session is open, Tab on the View belongs to the edit: the main
     * thread cancels its default for the View's node, so a Tab pressed while the editor is not embodied — its cell
     * scrolled out of the row pool or the column window — reaches {@link #onTabKey} instead of leaving the grid
     * with the draft open. With no session the View's Tab is the browser's own again. For the same span the plugin
     * hears the View's selection changes ({@link #onSelectionChange}).
     * @param {Object|null} session
     * @protected
     */
    setSession(session) {
        let me               = this,
            {view}           = me.owner,
            {selectionModel} = view || {},
            wasSet           = !!me.session;

        me.session = session;

        if (!!session !== wasSet && view) {
            Neo.main.DomEvents[session ? 'registerPreventDefaultKeys' : 'unregisterPreventDefaultKeys']({
                id      : view.id,
                keys    : ['Tab'],
                windowId: view.windowId
            });

            selectionModel && !selectionModel.isDestroyed &&
                selectionModel[session ? 'on' : 'un']('selectionChange', me.onSelectionChange, me)
        }
    }

    /**
     * Edits a cell: a valid draft of another cell is committed first, and the editor is embodied, then focused once
     * it mounts. Activating the cell already being edited only returns focus to its editor.
     *
     * The record holds what {@link #completeEdit} writes: the field's submit value. A field whose selection
     * key differs from that value needs to know which one it is receiving when the edit opens.
     * Enter in the editor is the grid's commit, so a picker editor starts with
     * {@link Neo.form.field.Picker#showPickerOnEnter} off: its own Enter would open a picker for the edit it ends.
     * @param {Object} record
     * @param {String} dataField
     * @param {Boolean} [allowSuspended=false] true starts the edit on a cell whose Row is not rendered: the session is
     * born suspended, and the Row embodies it on the render that brings the record into the pool
     * @returns {Boolean} false when the cell is not editable, not rendered, or an invalid draft blocks
     */
    startEdit(record, dataField, allowSuspended=false) {
        let me               = this,
            {owner}          = me,
            column           = owner.columns.get(dataField),
            recordId         = owner.view.getRecordId(record),
            {selectionModel} = owner.view,
            {session}        = me,
            editor, row;

        if (me.disabled || !column?.editable || column.hidden) {
            return false
        }

        if (session?.recordId === recordId && session.dataField === dataField) {
            me.isEmbodied(session) && session.editor.focus();
            return true
        }

        row = me.getRow(record, column);

        if (!row && !allowSuspended || !me.completeEdit()) {
            return false
        }

        editor = Neo.create({
            module                   : TextField,
            focusReturnPreventScroll : true,
            initialValueIsSubmitValue: true,
            showPickerOnEnter        : false,
            ...column.editor,
            appName  : owner.appName,
            cls      : NeoArray.union(column.editor?.cls || [], ['neo-grid-editor']),
            hideLabel: true,
            // The Row embedding the editor takes it over as its parent; until one does, its body stands in
            parentId: (row || column.getBody()).id,
            theme   : (row || owner).theme,
            value   : record.get(dataField),
            windowId: owner.windowId
        });

        editor.on({
            focusEnter: me.onEditorFocusEnter,
            focusLeave: me.onEditorFocusLeave,
            mounted   : me.onEditorMounted,
            scope     : me
        });

        // A model that selects rows follows the edit by its row, so every end — commit, cancel, Tab past the last
        // cell — leaves the keyboard an anchor, and a selected cell's row stays selected as Tab walks into the next
        // record. A double-click has just toggled its row on and off again. Reported the way the model reports a row
        // click, and between sessions: this plugin hears selection changes only while one is open.
        if (selectionModel?.selectsRows && !selectionModel.isSelectedRow(recordId)) {
            selectionModel.selectRow(recordId);
            owner.view.fire('select', {record});
            selectionModel.fireRowSelectionChange()
        }

        // And a model that selects columns by its column, the way a cell click does: the arrow keys step the column
        // from where it is, so one left behind by Tab would trail the selected cell from then on
        selectionModel?.selectsColumns && selectionModel.setSelectedColumns([dataField]);

        // Only the editor's own mount proves its input is in the DOM: a Row render already in flight settles the
        // repaint's promise before the render inserting the editor lands. An edit ending sooner destroys the editor,
        // and this listener with it.
        //
        // Selecting belongs to the ACTIVATION, which is why it sits here and not beside the `focus()` above: that one
        // re-focuses an edit already open, and a caret the user placed is theirs to keep. A field with no text to
        // select — a CheckBox editor extends `form.field.Base`, not `Text` — has no `selectText` and skips it.
        editor.on('mounted', () => {
            editor.focus();
            editor.selectText?.()
        }, me, {once: true});

        me.lastDataField = dataField;

        me.setSession({blurOwed: false, dataField, editor, held: 0, holdPromise: null, pendingWindowFocus: false, recordId, windowMoveBlur: false});
        me.session.wasEmbodied = me.isEmbodied(me.session);
        me.repaint(me.session);

        return true
    }

    /**
     * @summary The one write of a committed draft, run while the session is still open. This `record.set` ends the
     * session first, so the rows the store repaints render without the editor. A subclass that routes the write
     * elsewhere, and can be refused there, overrides it and returns the refusal's message: {@link #completeEdit} then
     * keeps the session, its draft and its editor as they are.
     * @param {Object}         data
     * @param {String}         data.dataField Field name being edited
     * @param {Neo.data.Model} data.record    Target record for the edit
     * @param {*}              data.value     The editor's submit value
     * @returns {String|null} why the write was refused, or null once it is written
     * @protected
     */
    writeEdit({dataField, record, value}) {
        this.setSession(null);
        record.set({[dataField]: value});
        return null
    }
}

export default Neo.setupClass(CellEditing);
