import { createSequence } from '../../util/Function.mjs';
import Component        from '../../component/Base.mjs';
import ComponentManager from '../../manager/Component.mjs';
import NeoArray         from '../../util/Array.mjs';

/**
 * Abstract base class for form fields
 * @class Neo.form.field.Base
 * @extends Neo.component.Base
 */
class Field extends Component {
    /**
     * Valid values for isTouchedEvent
     * @member {String[]} isTouchedEvents=['focusEnter','focusLeave']
     * @protected
     * @static
     */
    static isTouchedEvents = ['focusEnter', 'focusLeave']

    static config = {
        /**
         * @member {String} className='Neo.form.field.Base'
         * @protected
         */
        className: 'Neo.form.field.Base',
        /**
         * @member {String} ntype='basefield'
         * @protected
         */
        ntype: 'basefield',
        /**
         * Form groups can get set on any parent component level.
         * An alternative way for using dots in field names.
         * @member {String|null} formGroup_=null
         * @reactive
         */
        formGroup_: null,
        /**
         * @member {Object|null} keys={}
         * @reactive
         */
        keys: {},
        /**
         * True indicates that a user has interacted with the form field
         * @member {Boolean} isTouched_=false
         * @reactive
         */
        isTouched_: false,
        /**
         * Event name which sets isTouched to true. Valid options are 'focusEnter' & 'focusLeave'
         * @member {String} isTouchedEvent_='focusLeave'
         * @reactive
         */
        isTouchedEvent_: 'focusLeave',
        /**
         * @member {String|null} name_=null
         * @reactive
         */
        name_: null,
        /**
         * Neo itself does not need field names to get mapped to the DOM (input nodes),
         * except for CheckBoxes & Radios to work. It can be useful for testing tools
         * & accessibility though, so the default got set to true.
         * Feel free to change it to false to keep the DOM minimal.
         * @member {Boolean} renderName_=true
         * @reactive
         */
        renderName_: true,
        /**
         * In case renderName is set to true, you can optionally render the combination
         * of all formGroup(s) & the field name into the DOM => input node
         * @member {Boolean} renderPath=true
         */
        renderPath: true,
        /**
         * True makes an empty field invalid. `Base` declares the flag and re-validates when it changes;
         * each field type enforces it in `validate()` / `isValid()`.
         * @member {Boolean} required_=false
         * @reactive
         */
        required_: false,
        /**
         * @member {*} value_=null
         * @reactive
         */
        value_: null
    }

    /**
     * Fields currently holding unresolved or outer-matched `#pendingFieldReferences`.
     * @type {Set<Neo.form.field.Base>}
     * @private
     */
    static #pendingReferenceFields = new Set()
    /**
     * Config keys explicitly passed to this field at construction time (or via immediate container `itemDefaults`),
     * preserved so ancestor `form.Container#fieldDefaults` never overwrite them.
     * @type {Set<String>}
     * @private
     */
    #explicitConfigKeys = new Set()
    /**
     * Pending or outer-matched field-reference descriptors keyed by reactive config name (`{maxDepth, reference}`).
     * @type {Map<String, {maxDepth: Number, reference: String}>}
     * @private
     */
    #pendingFieldReferences = new Map()
    /**
     * Cleanup callbacks per observed ancestor container while `#pendingFieldReferences` is non-empty.
     * @type {Map<Neo.component.Base, Function[]>}
     * @private
     */
    #pendingReferenceParents = new Map()
    /**
     * An internal cache for formGroups of all parent levels
     * @member {String|null} formGroupString=null
     */
    formGroupString = null
    /**
     * @summary Compares the current submit value against the baseline stored in `originalConfig.value`.
     * Can get overridden in subclasses.
     * @returns {Boolean}
     */
    get isDirty() {
        let me       = this,
            baseline = me.originalConfig.value === undefined ? null : me.originalConfig.value;

        return !Neo.isEqual(me.getSubmitValue(), baseline)
    }
    /**
     * An internal cache for formGroup(s) and the field name
     * @member {String|null} path=null
     */
    path = null

    /**
     * @param {Object} config
     */
    construct(config={}) {
        let me = this;

        me.applyFieldDefaults(config);

        super.construct(config);

        if (me.originalConfig.value === undefined) {
            me.originalConfig.value = me.getSubmitValue()
        }

        createSequence(me, 'afterSetValue', (value, oldValue) => {
            oldValue !== undefined && me.fireChangeEvent(value, oldValue)
        }, me)
    }

    /**
     * @summary Applies ancestor `form.Container#fieldDefaults` when a pre-constructed field is dynamically
     * reparented into a container hierarchy inside a form.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetParentId(value, oldValue) {
        super.afterSetParentId(value, oldValue);

        if (oldValue !== undefined && value && value !== 'document.body') {
            this.applyParentFieldDefaults();
            this.#pendingFieldReferences.size > 0 && this.#flushPendingFieldReferences();
            this.reference && Field.#notifyPendingReferences()
        }
    }

    /**
     * @summary Applies `fieldDefaults` from ancestor `Neo.form.Container` instances to the initial field config.
     *
     * Records keys explicitly present on `config` before walking up the parent chain starting from `config.parentId`
     * (closest `form.Container` first, then outer ancestor forms) so explicit field configs and immediate container
     * `itemDefaults` always take precedence over `fieldDefaults`.
     * @param {Object} config
     * @protected
     */
    applyFieldDefaults(config) {
        let me            = this,
            FormContainer = Neo.form?.Container,
            parent;

        if (config) {
            for (const [key, value] of Object.entries(config)) {
                if (value !== undefined) {
                    me.#explicitConfigKeys.add(key)
                }
            }

            parent = config.parentId && config.parentId !== 'document.body' ? Neo.getComponent(config.parentId) : null;

            while (parent) {
                if (FormContainer && parent instanceof FormContainer && parent.fieldDefaults) {
                    for (const [key, value] of Object.entries(parent.fieldDefaults)) {
                        if (!me.#explicitConfigKeys.has(key) && (!Object.hasOwn(config, key) || config[key] === undefined)) {
                            config[key] = Neo.clone(value, true, true)
                        }
                    }
                }

                parent = parent.parent
            }
        }
    }

    /**
     * @summary Applies `fieldDefaults` from ancestor `Neo.form.Container` instances to an already-constructed field
     * for any keys that were not explicitly configured on the field itself.
     * @protected
     */
    applyParentFieldDefaults() {
        let me            = this,
            FormContainer = Neo.form?.Container,
            defaults      = {},
            hasDefaults   = false;

        ComponentManager.getParents(me).forEach(parent => {
            if (FormContainer && parent instanceof FormContainer && parent.fieldDefaults) {
                for (const [key, value] of Object.entries(parent.fieldDefaults)) {
                    if (!me.#explicitConfigKeys.has(key) && !Object.hasOwn(defaults, key)) {
                        defaults[key] = Neo.clone(value, true, true);
                        hasDefaults   = true
                    }
                }
            }
        });

        if (hasDefaults) {
            me.set(defaults)
        }
    }

    /**
     * Triggered after the name isTouched got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    afterSetIsTouched(value, oldValue) {
        let {cls} = this;

        NeoArray.toggle(cls, 'neo-is-touched', value);
        this.cls = cls
    }

    /**
     * Triggered after the name config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    afterSetName(value, oldValue) {
        let me = this;

        me.renderName && me.changeInputElKey('name', me.renderPath ? me.getPath() : value)
    }

    /**
     * Triggered after the required config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetRequired(value, oldValue) {
        oldValue !== undefined && this.validate(false)
    }

    /**
     * @summary Notifies pending field-reference resolvers when a constructed field's `reference` changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetReference(value, oldValue) {
        super.afterSetReference(value, oldValue);
        this.isConstructed && value && Field.#notifyPendingReferences()
    }

    /**
     * Triggered after the role config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetRole(value, oldValue) {
        this.getInputEl().role = value;
        this.update()
    }

    /**
     * Triggered after the value config got changed
     * @param {*} value
     * @param {*} oldValue
     */
    afterSetValue(value, oldValue) {

    }

    /**
     * Triggered when accessing the formGroup config
     * @param {String|null} value
     * @returns {String|null} parents
     * @protected
     */
    beforeGetFormGroup(value) {
        let me    = this,
            group = [],
            returnValue;

        if (me.formGroupString) {
            return me.formGroupString
        }

        value && group.push(value);

        ComponentManager.getParents(me).forEach(parent => {
            parent.formGroup && group.unshift(parent.formGroup)
        });

        returnValue = group.join('.');

        me.formGroupString = returnValue;

        return returnValue
    }

    /**
     * Triggered before the isTouchedEvent config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetIsTouchedEvent(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'isTouchedEvent')
    }

    /**
     * Changes the value of a inputEl vdom object attribute or removes it in case it has no value
     * @param {String} key
     * @param {Array|Number|Object|String|null} value
     * @param {Boolean} silent=false
     */
    changeInputElKey(key, value, silent=false) {
        let me = this;

        if (value || Neo.isBoolean(value) || value === 0) {
            me.getInputEl()[key] = value
        } else {
            delete me.getInputEl()[key]
        }

        !silent && me.update()
    }

    /**
     * Override this method as needed
     * @param {*}      value
     * @param {*}      oldValue
     * @param {String} eventName
     */
    doFireChangeEvent(value, oldValue, eventName) {
        let me            = this,
            FormContainer = Neo.form?.Container,
            formEvent     = 'field' + Neo.capitalize(eventName),
            opts          = {component: me, oldValue, value};

        if (Neo.isFunction(me.getGroupValue)) {
            opts.groupValue = me.getGroupValue()
        }

        me.fire(eventName, opts);

        if (!me.suspendEvents) {
            ComponentManager.getParents(me).forEach(parent => {
                if (FormContainer && parent instanceof FormContainer) {
                    parent.fire(formEvent, opts)
                }
            })
        }
    }

    /**
     * Override this method as needed
     * @param {*} value
     * @param {*} oldValue
     */
    fireChangeEvent(value, oldValue) {
        this.doFireChangeEvent(value, oldValue, 'change')
    }

    /**
     * Override this method as needed
     * @param {*} value
     * @param {*} oldValue
     */
    fireUserChangeEvent(value, oldValue) {
        this.doFireChangeEvent(value, oldValue, 'userChange')
    }

    /**
     * Forms in neo can be nested. This method will return the closest parent which is a form.Container or null.
     * @returns {Neo.form.Container|null}
     */
    getClosestForm() {
        let me            = this,
            FormContainer = Neo.form?.Container,
            parent;

        for (parent of ComponentManager.getParents(me)) {
            if (FormContainer && parent instanceof FormContainer) {
                return parent
            }
        }

        return null
    }

    /**
     * Override this method as needed
     * @returns {Object|null}
     */
    getInputEl() {
        return this.vdom
    }

    /**
     * Returns the combination of the field formGroup(s) & name
     * @returns {String|null}
     */
    getPath() {
        let me = this,
            path;

        // fields could have formGroups, but no name.
        // returning the namespace can confuse form.Container.adjustTreeLeaves(),
        // since namespaces could be considered as field instances.
        if (!me.name) {
            return null
        }

        if (!me.path) {
            path = me.formGroup ? me.formGroup.split('.') : [];

            me.name && path.push(me.name);

            if (path.length < 1) {
                return null
            }

            me.path = path.join('.');
        }

        if (!me.path) {
            me.path = 'none'
        }

        return me.path === 'none' ? null: me.path
    }

    /**
     * @returns {*}
     */
    getSubmitValue() {
        return this.value
    }

    /**
     * @deprecated in v7.x
     * @returns {*}
     */
    getValue() {
        return this.getSubmitValue()
    }

    /**
     * @returns {Boolean}
     */
    isValid() {
        return true
    }

    /**
     * @param {Object} data
     */
    onFocusEnter(data) {
        super.onFocusEnter(data);

        if (this.isTouchedEvent === 'focusEnter') {
            this.isTouched = true
        }
    }

    /**
     * @param {Object} data
     * @param {Object[]} data.oldPath
     * @protected
     */
    onFocusLeave(data) {
        super.onFocusLeave(data);

        let me            = this,
            FormContainer = Neo.form?.Container,
            opts          = {...data, component: me, value: me.getSubmitValue()};

        if (me.isTouchedEvent === 'focusLeave') {
            me.isTouched = true
        }

        if (Neo.isFunction(me.getGroupValue)) {
            opts.groupValue = me.getGroupValue()
        }

        if (!me.suspendEvents) {
            ComponentManager.getParents(me).forEach(parent => {
                if (FormContainer && parent instanceof FormContainer) {
                    parent.fire('fieldFocusLeave', opts)
                }
            })
        }
    }

    /**
     * @summary Notifies pending field-reference resolvers once this field finishes construction with a `reference`.
     */
    onConstructed() {
        super.onConstructed();
        this.reference && Field.#notifyPendingReferences()
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        this.#clearPendingFieldReferences();
        super.destroy(...args)
    }

    /**
     * @private
     */
    static #notifyPendingReferences() {
        for (const field of [...Field.#pendingReferenceFields]) {
            field.#flushPendingFieldReferences()
        }
    }

    /**
     * @param {Neo.component.Base} container
     * @returns {Boolean}
     * @private
     */
    static #isCreatingItems(container) {
        return !container.isConstructed
            && Array.isArray(container._items)
            && container._items.some(item =>
                item && !(item instanceof Neo.core.Base) && !(Neo.isFunction(item.module) && !item.module.isClass)
            )
    }

    /**
     * @param {Neo.component.Base} parent
     * @private
     */
    #releasePendingParent(parent) {
        let cleanups = this.#pendingReferenceParents.get(parent);

        if (cleanups) {
            this.#pendingReferenceParents.delete(parent);
            cleanups.forEach(fn => fn())
        }
    }

    /**
     * @private
     */
    #clearPendingFieldReferences() {
        let me = this;

        for (const parent of [...me.#pendingReferenceParents.keys()]) {
            me.#releasePendingParent(parent)
        }

        me.#pendingFieldReferences.clear();
        Field.#pendingReferenceFields.delete(me)
    }

    /**
     * @param {Neo.component.Base[]} parents
     * @private
     */
    #syncPendingReferenceObservers(parents) {
        let me = this;

        if (me.#pendingFieldReferences.size === 0) {
            me.#clearPendingFieldReferences();
            return
        }

        Field.#pendingReferenceFields.add(me);

        let maxDepth = 0;

        for (const entry of me.#pendingFieldReferences.values()) {
            if (entry.maxDepth > maxDepth) {
                maxDepth = entry.maxDepth
            }
        }

        let needed = new Set(parents.slice(0, maxDepth));

        for (const parent of [...me.#pendingReferenceParents.keys()]) {
            !needed.has(parent) && me.#releasePendingParent(parent)
        }

        for (const parent of needed) {
            if (!me.#pendingReferenceParents.has(parent) && !parent.isDestroyed) {
                let cleanups = [];

                if (!parent.isConstructed && Neo.isFunction(parent.on)) {
                    parent.on('itemsCreated', me.#flushPendingFieldReferences, me);
                    cleanups.push(() => !parent.isDestroyed && parent.un('itemsCreated', me.#flushPendingFieldReferences, me))
                }

                if (parent.isConfig?.('items')) {
                    cleanups.push(me.observeConfig(parent, 'items', () => me.#flushPendingFieldReferences()))
                }

                if (parent.isConfig?.('isDestroying')) {
                    cleanups.push(me.observeConfig(parent, 'isDestroying', destroying => {
                        destroying && me.#releasePendingParent(parent)
                    }))
                }

                me.#pendingReferenceParents.set(parent, cleanups)
            }
        }
    }

    /**
     * @private
     */
    #flushPendingFieldReferences() {
        let me = this;

        if (me.isDestroyed || me.#pendingFieldReferences.size === 0) {
            return
        }

        let parents = ComponentManager.getParents(me);
        me.#syncPendingReferenceObservers(parents);

        for (const [configName, entry] of [...me.#pendingFieldReferences.entries()]) {
            let limit = Math.min(parents.length, entry.maxDepth);

            for (let i = 0; i < limit; i++) {
                let target = parents[i].getReference(entry.reference);

                if (target && target !== me) {
                    if (!parents.slice(0, i).some(p => Field.#isCreatingItems(p))) {
                        me[configName] = entry.reference
                    }
                    break
                }
            }
        }
    }

    /**
     * @summary Resolves a nearest-ancestor component `reference` string, observing nearer/constructing containers until definitively resolved or cleared.
     * @param {Neo.component.Base|String|null} value
     * @param {String} configName
     * @returns {Neo.component.Base|null}
     * @protected
     */
    resolveFieldReference(value, configName) {
        let me = this;

        if (!Neo.isString(value)) {
            me.#pendingFieldReferences.delete(configName);
            me.#syncPendingReferenceObservers(
                me.#pendingFieldReferences.size > 0 ? ComponentManager.getParents(me) : []
            );
            return value
        }

        let parents = ComponentManager.getParents(me);

        for (let i = 0; i < parents.length; i++) {
            let target = parents[i].getReference(value);

            if (target && target !== me) {
                if (parents.slice(0, i).some(p => Field.#isCreatingItems(p))) {
                    break
                }

                if (i === 0) {
                    me.#pendingFieldReferences.delete(configName)
                } else {
                    me.#pendingFieldReferences.set(configName, {maxDepth: i, reference: value})
                }

                me.#syncPendingReferenceObservers(parents);
                return target
            }
        }

        me.#pendingFieldReferences.set(configName, {maxDepth: Infinity, reference: value});
        me.#syncPendingReferenceObservers(parents);

        return null
    }

    /**
     * @summary Resets the field and its dirty baseline to `value` (or `null`), normalizing the stored baseline
     * to the resulting submit value.
     * @param {*} [value=null]
     */
    reset(value=null) {
        let me = this;

        me.originalConfig.value = value;
        me.value                = value;
        me.originalConfig.value = me.getSubmitValue()
    }

    /**
     * Checks for client-side field errors
     * @param {Boolean} silent=true
     * @returns {Boolean} Returns true in case there are no client-side errors
     */
    validate(silent=true) {
        return true
    }
    /**
     * Serializes the field into a JSON-compatible object.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            formGroup: me.formGroup,
            isDirty  : me.isDirty,
            isTouched: me.isTouched,
            isValid  : me.isValid(),
            name     : me.name,
            required : me.required,
            value    : me.value
        }
    }
}

/**
 * Fires after the value changed, by the user or by code. Each form around the field fires `fieldChange`.
 * @event change
 * @param {Object}              data
 * @param {Neo.form.field.Base} data.component    This field
 * @param {Array}               [data.groupValue] All checked values of the group, for check boxes and radios
 * @param {*}                   data.oldValue
 * @param {*}                   data.value
 */

/**
 * Fires on each form around the field, not on the field, when the focus leaves it. When it moves on to another
 * component, `oldPath` holds the nodes it is in now and `relatedTarget` the node which lost it. Nothing fires while
 * events are suspended.
 * @event fieldFocusLeave
 * @param {Object}              data
 * @param {Neo.form.field.Base} data.component       The field
 * @param {Array}               [data.groupValue]    All checked values of its group, for check boxes and radios
 * @param {Object[]}            data.oldPath         The DOM nodes the focus was in, from the inside out
 * @param {Object}              [data.relatedTarget] The node which got the focus, if any
 * @param {*}                   data.value           The value the field submits
 */

/**
 * Fires after the user changed the value, following `change`. A change by code does not fire it.
 * @event userChange
 * @param {Object}              data
 * @param {Neo.form.field.Base} data.component    This field
 * @param {Array}               [data.groupValue] All checked values of the group, for check boxes and radios
 * @param {*}                   data.oldValue
 * @param {*}                   data.value
 */

export default Neo.setupClass(Field);
