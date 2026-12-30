import Base      from '../core/Base.mjs';
import CardItems from './CardItems.mjs';

/**
 * @summary The rules that refuse a card move, and the read-only switch, mixed into {@link Neo.board.Container}.
 * @description {@link Neo.board.Container#moveCard} and the drag preview ask {@link #getMoveRefusal}, which asks
 * {@link #refuseCardEdit} for each card of the move: a column's `acceptsFrom` and `wipLimit`, then the app's
 * {@link #cardValidator}. Asking writes nothing; {@link #reportRefusal} announces a refusal and fires `cardRefused`.
 * @class Neo.board.CardRefusals
 * @extends Neo.core.Base
 */
class CardRefusals extends Base {
    /**
     * Valid values for wipPolicy
     * @member {String[]} wipPolicies=['mark','block']
     * @protected
     * @static
     */
    static wipPolicies = ['mark', 'block']

    static config = {
        /**
         * @member {String} className='Neo.board.CardRefusals'
         * @protected
         */
        className: 'Neo.board.CardRefusals',
        /**
         * Decides whether a card edit may happen: a function, or the name of a method on the board's controller or
         * the board. It gets `{action, from, record, records, to}` — a move has both ends, an add has `from: null`
         * and a removal has `to: null`, so read the ends with `?.` — and answers only: `true` or `undefined`
         * allows, `false` refuses with a default message that fits the action, and a String refuses and is the
         * message. `records` holds every card of the same drop. The drag preview asks it as well, so it can run
         * more than once per move and must not write.
         * @member {Function|String|null} cardValidator=null
         */
        cardValidator: null,
        /**
         * False makes the cards read-only for users: no drag, no move keys, no rename and no Save in the card editor.
         * {@link Neo.board.Container#moveCard} called from code still runs.
         * @member {Boolean} editable_=true
         * @reactive
         */
        editable_: true,
        /**
         * What a column's `wipLimit` does: `'mark'` marks a status above its limit, `'block'` also refuses a move that
         * would raise the status total above it. The total counts every lane and the records a filter hides.
         * @member {String} wipPolicy_='mark'
         * @reactive
         */
        wipPolicy_: 'mark'
    }

    /**
     * @summary Arms or disarms every card for the drag, ends an open rename and updates an open card editor.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetEditable(value, oldValue) {
        let me         = this,
            {sortZone} = me;

        if (oldValue === undefined) {
            return
        }

        me.cardMap.forEach(card => {
            !value && card.cancelTitleEdit();
            sortZone?.armCard(card, sortZone.isResortable())
        });

        me.toggleCls('neo-board-readonly', !value);
        me.cardEditor?.syncEditable();
        me.syncCardControls?.()
    }

    /**
     * @summary Accepts the values of {@link #wipPolicies} only
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetWipPolicy(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'wipPolicy', CardRefusals.wipPolicies)
    }

    /**
     * @summary Asks whether a move may happen, without writing, announcing or firing. The writer and the drag preview
     * both ask here. A drop of several cards is judged as a whole: the first refused card refuses all of them.
     * @param {Object} move The {@link Neo.board.Container#moveCard} arguments of the one card that names the place
     * @param {Object[]} [records] Every record of the drop in board order; defaults to the moved one
     * @returns {{action: String, from: Object, message: String, record: Object, to: Object}|null}
     * @protected
     */
    getMoveRefusal(move, records) {
        let me   = this,
            plan = me.planMove(move),
            from, members, refusal, start, to;

        if (!plan) {
            return null
        }

        records = records?.length > 1 ? records : [plan.record];
        members = new Set(records);
        start   = plan.before.filter(record => !members.has(record)).length;

        for (const [index, record] of records.entries()) {
            from = me.getCardPosition(record);
            to   = {index: start + index, lane: plan.lane, status: plan.status};

            // A card of the block that already sits at its place does not move
            if (records.length > 1 && from.index === to.index && from.lane === to.lane && from.status === to.status) {
                continue
            }

            refusal = me.refuseCardEdit({action: 'move', from, record, records, to});

            if (refusal) {
                return {action: 'move', from, message: refusal.message, record, to}
            }
        }

        return null
    }

    /**
     * @summary True when `result` of {@link Neo.board.Container#moveCard} is a refusal. A record can have the status `'refused'` itself,
     * so the moved record is never one.
     * @param {Object|null} result
     * @param {Object} record The record the move was for
     * @returns {Boolean}
     */
    isRefusal(result, record) {
        return result !== record && result?.status === 'refused'
    }

    /**
     * @summary Decides whether the board refuses a card edit. The one place for the rules: a column's `acceptsFrom`,
     * its `wipLimit` under `wipPolicy: 'block'`, then {@link #cardValidator}. Override it to add a rule of your own.
     * @description It only answers, and the drag preview asks it as well. A limit counts all records of the status,
     * and only an edit that raises that total can break it, so a reorder, a lane change and a move out always pass
     * it. The writers ask with their own action: a move has both ends, an add has `from: null`, and a removal has
     * `to: null`.
     * @param {Object}      edit
     * @param {String}      edit.action `'add'`, `'move'` or `'remove'`
     * @param {Object|null} edit.from `{index, lane, status}` of the source, null for an add
     * @param {Object}      edit.record
     * @param {Object[]}    [edit.records=[edit.record]] Every record of the same edit
     * @param {Object|null} edit.to `{index, lane, status}` of the target, null for a removal
     * @returns {{message: String, status: String}|null} A refusal, or null
     * @protected
     */
    refuseCardEdit(edit) {
        let me                         = this,
            {action, from, record, to} = edit,
            {records=[record]}       = edit,
            {statusField, wipPolicy} = me,
            column                   = to ? me.getColumn(to.status, to.lane) : null,
            title                    = column?.title ?? to?.status,
            answer, incoming;

        if (column && from?.status !== to.status) {
            if (from && column.acceptsFrom && !column.acceptsFrom.includes(from.status)) {
                let source = me.getColumn(from.status, from.lane)?.title ?? from.status;
                return {message: `${title} does not take cards from ${source}`, status: 'refused'}
            }

            if (wipPolicy === 'block' && column.wipLimit != null) {
                // An add (from is null) counts every record of the question as incoming: its row already carries
                // the target status, so the old-state filter would miss it and a full column would take one more
                incoming = from ? records.filter(item => item[statusField] !== to.status).length : records.length;

                if (me.getStatusTotal(to.status) + incoming > column.wipLimit) {
                    return {message: `${title} is limited to ${column.wipLimit} ${column.wipLimit === 1 ? 'card' : 'cards'}`, status: 'refused'}
                }
            }
        }

        if (me.cardValidator) {
            me.bindCallback(me.cardValidator, 'cardValidator');
            answer = me.cardValidator({...edit, records});

            if (answer === false || Neo.isString(answer)) {
                let name = record[CardItems.getTitleField(me.cardItems)] ?? me.getKey(record),
                    verb = {add: 'be added', move: 'move there', remove: 'be removed'}[action] ?? 'move there';

                return {message: answer || `${name} cannot ${verb}`, status: 'refused'}
            }
        }

        return null
    }

    /**
     * @summary Announces a refusal and fires `cardRefused`
     * @param {Object} refusal The result of {@link #getMoveRefusal}
     * @returns {{message: String, status: String}}
     * @protected
     */
    reportRefusal(refusal) {
        let {action, from, message, record, to} = refusal;

        this.announce(message);
        this.fire('cardRefused', {action, from, message, record, to});

        return {message, status: 'refused'}
    }
}

export default Neo.setupClass(CardRefusals);
