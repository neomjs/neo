import Field from './Base.mjs';

/**
 * @summary An invisible field for a value which the form submits with the others.
 *
 * Give it a `name` and a `value`.
 * @class Neo.form.field.Hidden
 * @extends Neo.form.field.Base
 */
class Hidden extends Field {
    static config = {
        /**
         * @member {String} className='Neo.form.field.Hidden'
         * @protected
         */
        className: 'Neo.form.field.Hidden',
        /**
         * @member {String} ntype='hiddenfield'
         * @protected
         */
        ntype: 'hiddenfield',
        /**
         * @member {Boolean} hidden=true
         * @reactive
         */
        hidden: true
    }
}

export default Neo.setupClass(Hidden);
