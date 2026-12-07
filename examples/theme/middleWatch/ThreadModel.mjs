import TreeModel from '../../../src/data/TreeModel.mjs';

/**
 * @summary The schema of one row of the watch's record: an area, or a thread inside it.
 *
 * A thread is something the watch keeps an eye on. Its `state` is `open`, `carried` over from an earlier watch, or
 * `tied`. `trackModifiedFields` keeps each record's saved values beside its current ones: an edited value stays
 * marked as open until the thread is tied or the watch is handed over. `breached` compares a thread's reading with
 * its limit on the side `limitKind` names. An area row carries `lane` and `quiet` instead, the short name of its
 * lane on the timeline and the sentence it shows while nothing below it is open (`openCount`, kept by the store).
 * `label` is what the tree column shows: a thread's title, or an area's title followed by that sentence. `title` is
 * a String field, which strips markup, so the markup in `label` is only ever this model's own.
 *
 * @class Neo.examples.theme.middleWatch.ThreadModel
 * @extends Neo.data.TreeModel
 */
class ThreadModel extends TreeModel {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.middleWatch.ThreadModel'
         * @protected
         */
        className: 'Neo.examples.theme.middleWatch.ThreadModel',
        /**
         * @member {Object[]} fields
         */
        fields: [{
            name     : 'breached',
            type     : 'Boolean',
            calculate: data => ThreadModel.isBreached(data.reading, data)
        }, {
            name        : 'heldBy',
            type        : 'String',
            defaultValue: ''
        }, {
            name: 'id',
            type: 'String'
        }, {
            name        : 'keptAs',
            type        : 'String',
            defaultValue: ''
        }, {
            name     : 'label',
            type     : 'Html',
            calculate: data => data.isLeaf !== false || data.openCount > 0 || !data.quiet
                ? data.title
                : `${data.title}<span class="mw-quiet">${data.quiet}</span>`
        }, {
            name        : 'lane',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'limit',
            type        : 'Float',
            defaultValue: null,
            nullable    : true
        }, {
            name        : 'limitKind',
            type        : 'String',
            defaultValue: 'min'
        }, {
            name        : 'log',
            defaultValue: []
        }, {
            name        : 'nextCheck',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'note',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'openCount',
            type        : 'Integer',
            defaultValue: 0
        }, {
            name        : 'opened',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'planned',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'quiet',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'reading',
            type        : 'Float',
            defaultValue: null,
            nullable    : true
        }, {
            name        : 'since',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'state',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'tiedAt',
            type        : 'String',
            defaultValue: ''
        }, {
            name: 'title',
            type: 'String'
        }, {
            name        : 'unit',
            type        : 'String',
            defaultValue: ''
        }],
        /**
         * @member {Boolean} trackModifiedFields=true
         */
        trackModifiedFields: true
    }

    /**
     * @summary Whether a reading is on the wrong side of a thread's limit: under a `min` limit or over a `max` one.
     * @param {Number|null} reading
     * @param {Object}      thread            A thread's record or data
     * @param {Number|null} thread.limit
     * @param {String}      thread.limitKind  `min` or `max`
     * @returns {Boolean}
     */
    static isBreached(reading, {limit, limitKind}) {
        return reading != null && limit != null && (limitKind === 'max' ? reading > limit : reading < limit)
    }
}

export default Neo.setupClass(ThreadModel);
