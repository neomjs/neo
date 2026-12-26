import BaseContainer    from '../container/Base.mjs';
import BaseField        from '../form/field/Base.mjs';
import ComponentManager from '../manager/Component.mjs';
import NeoArray         from '../util/Array.mjs';
import {isDescriptor}   from '../core/ConfigSymbols.mjs';

/**
 * @summary A container that reads, fills, validates and resets all fields inside it, at any depth.
 *
 * {@link #getSubmitValues} returns one object with the values by field `name`; a name such as `address.city` creates a
 * nested object. {@link #setValues} takes the same shape, {@link #validate} shows what is wrong, {@link #setErrors}
 * adds the errors of a server. Fields inside lazy cards get loaded first, so these methods return promises.
 *
 * @class Neo.form.Container
 * @extends Neo.container.Base
 */
class Container extends BaseContainer {
    static config = {
        /**
         * @member {String} className='Neo.form.Container'
         * @protected
         */
        className: 'Neo.form.Container',
        /**
         * @member {String} ntype='form-container'
         * @protected
         */
        ntype: 'form-container',
        /**
         * @member {String[]} baseCls=['neo-form-container'],
         * @protected
         */
        baseCls: ['neo-form-container'],
        /**
         * Default configuration for descendant form fields (`Neo.form.field.Base`) at any nesting level,
         * including dynamically added fields. This config uses a descriptor to enable deep merging with
         * subclass or instance-based `fieldDefaults`.
         * @member {Object|null} fieldDefaults_={[isDescriptor]: true, merge: 'deep', value: null}
         * @reactive
         */
        fieldDefaults_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {Object} vdom={tag: 'form',cn:[],onsubmit:'return false;'}
         */
        vdom:
        {tag: 'form', cn: [], onsubmit: 'return false;'}
    }

    /**
     * @summary Propagates runtime updates to `fieldDefaults` across all currently instantiated descendant form fields.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetFieldDefaults(value, oldValue) {
        if (oldValue !== undefined && value) {
            ComponentManager.getChildComponents(this).forEach(child => {
                if (child instanceof BaseField) {
                    child.applyParentFieldDefaults()
                }
            })
        }
    }

    /**
     * @summary Extends `container.Base#createItem` to propagate `fieldDefaults` to descendant fields when a
     * pre-instantiated container subtree is inserted into the form.
     * @param {*} item
     * @param {Number} index
     * @param {Boolean} [removeFromPreviousParent=true]
     * @returns {Neo.component.Base|Object}
     */
    createItem(item, index, removeFromPreviousParent=true) {
        item = super.createItem(item, index, removeFromPreviousParent);

        if (this.fieldDefaults && item instanceof BaseContainer) {
            ComponentManager.getChildComponents(item).forEach(child => {
                if (child instanceof BaseField) {
                    child.applyParentFieldDefaults()
                }
            })
        }

        return item
    }

    /**
     * @summary Wraps the leaf values of a nested object tree into `{[configName]: value}` descriptors for `setConfigs()`.
     * Helper function used by `setErrors()` and `setValues()` which wraps the leaves of a tree structure into a new property.
     * @param {Object} values
     * @param {String} configName
     * @param {String[]} fieldPaths
     * @param {String} currentPath=''
     */
    static adjustTreeLeaves(values={}, configName, fieldPaths, currentPath='') {
        let assign, newPath, type;

        Object.entries(values).forEach(([key, value]) => {
            assign  = true;
            newPath = currentPath === '' ? key : `${currentPath}.${key}`;
            type    = Neo.typeOf(value);

            if (type === 'Array' || type === 'Object') {
                assign = fieldPaths.includes(newPath);

                if (type === 'Array') {
                    value.forEach((item, index) => {
                        if (Neo.typeOf(item) === 'Object') {
                            this.adjustTreeLeaves(item, configName, fieldPaths, `${newPath}[${index}]`)
                        }
                    })
                } else if (type === 'Object') {
                    this.adjustTreeLeaves(value, configName, fieldPaths, newPath)
                }
            }

            if (assign) {
                if (key === configName) {
                    values[key] = value
                } else {
                    values[key] = {[configName]: value}
                }
            }
        })
    }

    /**
     * @param {Neo.container.Base} parent
     * @param {Object[]} modules
     * @returns {Object[]}
     */
    findNotLoadedModules(parent=this, modules=[]) {
        parent.items.forEach(item => {
            if (Neo.typeOf(item.module) === 'Function' && !item.isLoading) {
                modules.push({item, parent})
            } else {
                item.items && this.findNotLoadedModules(item, modules)
            }
        });

        return modules
    }

    /**
     * Either pass a field name or id
     * @param {String} name
     * @returns {Promise<Neo.form.field.Base|null>} fields
     */
    async getField(name) {
        await this.loadModules();

        let fields = ComponentManager.getChildComponents(this),
            field;

        for (field of fields) {
            if (field instanceof BaseField) {
                if (field.name === name || field.id === name) {
                    return field
                }
            }
        }

        return null
    }

    /**
     * @param {Neo.form.field.Base} field
     * @returns {String}
     */
    getFieldPath(field) {
        let path = field.formGroup ? field.formGroup.split('.') : [];

        path.push(field.name || field.id);

        return path.join('.')
    }

    /**
     * @returns {Promise<Neo.form.field.Base[]>} fields
     */
    async getFields() {
        let fields = [];

        await this.loadModules();

        ComponentManager.getChildComponents(this).forEach(field => {
            field instanceof BaseField && fields.push(field)
        });

        return fields
    }


    /**
     * This function will return one of the following states:
     * - clean      => all fields are clean (untouched)
     * - invalid    => at least one field is invalid
     * - valid      => all required fields are valid
     * - inProgress => at least one field is valid, at least one field is clean
     * @returns {Promise<String>}
     */
    async getFormState() {
        let fields           = await this.getFields(),
            i                = 0,
            hasCleanFields   = false,
            hasAlertFields   = false,
            hasInvalidFields = false,
            hasUncleanFields = false,
            hasValidFields   = false,
            len              = fields.length,
            field, isClean, isValid;

        for (; i < len; i++) {
            field   = fields[i];
            isClean = field.clean;
            isValid = field.isValid();

            if (!isClean && !isValid) {
                if (field.isEmptyAndRequired?.()) {
                    hasAlertFields = true
                } else {
                    return 'invalid'
                }
            } else if (isValid) {
                hasValidFields = true
            } else if (!isValid) {
                if (field.isEmptyAndRequired?.()) {
                    hasAlertFields = true
                } else {
                    hasInvalidFields = true
                }
            }

            if (isClean) {
                hasCleanFields = true
            } else {
                hasUncleanFields = true
            }
        }

        if (!hasAlertFields && !hasInvalidFields) {
            return 'valid'
        }

        if (!hasAlertFields && hasCleanFields && !hasUncleanFields) {
            return 'clean'
        }

        return 'inProgress'
    }

    /**
     * @returns {Promise<Object>}
     */
    async getSubmitValues() {
        let fields = await this.getFields(),
            Radio  = Neo.form.field.Radio,
            values = {},
            fieldName, key, ns, nsArray, value;

        fields.forEach(field => {
            value = field.getSubmitValue();

            if (field.name) {
                fieldName = field.name;

                if (field.formGroup) {
                    fieldName = field.formGroup + '.' + fieldName;
                }

                nsArray = fieldName.split('.');
                key     = nsArray.pop();
                ns      = Neo.nsWithArrays(nsArray, true, values);
            } else {
                key = field.id;
                ns  = values
            }

            // Ensuring that Radios will not return arrays
            if (Radio && field instanceof Radio) {
                // Only overwrite an existing value with a checked value
                if (Object.hasOwn(ns, key)) {
                    if (value !== field.uncheckedValue) {
                        ns[key] = value
                    }
                } else {
                    ns[key] = value
                }
            }
            /*
             * CheckBoxes need custom logic
             * => we only want to pass the uncheckedValue in case the field does not belong to a group
             * (multiple fields using the same name)
             */
            else if (Object.hasOwn(ns, key) && value !== undefined) {
                if (ns[key] === field.uncheckedValue) {
                    ns[key] = []
                } else if (!Array.isArray(ns[key])) {
                    ns[key] = [ns[key]]
                }

                value !== field.uncheckedValue && ns[key].unshift(value)
            } else if (value !== undefined) {
                ns[key] = value
            }
        });

        return values
    }

    /**
     * @deprecated in v7.x
     * @returns {Promise<Object>}
     */
    async getValues() {
        return this.getSubmitValues()
    }

    /**
     * Returns true in case no form field isValid() call returns false
     * @returns {Promise<Boolean>}
     */
    async isValid() {
        let fields = await this.getFields(),
            i      = 0,
            len    = fields.length;

        for (; i < len; i++) {
            if (!fields[i].isValid()) {
                return false
            }
        }

        return true
    }

    /**
     * Loads all not loaded items inside card layouts
     * @returns {Promise<Neo.component.Base[]>}
     */
    async loadModules() {
        let me       = this,
            modules  = me.findNotLoadedModules(),
            promises = [];

        modules.forEach(module => {
            promises.push(module.parent.layout.loadModule(module.item));
        });

        modules = await Promise.all(promises);

        return modules
    }

    /**
     * Resets field values by field name or field id.
     * Fields not included with a value will get reset to null.
     * @param {Object} [values]
     */
    async reset(values={}) {
        let me     = this,
            fields = await me.getFields(),
            path, value;

        fields.forEach(field => {
            path  = me.getFieldPath(field);
            value = Neo.nsWithArrays(path, false, values);

            field.reset(path ? value : null)
        })
    }

    /**
     * @summary Sets field configs by field path, name, or id.
     *
     * A `value` for a checkbox or radio only changes its `checked` state. For a checkbox group, a list
     * value checks exactly the listed boxes, mirroring what {@link #getSubmitValues} returns. Fields
     * that `configs` does not name keep their state.
     * @param {Object} configs={}
     * @param {Boolean} suspendEvents=false
     */
    async setConfigs(configs={}, suspendEvents=false) {
        let me     = this,
            fields = await me.getFields(),
            fieldConfigs, isCheckBox, isRadio, path, value;

        fields.forEach(field => {
            path         = me.getFieldPath(field);
            fieldConfigs = Neo.nsWithArrays(path, false, configs);

            if (fieldConfigs) {
                if (suspendEvents) {
                    field.suspendEvents = true
                }

                isCheckBox = Neo.form.field?.CheckBox && field instanceof Neo.form.field.CheckBox;
                isRadio    = Neo.form.field?.Radio    && field instanceof Neo.form.field.Radio;
                value      = fieldConfigs.value;

                if (isCheckBox || isRadio) {
                    /*
                     * we want to only change the checked state, in case a value is set.
                     * since fields of the same group might need it too, we are cloning the fieldConfigs
                     */
                    if (Object.hasOwn(fieldConfigs, 'value')) {
                        fieldConfigs = Neo.clone(fieldConfigs, true);

                        if (isRadio) {
                            fieldConfigs.checked = field.value === value
                        } else if (isCheckBox) {
                            if (Neo.typeOf(value) === 'Array') {
                                fieldConfigs.checked = value.includes(field.value)
                            } else {
                                fieldConfigs.checked = field.value === value
                            }
                        }

                        delete fieldConfigs.value
                    }
                }

                field.set(fieldConfigs)

                if (suspendEvents) {
                    delete field.suspendEvents
                }
            }
        })
    }

    /**
     * @summary Sets or clears field errors from a flat or nested object tree keyed by field path, name, or id.
     *
     * Mirrors {@link #setValues} for API validation responses that return multiple field errors at once:
     * clones `errors`, wraps leaf values into `{error: value}` descriptors via {@link Neo.form.Container.adjustTreeLeaves},
     * and applies them through {@link #setConfigs}.
     * @param {Object} errors={}
     * @param {Boolean} suspendEvents=false
     */
    async setErrors(errors={}, suspendEvents=false) {
        let fields     = await this.getFields(),
            fieldPaths = [],
            path;

        fields.map(field => {
            path = field.getPath();
            path && NeoArray.add(fieldPaths, path)
        });

        errors = Neo.clone(errors, true);

        Container.adjustTreeLeaves(errors, 'error', fieldPaths);

        await this.setConfigs(errors, suspendEvents)
    }

    /**
     * Set field values by field name or field id
     * @param {Object} values={}
     * @param {Boolean} suspendEvents=false
     */
    async setValues(values={}, suspendEvents=false) {
        let fields     = await this.getFields(),
            fieldPaths = [],
            path;

        // Grouped CheckBoxes & Radios can have the same path
        // => using NeoArray to ensure they only get added once
        fields.map(field => {
            path = field.getPath();
            path && NeoArray.add(fieldPaths, path)
        });

        values = Neo.clone(values, true);

        Container.adjustTreeLeaves(values, 'value', fieldPaths);

        await this.setConfigs(values, suspendEvents)
    }

    /**
     * Serializes the form container into a JSON-compatible object.
     * Includes the current values of all child fields.
     * @returns {Object}
     */
    toJSON() {
        let me     = this,
            Radio  = Neo.form.field?.Radio,
            values = {},
            fieldName, fields, key, ns, nsArray, value;

        // Synchronously get all currently instantiated child components
        fields = ComponentManager.getChildComponents(me);

        fields.forEach(field => {
            if (field.isBasefield) { // Check for isBasefield flag (auto-generated by ntype: 'basefield')
                value = field.getSubmitValue();

                if (field.name) {
                    fieldName = field.name;

                    if (field.formGroup) {
                        fieldName = field.formGroup + '.' + fieldName;
                    }

                    nsArray = fieldName.split('.');
                    key     = nsArray.pop();
                    ns      = Neo.nsWithArrays(nsArray, true, values);
                } else {
                    key = field.id;
                    ns  = values
                }

                // Ensuring that Radios will not return arrays
                if (Radio && field instanceof Radio) {
                    // Only overwrite an existing value with a checked value
                    if (Object.hasOwn(ns, key)) {
                        if (value !== field.uncheckedValue) {
                            ns[key] = value
                        }
                    } else {
                        ns[key] = value
                    }
                }
                /*
                 * CheckBoxes need custom logic
                 * => we only want to pass the uncheckedValue in case the field does not belong to a group
                 * (multiple fields using the same name)
                 */
                else if (Object.hasOwn(ns, key) && value !== undefined) {
                    if (ns[key] === field.uncheckedValue) {
                        ns[key] = []
                    } else if (!Array.isArray(ns[key])) {
                        ns[key] = [ns[key]]
                    }

                    value !== field.uncheckedValue && ns[key].unshift(value)
                } else if (value !== undefined) {
                    ns[key] = value
                }
            }
        });

        return {
            ...super.toJSON(),
            fieldDefaults: me.fieldDefaults,
            values
        }
    }

    /**
     * Updates the invalid state for all fields which have validate() implemented.
     * This can be useful for create-entity forms which show up "clean" until pressing a submit button.
     * @returns {Promise<Boolean>}
     */
    async validate() {
        let isValid = true,
            fields  = await this.getFields(),
            validField;

        fields.forEach(field => {
            validField = field.validate?.(false);

            if (validField === false) {
                isValid = false
            }
        });

        return isValid
    }
}

/**
 * Fires when the value of any field inside the form changed, by the user or by code.
 * @event fieldChange
 * @param {Object}              data
 * @param {Neo.form.field.Base} data.component    The field
 * @param {Array}               [data.groupValue] All checked values of its group, for check boxes and radios
 * @param {*}                   data.oldValue
 * @param {*}                   data.value
 */

/**
 * Fires when the focus leaves any field inside the form. When it moves on to another component, `oldPath` holds the
 * nodes it is in now and `relatedTarget` the node which lost it.
 * @event fieldFocusLeave
 * @param {Object}              data
 * @param {Neo.form.field.Base} data.component       The field
 * @param {Array}               [data.groupValue]    All checked values of its group, for check boxes and radios
 * @param {Object[]}            data.oldPath         The DOM nodes the focus was in, from the inside out
 * @param {Object}              [data.relatedTarget] The node which got the focus, if any
 * @param {*}                   data.value           The value the field submits
 */

/**
 * Fires when the user changed any field inside the form. A change by code fires only `fieldChange`.
 * @event fieldUserChange
 * @param {Object}              data
 * @param {Neo.form.field.Base} data.component    The field
 * @param {Array}               [data.groupValue] All checked values of its group, for check boxes and radios
 * @param {*}                   data.oldValue
 * @param {*}                   data.value
 */

export default Neo.setupClass(Container);
