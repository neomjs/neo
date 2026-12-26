import CheckBoxField from '../../../form/field/CheckBox.mjs';
import Container     from '../../../container/Base.mjs';
import NumberField   from '../../../form/field/Number.mjs';
import RadioField    from '../../../form/field/Radio.mjs';

/**
 * @summary The Week settings tab: time interval, row height, event end times, time axis side and time format.
 *
 * {@link Neo.calendar.view.SettingsContainer} creates it. Its fields change {@link Neo.calendar.view.week.Component},
 * its time axis and the shared `timeFormat`.
 * @class Neo.calendar.view.settings.WeekContainer
 * @extends Neo.container.Base
 */
class WeekContainer extends Container {
    static config = {
        /**
         * @member {String} className='Neo.calendar.view.settings.WeekContainer'
         * @protected
         */
        className: 'Neo.calendar.view.settings.WeekContainer',
        /**
         * @member {Object} itemDefaults
         */
        itemDefaults: {
            flex      : 'none',
            labelWidth: 130,
            style     : {marginTop: '5px'}
        },
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'}
    }

    /**
     *
     */
    createContent() {
        let me            = this,
            weekComponent = me.getWeekComponent(),
            timeAxis      = weekComponent.timeAxis || {},
            is12h         = me.getStateProvider()
                ? Boolean(me.getState('timeFormatter')?.resolvedOptions().hour12)
                : timeAxis.timeFormat === '12h';

        me.add([{
            module              : NumberField,
            clearable           : true,
            clearToOriginalValue: true,
            excludedValues      : [45],
            inputEditable       : false,
            labelText           : 'interval',
            listeners           : {change: me.onTimeAxisConfigChange, scope: me},
            maxValue            : 60,
            minValue            : 15,
            name                : 'interval',
            stepSize            : 15,
            value               : timeAxis.interval
        }, {
            module              : NumberField,
            clearable           : true,
            clearToOriginalValue: true,
            labelText           : 'rowHeight',
            listeners           : {change: me.onTimeAxisConfigChange, scope: me},
            maxValue            : 100,
            minValue            : 8,
            name                : 'rowHeight',
            stepSize            : 2,
            value               : timeAxis.rowHeight
        }, {
            module        : CheckBoxField,
            checked       : weekComponent.showEventEndTime,
            hideLabel     : true,
            hideValueLabel: false,
            listeners     : {change: me.onConfigChange, scope: me},
            name          : 'showEventEndTime',
            style         : {marginTop: '10px'},
            valueLabel    : 'showEventEndTime'
        }, {
            module        : RadioField,
            checked       : weekComponent.timeAxisPosition === 'start',
            fieldValue    : 'start',
            hideValueLabel: false,
            labelText     : 'timeAxisPosition',
            listeners     : {change: me.onTimeAxisPositionChange, scope: me},
            name          : 'timeAxisPosition',
            style         : {marginTop: '10px'},
            valueLabel    : 'start'
        }, {
            module        : RadioField,
            checked       : weekComponent.timeAxisPosition === 'end',
            fieldValue    : 'end',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onTimeAxisPositionChange, scope: me},
            name          : 'timeAxisPosition',
            valueLabel    : 'end'
        }, {
            module: RadioField,
            bind  : {
                checked: data => data.timeFormatter
                    ? Boolean(data.timeFormatter.resolvedOptions().hour12)
                    : timeAxis.timeFormat === '12h'
            },
            checked       : is12h,
            fieldValue    : '12h',
            hideValueLabel: false,
            labelText     : 'timeFormat',
            listeners     : {change: me.onTimeFormatChange, scope: me},
            name          : 'timeFormat',
            style         : {marginTop: '10px'},
            valueLabel    : 'am/pm'
        }, {
            module: RadioField,
            bind  : {
                checked: data => data.timeFormatter
                    ? !data.timeFormatter.resolvedOptions().hour12
                    : timeAxis.timeFormat === '24h'
            },
            checked       : !is12h,
            fieldValue    : '24h',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onTimeFormatChange, scope: me},
            name          : 'timeFormat',
            valueLabel    : '24h'
        }])
    }

    /**
     * @returns {Neo.calendar.view.TimeAxisComponent}
     */
    getTimeAxis() {
        return this.getWeekComponent().timeAxis
    }

    /**
     * @returns {Neo.calendar.view.Component}
     */
    getWeekComponent() {
        return this.up('calendar-maincontainer').weekComponent
    }

    /**
     * @param {Object} data
     */
    onConfigChange(data) {
        this.getWeekComponent()[data.component.name] = data.value
    }

    /**
     * @param {Object} data
     */
    onTimeAxisConfigChange(data) {
        this.getTimeAxis()[data.component.name] = data.value
    }

    /**
     * @param {Object} data
     */
    onTimeAxisPositionChange(data) {
        if (data.value) {
            this.getWeekComponent().timeAxisPosition = data.component.fieldValue
        }
    }

    /**
     * @summary Updates the shared stateProvider timeFormat hour12 setting (and standalone timeAxis when unbound).
     * @param {Object} data
     */
    onTimeFormatChange(data) {
        if (data.value) {
            let me         = this,
                fieldValue = data.component.fieldValue,
                hour12     = fieldValue === '12h',
                provider   = me.getStateProvider?.(),
                timeAxis   = me.getTimeAxis?.();

            if (provider) {
                if (provider.getData('timeFormatter')?.resolvedOptions().hour12 !== hour12) {
                    me.setState('timeFormat', {
                        ...(me.getState('timeFormat') || {hour: '2-digit', minute: '2-digit'}),
                        hour12
                    })
                }
            } else {
                me.setState?.('timeFormat', {
                    hour  : '2-digit',
                    hour12,
                    minute: '2-digit'
                })
            }

            if (timeAxis && timeAxis.timeFormat !== fieldValue) {
                timeAxis.timeFormat = fieldValue
            }
        }
    }
}

export default Neo.setupClass(WeekContainer);
