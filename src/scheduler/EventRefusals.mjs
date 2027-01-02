import Base      from '../core/Base.mjs';
import Catalog   from '../localization/Catalog.mjs';
import Component from '../component/Base.mjs';

/**
 * @summary The app's own rule for a booking's change, mixed into {@link Neo.scheduler.Container} and so into the Gantt.
 *
 * Both writers describe an edit ({@link #describeEdit}) and ask {@link #refuseEventEdit} before they write it. A refusal
 * changes nothing and goes back to the caller: a dragged bar returns to its place, and an editor keeps its draft and
 * shows the message. {@link #reportRefusal} announces it and fires `eventRefused`.
 * @class Neo.scheduler.EventRefusals
 * @extends Neo.core.Base
 */
class EventRefusals extends Base {
    /**
     * English labels and translator context.
     * @member {Object} i18n
     * @static
     */
    static i18n = {
        'neo.scheduler.eventRefusals.refused': {
            context: 'Why a booking or task stays as it was, when the app refuses a change without a reason; {title} is its name',
            default: '{title} cannot be changed',
            params : ['title']
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.scheduler.EventRefusals'
         * @protected
         */
        className: 'Neo.scheduler.EventRefusals',
        /**
         * Decides whether a booking's change may happen: a function, or the name of a method on the scheduler's
         * controller or the scheduler. It gets what `eventChange` delivers after the write ({@link #describeEdit}), and
         * it only answers: `true` or `undefined` allows, `false` refuses with a default message, and a String refuses
         * and is the message. It must not write. A change that would do nothing is not asked about, and neither are a
         * Gantt task's new people or the successors its chart moves along.
         * @member {Function|String|null} eventValidator=null
         */
        eventValidator: null,
        /**
         * Says refusals to a screen reader. The first one creates it.
         * @member {Neo.component.Base|null} liveRegion=null
         * @protected
         */
        liveRegion: null
    }

    /**
     * @summary Writes `message` to the scheduler's polite live region, creating it when needed.
     * @param {String} message
     */
    announce(message) {
        let me = this;

        me.liveRegion ??= me.add({
            module: Component,
            cls   : ['neo-scheduler-live-region'],
            role  : 'status',
            vdom  : {'aria-atomic': 'true', 'aria-live': 'polite'}
        }, !me.vnodeInitialized);

        // A region is only read when its text changes, and the same key pressed twice is refused twice
        me.liveRegion.text = message === me.liveRegion.text ? `${message}\u00a0` : message
    }

    /**
     * @summary Describes one edit, the same before the write for {@link #eventValidator} and after it for the change event.
     * @param {Object}         edit
     * @param {Object}         edit.meta       Source, action and resize edge of the gesture
     * @param {Object}         [edit.previous] The old values of the changed fields; read from the record by default
     * @param {Neo.data.Model} edit.record
     * @param {Array}          edit.span       The resulting `[start, end]`, as times or dates
     * @param {Object}         edit.updates    The changed fields
     * @returns {Object}
     * @protected
     */
    describeEdit({meta, previous, record, span, updates}) {
        return {
            action      : meta.action || (meta.resizeEdge ? 'resize' : 'move'),
            changeSource: meta.source || 'api',
            changes     : updates,
            endDate     : new Date(span[1]),
            previous    : previous || Object.fromEntries(Object.keys(updates).map(key => {
                let value = record[key];
                return [key, value instanceof Date ? new Date(value) : value]
            })),
            record,
            resizeEdge: meta.resizeEdge || null,
            resourceId: updates.resourceId !== undefined ? updates.resourceId : record.resourceId,
            startDate : new Date(span[0]),
            updates
        }
    }

    /**
     * @summary Decides whether the app refuses an edit. Override it to add a rule of your own.
     * @param {Object} edit See {@link #describeEdit}
     * @returns {{message: String, status: String}|null} A refusal, or null
     * @protected
     */
    refuseEventEdit(edit) {
        let me = this,
            answer;

        if (me.eventValidator) {
            me.bindCallback(me.eventValidator, 'eventValidator');
            answer = me.eventValidator(edit);

            if (answer === false || Neo.isString(answer)) {
                return {
                    message: answer || me.t('neo.scheduler.eventRefusals.refused', {title: edit.record[me.titleField] ?? edit.record.id}),
                    status : 'refused'
                }
            }
        }

        return null
    }

    /**
     * @summary Announces a refusal and fires `eventRefused`
     * @param {Object} edit    See {@link #describeEdit}
     * @param {Object} refusal `{message, status}`
     * @returns {Object} The refusal
     * @protected
     */
    reportRefusal(edit, refusal) {
        let me = this;

        refusal.message && me.announce(refusal.message);
        me.fire('eventRefused', {...edit, message: refusal.message});

        return refusal
    }
}

Catalog.registerDefaults(EventRefusals.i18n, 'Neo.scheduler.EventRefusals');

export default Neo.setupClass(EventRefusals);
