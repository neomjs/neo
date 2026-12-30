import Base           from '../core/Base.mjs';
import Button         from '../button/Base.mjs';
import CardItems      from './CardItems.mjs';
import Catalog        from '../localization/Catalog.mjs';
import Component      from '../component/Base.mjs';
import Dialog         from '../dialog/Base.mjs';
import Toolbar        from '../toolbar/Base.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * @summary Card creation and removal, mixed into {@link Neo.board.Container}.
 * @description Supplies the single-writer operations {@link #addCard} and {@link #removeCard} — one store change,
 * an announcement and an event each, both asking {@link Neo.board.CardRefusals#refuseCardEdit} with their own
 * action — plus the opt-in controls: `cardCreation_` puts an add button below every column body which opens the
 * shared editor on a draft that never enters the store, and `cardRemoval_` adds a Delete button to the editor
 * footer and binds the Delete and Backspace keys, both gated by {@link #confirmRemove}.
 * @class Neo.board.CardOperations
 * @extends Neo.core.Base
 */
class CardOperations extends Base {
    /**
     * English labels and translator context for the creation and removal controls.
     * @member {Object} i18n
     * @static
     */
    static i18n = {
        'neo.board.cardOperations.action.add'           : {context: 'Label of the button below a column body that opens the editor for a new card', default: 'Add card'},
        'neo.board.cardOperations.confirmRemove.accept' : {context: 'Label of the button that confirms a card removal', default: 'Remove'},
        'neo.board.cardOperations.confirmRemove.cancel' : {context: 'Label of the button that cancels a card removal', default: 'Cancel'},
        'neo.board.cardOperations.confirmRemove.message': {context: 'Question the built-in removal dialog asks; {count} is the number of cards', default: 'Remove {count} {cards}?'},
        'neo.board.cardOperations.confirmRemove.title'  : {context: 'Title of the built-in removal confirmation dialog', default: 'Remove cards'}
    }

    static config = {
        /**
         * @member {String} className='Neo.board.CardOperations'
         * @protected
         */
        className: 'Neo.board.CardOperations',
        /**
         * Config overrides merged into every column's add button, so an app can restyle it. Columns read the
         * board's config into their own `addButtonConfig`, which a column config can override.
         * @member {Object|null} addButtonConfig_=null
         * @reactive
         */
        addButtonConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * True puts an add button below every column body. The button opens the shared card editor on a draft
         * for that column's status and lane; saving adds one card, Cancel and Escape add none. False by default,
         * so existing boards look as before. A board with `editable: false` hides the button.
         * @member {Boolean} cardCreation_=false
         * @reactive
         */
        cardCreation_: false,
        /**
         * True adds a Delete button to the card editor footer and binds the Delete and Backspace keys for the
         * focused card or the selection. Both ask {@link #confirmRemove} first. False by default. A board with
         * `editable: false` hides the button and ignores the keys.
         * @member {Boolean} cardRemoval_=false
         * @reactive
         */
        cardRemoval_: false
    }

    /**
     * Monotonic counters behind the generated card keys of {@link #createCardData} and the dialog ids of
     * {@link #createConfirmDialog}. Mixin class fields never reach the host instance, so both counters
     * initialize lazily on the board itself.
     * @member {Number} generatedKeyCount
     * @member {Number} confirmDialogCount
     */

    /**
     * @summary Adds one card. This is the creation writer: the column's add button, the card editor's create mode
     * and an agent on the Neural Link (`call_method(boardId, 'addCard', [{status, fields}])`) all commit through
     * it.
     * @description The row comes from {@link #createCardData}, which makes the key. The order is ranked against
     * the column's visible records — at `index`, or appended — and travels inside the row, so one `store.add`
     * carries the whole card and the store changes once. The new record is announced and focused (a sliced column
     * scrolls it into view first); when the store's filter hides it, the announcement says so. The write asks
     * {@link Neo.board.CardRefusals#refuseCardEdit} with `action: 'add'` first: a refusal writes nothing,
     * announces the message, fires `cardRefused` and returns the refusal. `editable: false` hides the controls
     * but does not stop this writer, exactly like {@link Neo.board.Container#moveCard}.
     * @param {Object} data
     * @param {Object} [data.fields={}] The card's fields; the status, lane and order this method own win
     * @param {Number|null} [data.index=null] The index among the column's visible cards; null appends
     * @param {String|null} [data.lane=null] The swimlane value when {@link Neo.board.Container#laneField} is set
     * @param {String} data.status The target column's status
     * @returns {Object|null} The added record, `{status: 'refused', message}` for a refused add, or null when the
     * column does not resolve
     */
    addCard({fields={}, index=null, lane=null, status}) {
        let me                  = this,
            {orderField, store} = me,
            column, order, position, record, refusal, row, slice, title;

        if (!store || !status || !(column = me.getColumn(status, lane))) {
            return null
        }

        row = me.createCardData({fields, lane, status});

        slice    = me.getColumnRecords(status, lane);
        position = index == null ? slice.length : Math.max(0, Math.min(index, slice.length));
        order    = me.getMoveOrder(slice, position);

        if (order === null) {
            me.rebalanceColumn(status, lane);
            order = me.getMoveOrder(me.getColumnRecords(status, lane), position)
        }

        row[orderField] = order;

        refusal = me.refuseCardEdit({action: 'add', from: null, record: row, records: [row], to: {index: position, lane, status}});

        if (refusal) {
            return me.reportRefusal({action: 'add', from: null, message: refusal.message, record: row, to: {index: position, lane, status}})
        }

        store.add(row);

        record = me.getSourceRecord(me.getKey(row));
        title  = record[CardItems.getTitleField(me.cardItems)] ?? me.getKey(record);

        if (store.get(me.getKey(record)) == null) {
            me.announce(`${title} was added, but the current filter hides it`)
        } else {
            me.announce(`${title} added to ${column.title ?? status}, position ${position + 1} of ${slice.length + 1}`)
        }

        me.fire('cardAdd', {action: 'add', index: position, lane, record, status});

        if (me.selectionModel) {
            me.selectionModel.focusRecord(record).catch(() => {})
        }

        return record
    }

    /**
     * @summary Re-syncs the columns' add buttons when the board's `addButtonConfig` changes after construction
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetAddButtonConfig(value, oldValue) {
        oldValue !== undefined && this.syncAddButtons()
    }

    /**
     * @summary Shows or hides every column's add button when `cardCreation` changes after construction
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetCardCreation(value, oldValue) {
        oldValue !== undefined && this.syncAddButtons()
    }

    /**
     * @summary Updates an open card editor when `cardRemoval` changes after construction
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetCardRemoval(value, oldValue) {
        oldValue !== undefined && this.cardEditor?.syncEditable()
    }

    /**
     * @summary Asks whether a removal may happen. The editor's Delete button and the Delete and Backspace keys
     * both ask here first; {@link #removeCard} called from code does not.
     * @description The default builds the board's own confirmation dialog and resolves true only from its Remove
     * button. Override it to ask differently — a custom dialog, an app rule, or `Promise.resolve(true)` to skip
     * the question. It must not write.
     * @param {Object[]} records The records about to be removed
     * @returns {Promise<Boolean>} Resolves true when the removal may proceed
     * @protected
     */
    confirmRemove(records) {
        let me    = this,
            count = records.length;

        return new Promise(resolve => {
            let dialog = me.createConfirmDialog(resolve);

            dialog.down({id: `${dialog.id}__message`})?.set({
                text: me.t('neo.board.cardOperations.confirmRemove.message', {cards: count === 1 ? 'card' : 'cards', count})
            });

            dialog.show()
        })
    }

    /**
     * @summary Builds the row for a new card, including its key. Override it to shape the row or to name the key
     * yourself; the default generates a `card-<n>` key no existing record carries. The row never enters the store
     * here — a draft stays a plain object until {@link #addCard} adds it.
     * @param {Object} data
     * @param {Object} [data.fields={}] The card's fields; a `keyProperty` member names the key directly
     * @param {String|null} [data.lane=null] The swimlane value
     * @param {String} data.status The column's status
     * @returns {Object} The new row with its key, status, lane and fields, but no order yet
     * @protected
     */
    createCardData({fields={}, lane=null, status}) {
        let me                              = this,
            {laneField, statusField, store} = me,
            keyProperty                     = store?.keyProperty ?? 'id',
            key                             = fields[keyProperty],
            row;

        if (key == null) {
            do {
                me.generatedKeyCount = (me.generatedKeyCount ?? 0) + 1;
                key = `card-${me.generatedKeyCount}`
            } while (store?.get(key) || me.getSourceRecord(key));
        }

        row = {...fields, [keyProperty]: key, [statusField]: status};

        laneField && (row[laneField] = lane);

        return row
    }

    /**
     * @summary Builds the board's own removal confirmation dialog for one question, with a message node and a
     * Remove and a Cancel button. Either button settles the pending {@link #confirmRemove} promise and destroys
     * the dialog.
     * @param {Function} resolve The pending promise's resolve
     * @returns {Neo.dialog.Base}
     * @protected
     */
    createConfirmDialog(resolve) {
        let me = this,
            dialog, settle, dialogId;

        settle = confirmed => {
            resolve(confirmed);
            dialog.destroy(true)
        };

        dialogId = `${me.id}__confirm-remove-${me.confirmDialogCount = (me.confirmDialogCount ?? 0) + 1}`;

        dialog = Neo.create(Dialog, {
            appName : me.appName,
            windowId: me.windowId,
            id      : dialogId,
            modal   : true,
            title   : me.t('neo.board.cardOperations.confirmRemove.title'),
            headers : [{
                module: Toolbar,
                dock  : 'bottom',
                id    : `${dialogId}__footer`,
                items : [{
                    module : Button,
                    handler: () => settle(true),
                    id     : `${dialogId}__accept`,
                    text   : me.t('neo.board.cardOperations.confirmRemove.accept')
                }, {
                    module : Button,
                    handler: () => settle(false),
                    id     : `${dialogId}__cancel`,
                    text   : me.t('neo.board.cardOperations.confirmRemove.cancel')
                }]
            }],
            items: [{
                module: Component,
                cls   : ['neo-board-confirm-remove-message'],
                id    : `${dialogId}__message`,
                text  : ''
            }]
        });

        return dialog
    }

    /**
     * @summary The record that keeps focus after {@link #removeCard} removed `records`: the next visible card of
     * the first removed record's column, else the previous one, else null.
     * @param {Object[]} records The removed records, in board order
     * @returns {Object|null}
     * @protected
     */
    getRemoveFocusTarget(records) {
        let me    = this,
            first = records[0],
            pos   = me.getCardPosition(first),
            slice = me.getColumnRecords(pos.status, pos.lane).filter(record => !records.includes(record));

        return slice[pos.index] ?? slice[pos.index - 1] ?? null
    }

    /**
     * @summary Opens the shared card editor on a draft for a column, without adding anything to the store.
     * @description The draft is a plain row from {@link #createCardData}; every other view of the store stays
     * untouched, and Cancel or Escape discard it. Saving routes through {@link #addCard}. A board with
     * `editable: false` or an unknown column opens nothing.
     * @param {Object} data
     * @param {String|null} [data.lane=null] The swimlane value
     * @param {String} data.status The column's status
     * @returns {Neo.board.CardEditor|null}
     */
    openCardCreator({lane=null, status}) {
        let me = this;

        if (me.editable === false || !me.getColumn(status, lane)) {
            return null
        }

        return me.getCardEditor().openForDraft(me.createCardData({lane, status}), {lane, status})
    }

    /**
     * @summary Removes one card or several. This is the removal writer: the editor's Delete button, the Delete
     * and Backspace keys and an agent on the Neural Link (`call_method(boardId, 'removeCard', [[key]])`) all
     * commit through it.
     * @description Records resolve from records, keys or card ids; unknown keys are ignored. The write asks
     * {@link Neo.board.CardRefusals#refuseCardEdit} with `action: 'remove'` for each record first — the first
     * refusal refuses the whole batch, writes nothing, announces the message, fires `cardRefused` and returns
     * the refusal. One `store.remove` carries the whole batch, so the store changes once. Focus lands on a
     * neighbour ({@link #getRemoveFocusTarget}), the removal is announced and `cardRemove` fires after the
     * store change. `editable: false` hides the controls but does not stop this writer.
     * @param {Object|Object[]|String|Number|String[]|Number[]} records The records, keys or card ids to remove
     * @returns {Object[]|null} The removed records, `{status: 'refused', message}` for a refused removal, or
     * null when nothing resolves
     */
    removeCard(records) {
        let me      = this,
            {store} = me,
            list, neighbour, refusal;

        if (!store) {
            return null
        }

        list = (Array.isArray(records) ? records : [records])
            .map(item => item !== null && typeof item === 'object' ? (item.record ?? item) : me.getSourceRecord(item))
            .filter((record, index, array) =>
                record && me.getSourceRecord(me.getKey(record)) === record && array.indexOf(record) === index
            );

        if (!list.length) {
            return null
        }

        for (const record of list) {
            let from = me.getCardPosition(record);

            refusal = me.refuseCardEdit({action: 'remove', from, record, records: list, to: null});

            if (refusal) {
                return me.reportRefusal({action: 'remove', from, message: refusal.message, record, records: list, to: null})
            }
        }

        neighbour = me.getRemoveFocusTarget(list);

        store.remove(list);

        me.announce(list.length === 1
            ? `${list[0][CardItems.getTitleField(me.cardItems)] ?? me.getKey(list[0])} removed`
            : `${list.length} cards removed`);

        me.fire('cardRemove', {action: 'remove', records: list});

        if (neighbour && me.selectionModel) {
            me.selectionModel.focusRecord(neighbour).catch(() => {})
        }

        return list
    }

    /**
     * @summary Pushes the board's `addButtonConfig` into every column and re-syncs each column's add button
     * @protected
     */
    syncAddButtons() {
        let me = this;

        me.getColumns().forEach(column => {
            if (me.addButtonConfig) {
                column.addButtonConfig = me.addButtonConfig
            }

            column.syncAddButton?.()
        })
    }

    /**
     * @summary Re-syncs every creation and removal control after `editable` changed. {@link Neo.board.CardRefusals}
     * calls this hook at the end of its own `afterSetEditable`.
     * @protected
     */
    syncCardControls() {
        let me = this;

        me.syncAddButtons();
        me.cardEditor?.syncEditable()
    }
}

/**
 * Fires after `addCard()` added a record: by the column's add button and the editor's create mode, or by code.
 * @event cardAdd
 * @param {Object}        data
 * @param {String}        data.action   'add'
 * @param {Number}        data.index    The index among the column's visible cards
 * @param {String|null}   data.lane     The swimlane value
 * @param {Object}        data.record   The added record
 * @param {String}        data.status   The column's status
 */

/**
 * Fires after `removeCard()` removed records: by the editor's Delete button, the Delete or Backspace key, or code.
 * @event cardRemove
 * @param {Object}   data
 * @param {String}   data.action   'remove'
 * @param {Object[]} data.records  The removed records
 */

Catalog.registerDefaults(CardOperations.i18n, 'Neo.board.CardOperations');

export default Neo.setupClass(CardOperations);
