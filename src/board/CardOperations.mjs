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
        'neo.board.cardOperations.confirmRemove.message': {
            context: 'Question the built-in removal dialog asks; {count} is the number of cards',
            default: {one: 'Remove {count} card?', other: 'Remove {count} cards?'},
            params : ['count']
        },
        'neo.board.cardOperations.confirmRemove.title'  : {context: 'Title of the built-in removal confirmation dialog', default: 'Remove cards'}
    }

    static config = {
        /**
         * @member {String} className='Neo.board.CardOperations'
         * @protected
         */
        className: 'Neo.board.CardOperations',
        /**
         * Config overrides merged into every column's add button, so an app can restyle it. The effective config
         * is derived per column at use time: a column's own `addButtonConfig` wins, the board's fills the columns
         * without one. Setting it to null leaves the columns without an own config unstyled — their buttons keep
         * their current style — and never touches a column's own config.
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
     * all cards of the column — filter-hidden ones included, through {@link Neo.board.Container#getColumnSlice} —
     * at `index`, or appended, and travels inside the row, so one `store.add` carries the whole card. The write
     * asks {@link Neo.board.CardRefusals#refuseCardEdit} with `action: 'add'` before anything is written: a
     * refusal writes nothing, not even a renumber, announces the message, fires `cardRefused` and returns the
     * refusal. A key that exists already refuses the same way. The new record is announced; when the store's
     * filter hides it, the announcement says so. The writer never moves the user's focus — the editor's Save
     * hands it to the new card through {@link #focusAddedCard}. `editable: false` hides the controls but does
     * not stop this writer, exactly like {@link Neo.board.Container#moveCard}.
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
            column, order, position, record, refusal, row, slice, title, visible;

        if (!store || !status || !(column = me.getColumn(status, lane))) {
            return null
        }

        row = me.createCardData({fields, lane, status});

        // A key that exists already refuses the add before anything is written, like Gantt addTask() does
        if (me.getSourceRecord(me.getKey(row))) {
            return me.reportRefusal({
                action : 'add',
                from   : null,
                message: `The key "${me.getKey(row)}" exists already`,
                record : row,
                to     : {index, lane, status}
            })
        }

        // Rank among ALL cards of the column, filter-hidden ones included, like moveCard() — before any write
        slice   = me.getColumnSlice({status, lane});
        visible = me.getColumnRecords(status, lane);

        if (index == null || !visible.length) {
            position = slice.length
        } else {
            let boundary = Math.min(Math.max(index, 0), visible.length);
            position = boundary < visible.length ? slice.indexOf(visible[boundary]) : slice.indexOf(visible.at(-1)) + 1
        }

        position = position < 0 ? slice.length : Math.min(position, slice.length);
        order    = me.getMoveOrder(slice, position);

        // Ask before anything is written: a refused add never renumbers the shared order values
        refusal = me.refuseCardEdit({action: 'add', from: null, record: row, records: [row], to: {index: position, lane, status}});

        if (refusal) {
            return me.reportRefusal({action: 'add', from: null, message: refusal.message, record: row, to: {index: position, lane, status}})
        }

        // A gap too small to split renumbers the column first — only after the question passed, as moveCard() does
        if (order === null) {
            me.rebalanceColumn(status, lane);
            order = me.getMoveOrder(slice, position)
        }

        row[orderField] = order;

        store.add(row);

        record = me.getSourceRecord(me.getKey(row));
        title  = record[CardItems.getTitleField(me.cardItems)] ?? me.getKey(record);

        if (store.get(me.getKey(record)) == null) {
            me.announce(`${title} was added, but the current filter hides it`)
        } else {
            me.announce(`${title} added to ${column.title ?? status}, position ${position + 1} of ${slice.length + 1}`)
        }

        me.fire('cardAdd', {action: 'add', index: me.getCardPosition(record).index, lane, record, status});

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
     * @summary Closes the open confirmation question, if any, settling its promise with false. A second question
     * and the board's own destroy both call this, so no question is ever left unanswered.
     * @protected
     */
    closeConfirmDialog() {
        let me     = this,
            dialog = me.openConfirmDialog;

        if (dialog && !dialog.isDestroyed) {
            dialog.close()
        }

        me.openConfirmDialog = null
    }

    /**
     * @summary Asks whether a removal may happen. The editor's Delete button and the Delete and Backspace keys
     * both ask here first; {@link #removeCard} called from code does not.
     * @description The default builds the board's own confirmation dialog and resolves true only from its Remove
     * button. Every way out — Remove, Cancel, Escape, the header X, a second question or the board's destroy —
     * settles the promise, so no question is left open. Override it to ask differently — a custom dialog, an app
     * rule, or `Promise.resolve(true)` to skip the question. It must not write.
     * @param {Object[]} records The records about to be removed
     * @returns {Promise<Boolean>} Resolves true when the removal may proceed
     * @protected
     */
    confirmRemove(records) {
        let me    = this,
            count = records.length;

        // A second question closes the open one first, so every question settles exactly once
        me.closeConfirmDialog();

        return new Promise(resolve => {
            let dialog = me.createConfirmDialog(resolve);

            me.openConfirmDialog = dialog;

            dialog.down({id: `${dialog.id}__message`})?.set({
                text: me.t('neo.board.cardOperations.confirmRemove.message', {count})
            });

            dialog.show()
        })
    }

    /**
     * @summary Builds the row for a new card, including its key. Override it to shape the row or to name the key
     * yourself; the default generates a `card-<n>` key no existing record carries. A key already present in
     * `fields` is kept, so a draft saved through the editor keeps the key and the untouched defaults it was
     * opened with. A board whose key field is numeric must override it: a `card-<n>` key does not fit an `Int`
     * field. The row never enters the store here — a draft stays a plain object until {@link #addCard} adds it.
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
     * @summary Builds the board's own removal confirmation dialog for one question, with a message node, a header
     * close action and a Remove and a Cancel button. Every way out — either button, Escape, the header X or a
     * direct destroy — settles the pending {@link #confirmRemove} promise exactly once: true only when Remove
     * was pressed. No way out leaves the question unanswered.
     * @param {Function} resolve The pending promise's resolve
     * @returns {Neo.dialog.Base}
     * @protected
     */
    createConfirmDialog(resolve) {
        let me       = this,
            answer   = false,
            settled  = false,
            dialogId = `${me.id}__confirm-remove-${me.confirmDialogCount = (me.confirmDialogCount ?? 0) + 1}`,
            dialog, settle;

        settle = value => {
            if (!settled) {
                settled = true;
                resolve(value);

                if (me.openConfirmDialog === dialog) {
                    me.openConfirmDialog = null
                }
            }
        };

        dialog = Neo.create(Dialog, {
            appName     : me.appName,
            windowId    : me.windowId,
            id          : dialogId,
            headerConfig: {actions: ['close']},
            modal       : true,
            theme       : me.theme,
            title       : me.t('neo.board.cardOperations.confirmRemove.title'),
            headers     : [{
                module: Toolbar,
                dock  : 'bottom',
                id    : `${dialogId}__footer`,
                items : [{
                    module : Button,
                    handler: () => { answer = true; dialog.close() },
                    id     : `${dialogId}__accept`,
                    text   : me.t('neo.board.cardOperations.confirmRemove.accept')
                }, {
                    module : Button,
                    handler: () => dialog.close(),
                    id     : `${dialogId}__cancel`,
                    text   : me.t('neo.board.cardOperations.confirmRemove.cancel')
                }]
            }],
            items: [{
                module: Component,
                cls   : ['neo-board-confirm-remove-message'],
                id    : `${dialogId}__message`,
                style : {padding: '16px 24px'},
                text  : ''
            }]
        });

        dialog.on('close', () => settle(answer));

        // A direct destroy fires no close: the isDestroying config still settles the question with false
        dialog.observeConfig(dialog, 'isDestroying', isDestroying => isDestroying && settle(false));

        return dialog
    }

    /**
     * @summary Hands the focus to a freshly added card after a user action — the editor's Save — never from the
     * writer itself. The worker-side note ({@link Neo.board.SelectionModel#focusedKey}) updates first, so the
     * arrow keys follow; the DOM focus waits for the card to mount (right after `store.add()` it is not mounted
     * yet) and then moves only when it was lost from `restoreFromId`, so a user typing elsewhere keeps it.
     * @param {Object} record The added record
     * @param {String} [restoreFromId] Id of the component the focus departs from, usually the closing editor
     * @returns {Promise<Neo.board.Card|null>}
     * @protected
     */
    async focusAddedCard(record, restoreFromId=undefined) {
        let me   = this,
            card = null;

        if (!me.store || !record) {
            return null
        }

        card = me.selectionModel
            ? await me.selectionModel.focusRecord(record, {focusDom: false})
            : me.getCard(record);

        if (card && !card.isDestroyed) {
            if (!card.mounted) {
                await card.mountedPromise
            }

            if (!card.isDestroyed) {
                card.focus({id: card.id, restoreFrom: restoreFromId})
            }
        }

        return card
    }

    /**
     * @summary The record that keeps focus after {@link #removeCard} removed `records`: the next visible survivor
     * after the focused card in its column, else the previous one, else the first card of another open column, so
     * the arrow keys keep working when a column empties. The neighbour is resolved relative to the focused record
     * itself, so the order of `records` and the focused card's position inside it do not matter.
     * @param {Object[]} records The removed records, in any order
     * @param {Object} [focusedRecord=records[0]] The removed record that holds the focus
     * @returns {Object|null}
     * @protected
     */
    getRemoveFocusTarget(records, focusedRecord=records[0]) {
        let me      = this,
            pos     = me.getCardPosition(focusedRecord),
            visible = me.getColumnRecords(pos.status, pos.lane),
            index   = visible.indexOf(focusedRecord),
            removed = new Set(records),
            target  = null;

        // The next survivor after the focused card, else the previous one — walked on the visible column, so
        // removed cards before the focused one cannot shift the index
        for (let i = index + 1; i < visible.length; i++) {
            if (!removed.has(visible[i])) {
                target = visible[i];
                break
            }
        }

        if (!target) {
            for (let i = index - 1; i >= 0; i--) {
                if (!removed.has(visible[i])) {
                    target = visible[i];
                    break
                }
            }
        }

        if (!target) {
            for (const column of me.getOpenColumns()) {
                if (column.status === pos.status && column.laneValue === pos.lane) {
                    continue
                }

                let others = me.getColumnRecords(column.status, column.laneValue).filter(record => !removed.has(record));

                if (others.length) {
                    target = others[0];
                    break
                }
            }
        }

        return target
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
     * @description Records resolve from records, cards or keys — card ids are not resolved; unknown keys are
     * ignored. The write asks {@link Neo.board.CardRefusals#refuseCardEdit} with `action: 'remove'` for each
     * record first — the first refusal refuses the whole batch, writes nothing, announces the message, fires
     * `cardRefused` and returns the refusal. One `store.remove` carries the whole batch, so the store changes
     * once. A neighbour ({@link #getRemoveFocusTarget}) takes the focus only when the focused card goes, and
     * the engine moves it only when that focus was lost, so an app calling this writer while the user types in
     * another field never steals it. The removal is announced and `cardRemove` fires after the store change.
     * `editable: false` hides the controls but does not stop this writer.
     * @param {Object|Object[]|String|Number|String[]|Number[]} records The records, cards or keys to remove
     * @returns {Object[]|null} The removed records, `{status: 'refused', message}` for a refused removal, or
     * null when nothing resolves
     */
    removeCard(records) {
        let me      = this,
            {store} = me,
            focusedGoes, focusedRecord, list, neighbour, refusal, restoreFromId;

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

        // A neighbour takes the focus only when the focused card goes; an app calling this writer while the user
        // types in another field leaves the focus alone
        focusedGoes = me.selectionModel?.focusedKey != null && list.some(record => me.getKey(record) === me.selectionModel.focusedKey);

        if (focusedGoes) {
            focusedRecord = list.find(record => me.getKey(record) === me.selectionModel.focusedKey);
            neighbour     = me.getRemoveFocusTarget(list, focusedRecord);
            restoreFromId = me.getCardId(focusedRecord)
        }

        store.remove(list);

        me.announce(list.length === 1
            ? `${list[0][CardItems.getTitleField(me.cardItems)] ?? me.getKey(list[0])} removed`
            : `${list.length} cards removed`);

        me.fire('cardRemove', {action: 'remove', records: list});

        if (focusedGoes) {
            if (neighbour && me.selectionModel) {
                me.selectionModel.focusRecord(neighbour, {restoreFrom: restoreFromId}).catch(() => {})
            } else if (!neighbour) {
                // the board is empty: hand focus to the board itself, still guarded by the engine
                me.focus({children: true, id: me.id, restoreFrom: restoreFromId})
            }
        }

        return list
    }

    /**
     * @summary Re-syncs every column's add button — its visibility and its effective config — after a board-level
     * change. The effective config is derived per column at use time: the column's own `addButtonConfig` wins,
     * the board's fills the columns without one.
     * @protected
     */
    syncAddButtons() {
        let me = this;

        me.getColumns().forEach(column => column.syncAddButton?.())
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
 * @param {Number}        data.index    The index among the column's visible cards, like `cardMove`'s `to.index`;
 *                                      -1 when the active filter hides the added card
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
