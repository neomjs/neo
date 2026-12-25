import CheckBoxField from '../../../form/field/CheckBox.mjs';
import Container     from '../../../container/Base.mjs';
import NumberField   from '../../../form/field/Number.mjs';
import RadioField    from '../../../form/field/Radio.mjs';

/**
 * @summary The Year settings tab: event shading levels, month names, cell borders, week numbers and weeks per month.
 *
 * {@link Neo.calendar.view.SettingsContainer} creates it. Its fields set configs of
 * {@link Neo.calendar.view.YearComponent}.
 * @class Neo.calendar.view.settings.YearContainer
 * @extends Neo.container.Base
 */
class YearContainer extends Container {
    static config = {
        /**
         * @member {String} className='Neo.calendar.view.settings.YearContainer'
         * @protected
         */
        className: 'Neo.calendar.view.settings.YearContainer',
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
            labelWidth    = 180,
            yearComponent = me.getYearComponent();

        me.add([{
            module              : NumberField,
            clearable           : true,
            clearToOriginalValue: true,
            flex                : 'none',
            labelText           : 'eventIndicatorHigh',
            labelWidth,
            listeners           : {change: me.onConfigChange, scope: me},
            maxValue            : 10,
            minValue            : 1,
            name                : 'eventIndicatorHigh',
            value               : yearComponent.eventIndicatorHigh
        }, {
            module              : NumberField,
            clearable           : true,
            clearToOriginalValue: true,
            flex                : 'none',
            labelText           : 'eventIndicatorMedium',
            labelWidth,
            listeners           : {change: me.onConfigChange, scope: me},
            maxValue            : 10,
            minValue            : 1,
            name                : 'eventIndicatorMedium',
            style               : {marginTop: '5px'},
            value               : yearComponent.eventIndicatorMedium
        }, {
            module              : NumberField,
            clearable           : true,
            clearToOriginalValue: true,
            flex                : 'none',
            labelText           : 'eventIndicatorLow',
            labelWidth,
            listeners           : {change: me.onConfigChange, scope: me},
            maxValue            : 10,
            minValue            : 1,
            name                : 'eventIndicatorLow',
            style               : {marginTop: '5px'},
            value               : yearComponent.eventIndicatorLow
        }, {
            module        : RadioField,
            checked       : yearComponent.monthNameFormat === 'short',
            fieldValue    : 'short',
            flex          : 'none',
            hideValueLabel: false,
            labelText     : 'monthNameFormat',
            labelWidth,
            listeners     : {change: me.onRadioChange, scope: me},
            name          : 'monthNameFormat',
            style         : {marginTop: '5px'},
            valueLabel    : 'short'
        }, {
            module        : RadioField,
            checked       : yearComponent.monthNameFormat === 'long',
            fieldValue    : 'long',
            flex          : 'none',
            hideValueLabel: false,
            labelText     : '',
            labelWidth,
            listeners     : {change: me.onRadioChange, scope: me},
            name          : 'monthNameFormat',
            style         : {marginTop: '5px'},
            valueLabel    : 'long'
        }, {
            module    : CheckBoxField,
            checked   : yearComponent.showCellBorders,
            flex      : 'none',
            labelText : 'showCellBorders',
            labelWidth,
            listeners : {change: me.onConfigChange, scope: me},
            name      : 'showCellBorders',
            style     : {marginTop: '10px'}
        }, {
            module    : CheckBoxField,
            checked   : yearComponent.showWeekNumbers,
            flex      : 'none',
            labelText : 'showWeekNumbers',
            labelWidth,
            listeners : {change: me.onConfigChange, scope: me},
            name      : 'showWeekNumbers',
            style     : {marginTop: '10px'}
        }, {
            module    : CheckBoxField,
            checked   : yearComponent.sixWeeksPerMonth,
            flex      : 'none',
            labelText : 'sixWeeksPerMonth',
            labelWidth,
            listeners : {change: me.onConfigChange, scope: me},
            name      : 'sixWeeksPerMonth',
            style     : {marginTop: '10px'}
        }])
    }

    /**
     * @returns {Neo.calendar.view.YearComponent}
     */
    getYearComponent() {
        return this.up('calendar-maincontainer').yearComponent
    }

    /**
     * @param {Object} data
     */
    onRadioChange(data) {
        if (data.value) {
            this.getYearComponent()[data.component.name] = data.component.fieldValue
        }
    }

    /**
     * @param {Object} data
     */
    onConfigChange(data) {
        this.getYearComponent()[data.component.name] = data.value
    }
}

export default Neo.setupClass(YearContainer);
