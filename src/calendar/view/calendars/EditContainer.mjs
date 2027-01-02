import Button        from '../../../button/Base.mjs';
import ColorsList    from './ColorsList.mjs';
import FormContainer from '../../../form/Container.mjs';
import TextField     from '../../../form/field/Text.mjs';

/**
 * @summary A floating form to rename, recolor or delete one calendar.
 *
 * Changes go to the {@link #record} at once, without a save button, and the form closes when it loses focus.
 * {@link Neo.calendar.view.calendars.List} opens it from a calendar's edit icon.
 * @class Neo.calendar.view.calendars.EditContainer
 * @extends Neo.form.Container
 */
class EditContainer extends FormContainer {
    static config = {
        /**
         * @member {String} className='Neo.calendar.view.calendars.EditContainer'
         * @protected
         */
        className: 'Neo.calendar.view.calendars.EditContainer',
        /**
         * @member {String[]} baseCls=['neo-calendar-edit-container']
         */
        baseCls: ['neo-calendar-edit-container'],
        /**
         * @member {Neo.calendar.view.calendars.ColorsList|null} colorsList=null
         */
        colorsList: null,
        /**
         * @member {Object|null} colorsListConfig=null
         */
        colorsListConfig: null,
        /**
         * @member {Object|null} nameFieldConfig=null
         */
        nameFieldConfig: null,
        /**
         * @member {Neo.calendar.view.MainContainer|null} owner=null
         */
        owner: null,
        /**
         * @member {Neo.calendar.model.Calendar|null} record_=null
         * @reactive
         */
        record_: null,
        /**
         * @member {Number|null} unMountTimeoutId=null
         * @protected
         */
        unMountTimeoutId: null
    }

    /**
     * Suppresses record writes from child `change` listeners while populating a record.
     * @member {Boolean} #isSyncingRecord=false
     * @private
     */
    #isSyncingRecord = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        // focus trap, see: https://github.com/neomjs/neo/issues/2306
        this.vdom.tabIndex = -1;
    }

    /**
     * @summary Clears any pending unmount timeout and focuses the calendar name field when mounted.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        let me = this;

        super.afterSetMounted(value, oldValue);

        if (value) {
            if (me.unMountTimeoutId) {
                clearTimeout(me.unMountTimeoutId);
                me.unMountTimeoutId = null
            }

            me.down({name: 'name'})?.focus()
        }
    }

    /**
     * @summary Creates form items for the first record or synchronously updates existing fields on record switch.
     * @param {Neo.calendar.model.Calendar|null} value
     * @param {Neo.calendar.model.Calendar|null} oldValue
     * @protected
     */
    afterSetRecord(value, oldValue) {
        let me = this;

        if (value && oldValue !== undefined) {
            if (me.items?.length > 0) {
                me.#isSyncingRecord = true;

                try {
                    me.down({name: 'name'})?.reset(value.name);
                    me.colorsList && (me.colorsList.value = value.color)
                } finally {
                    me.#isSyncingRecord = false
                }
            } else {
                me.createItems()
            }
        }
    }

    /**
     * Triggered before the record config gets changed
     * We need the before method to also get clicks on the same edit icon,
     * since it does trigger for not changed values.
     * @param {Neo.calendar.model.Calendar} value
     * @param {Neo.calendar.model.Calendar} oldValue
     * @protected
     */
    beforeSetRecord(value, oldValue) {
        let me = this;

        if (me.unMountTimeoutId) {
            clearTimeout(me.unMountTimeoutId);
            me.unMountTimeoutId = null;
        }

        return value;
    }

    /**
     * @summary Builds the calendar name field, color picker list, and delete button for the active record.
     */
    createItems() {
        let me       = this,
            {record} = me;

        if (record) {
            me.#isSyncingRecord = true;

            try {
                me.colorsList = Neo.create({
                    module      : ColorsList,
                    appName     : me.appName,
                    listeners   : {change: me.onColorChange, scope: me},
                    parentId    : me.id,
                    value       : record.color,
                    windowId    : me.windowId,
                    wrapperStyle: {marginTop: '0.2em'},
                    ...me.colorsListConfig
                });

                me._items = [{
                    module              : TextField,
                    clearToOriginalValue: true,
                    flex                : 'none',
                    labelPosition       : 'inline',
                    labelText           : 'Calendar Name',
                    listeners           : {change: me.onNameFieldChange, scope: me},
                    name                : 'name',
                    required            : true,
                    value               : record.name,
                    ...me.nameFieldConfig
                },
                me.colorsList, {
                    module : Button,
                    cls    : ['neo-red'],
                    handler: me.onDeleteButtonClick.bind(me),
                    iconCls: 'fas fa-trash-alt',
                    style  : {marginTop: '3em'},
                    text   : 'Delete'
                }];

                super.createItems()
            } finally {
                me.#isSyncingRecord = false
            }
        }
    }

    /**
     * @summary Cancels any pending focus-leave unmount timeout before destroying the container.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        if (me.unMountTimeoutId) {
            clearTimeout(me.unMountTimeoutId);
            me.unMountTimeoutId = null
        }

        super.destroy(...args)
    }

    /**
     * @summary Writes color swatch selections back to the bound calendar record when not syncing.
     * @param {Object}                   data
     * @param {Neo.calendar.model.Color} [data.record]
     */
    onColorChange(data) {
        let me = this;

        if (!me.#isSyncingRecord && me.record && data?.record) {
            me.record.color = data.record.name
        }
    }

    /**
     * @param {Object} data
     */
    onDeleteButtonClick(data) {
        let me = this;

        // todo: we could add a confirm dialog

        me.getStateProvider().getStore('calendars').remove(me.record);
        me.unmount();
    }

    /**
     * @summary Schedules a delayed unmount after focus leaves, replacing any prior pending timer.
     * @param {Object} [data]
     */
    onFocusLeave(data) {
        let me = this;

        if (me.unMountTimeoutId) {
            clearTimeout(me.unMountTimeoutId)
        }

        // we need a short delay to get record-changes (clicking on another edit icon)
        me.unMountTimeoutId = setTimeout(() => {
            me.unMountTimeoutId = null;
            !me.isDestroyed && me.mounted && me.unmount()
        }, 200)
    }

    /**
     * @summary Writes non-empty calendar name changes back to the bound record when not syncing.
     * @param {Object} data
     */
    onNameFieldChange(data) {
        let me = this;

        if (!me.#isSyncingRecord && me.record && !Neo.isEmpty(data.value)) {
            me.record.name = data.value
        }
    }
}

export default Neo.setupClass(EditContainer);
