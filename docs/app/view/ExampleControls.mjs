import Base        from '../../../src/core/Base.mjs';
import DateField   from '../../../src/form/field/Date.mjs';
import NumberField from '../../../src/form/field/Number.mjs';
import RangeField  from '../../../src/form/field/Range.mjs';
import Select      from '../../../src/form/field/Select.mjs';
import Switch      from '../../../src/form/field/Switch.mjs';
import TextField   from '../../../src/form/field/Text.mjs';
import TimeField   from '../../../src/form/field/Time.mjs';

/**
 * @summary Lets a visitor change the configs of a running example, with one field for each control of its workbench.
 *
 * The fields stand in the rows of the class page, away from the component. This class carries the values in both
 * directions, and knows which of them differ from the start.
 * @class Docs.view.ExampleControls
 * @extends Neo.core.Base
 */
class ExampleControls extends Base {
    /**
     * The field for each class of control which a workbench uses. A control with options gets a select.
     * @member {Object} fieldModules
     * @protected
     * @static
     */
    static fieldModules = {CheckBox: Switch, DateField, NumberField, RangeField, TextField, TimeField}
    /**
     * True automatically applies the core.Observable mixin
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Docs.view.ExampleControls'
         * @protected
         */
        className: 'Docs.view.ExampleControls',
        /**
         * What the example wrote to create its component.
         * @member {Object|null} authoredConfig=null
         */
        authoredConfig: null,
        /**
         * The component on the stage.
         * @member {Neo.component.Base|null} component=null
         */
        component: null,
        /**
         * The configs with a control, as the class record lists them.
         * @member {Object[]} configs=[]
         */
        configs: [],
        /**
         * The component whose markup shows the fields.
         * @member {Neo.component.Base|null} parent=null
         */
        parent: null,
        /**
         * The prototype of the example's view, which writes the code.
         * @member {Neo.examples.ConfigurationViewport|null} workbench=null
         */
        workbench: null
    }

    /**
     * Each field by the name of its config.
     * @member {Map<String, Neo.form.field.Base>} fields=new Map()
     */
    fields = new Map()
    /**
     * The value of each of the `configs`, as the example starts.
     * @member {Object} startValues={}
     */
    startValues = {}
    /**
     * What the example, and later a field, wrote to a config.
     * @member {Object} writtenValues={}
     * @protected
     */
    writtenValues = {}

    /**
     * @param {Boolean} [updateParentVdom=false] True removes the fields from the page they stand in.
     * @param {Boolean} [silent=false]           True leaves the update to the page.
     */
    destroy(updateParentVdom=false, silent=false) {
        this.fields.forEach(field => field.destroy(updateParentVdom, silent));
        super.destroy()
    }

    /**
     * @summary Writes the config which creates the component as it is now. The changed lines follow the `module`.
     * @returns {Object} `{code, markedLines}`
     */
    getCode() {
        let me                                     = this,
            {authoredConfig, component, workbench} = me,
            names                                  = [...me.fields.keys()].filter(name => me.isChanged(name)),
            changed                                = Object.fromEntries(names.map(name => [name, me.getValue(name)]));

        return {
            // The first `changed` puts these configs on top, the second one gives them their values
            code       : workbench.formatCode(component, {...changed, ...authoredConfig, ...changed}),
            markedLines: [2, 2 + names.length]
        }
    }

    /**
     * @summary Describes the field for a control.
     * @param {Object} control An entry of `configs`.
     * @returns {Object|null} Null for a class of control without a field.
     * @protected
     */
    getFieldConfig({control, max, min, name, options, step}) {
        let module = options ? Select : this.constructor.fieldModules[control],
            value  = this.getValue(name);

        return module ? {
            module,
            hideLabel: true,
            labelText: name,
            ...(module === Switch     ? {checked: value} : {value}),
            ...(max     !== undefined && {maxValue: max}),
            ...(min     !== undefined && {minValue: min}),
            ...(options !== undefined && {options}),
            ...(step    !== undefined && {stepSize: step}),
            ...(value   === null      && {placeholderText: 'null'}),
            // An emptied field would write null to a config which needs a number
            ...(Neo.isNumber(value)   && {clearable: false, required: true})
        } : null
    }

    /**
     * @summary Reads a config of the component. Where the component made an object of a value, the written one counts.
     * @param {String} name
     * @returns {*}
     */
    getValue(name) {
        let value = this.component[name];

        return value !== null && typeof value === 'object' ? this.writtenValues[name] : value
    }

    /**
     * @param {String} name
     * @returns {Boolean}
     */
    isChanged(name) {
        return this.getValue(name) !== this.startValues[name]
    }

    /**
     * @summary Creates the fields and follows the component.
     */
    onConstructed() {
        super.onConstructed();

        let me                  = this,
            {component, parent} = me;

        me.writtenValues = {...me.authoredConfig};

        me.configs.forEach(({name, options, ...control}) => {
            let config = me.getFieldConfig({
                ...control,
                name,
                // A class lists the valid values of its config `tone` in its static `tones`
                options: options ?? component.getStaticConfig(name + 's')
            });

            me.startValues[name] = me.getValue(name);

            if (config) {
                me.fields.set(name, Neo.create({
                    ...config,
                    appName  : parent.appName,
                    listeners: {change: me.onFieldChange.bind(me, name)},
                    parentId : parent.id,
                    windowId : parent.windowId
                }));

                component.isConfig(name) && me.observeConfig(component, name, () => me.syncField(name))
            }
        })
    }

    /**
     * @summary Writes a valid value to the component. On the way to `44` a field holds `4`, which may be too small.
     * @param {String}              name
     * @param {Object}              data
     * @param {Neo.form.field.Base} data.component The field.
     * @param {*}                   data.value
     * @protected
     */
    onFieldChange(name, {component: field, value}) {
        let me = this;

        if (field.isValid()) {
            me.writtenValues[name] = value;
            me.component[name]     = value;
            me.syncField(name)
        }
    }

    /**
     * @summary Shows the value of the component in its field, since a component can adjust or refuse what a field
     * wrote, and change a config on its own.
     * @param {String} name
     * @protected
     */
    syncField(name) {
        let me    = this,
            field = me.fields.get(name);

        field[field instanceof Switch ? 'checked' : 'value'] = me.getValue(name);

        me.fire('change')
    }
}

/**
 * Fires after a field or the component itself set one of the configs.
 * @event change
 */

export default Neo.setupClass(ExampleControls);
