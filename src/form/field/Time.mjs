import Collection  from '../../collection/Base.mjs';
import List        from '../../list/Base.mjs';
import Picker      from './Picker.mjs';
import TimeTrigger from './trigger/Time.mjs';

/**
 * @summary Form time input with a floating slot list that closes and returns focus to the input on selection by default.
 * @class Neo.form.field.Time
 * @extends Neo.form.field.Picker
 */
class Time extends Picker {
    static config = {
        /**
         * @member {String} className='Neo.form.field.Time'
         * @protected
         */
        className: 'Neo.form.field.Time',
        /**
         * @member {String} ntype='timefield'
         * @protected
         */
        ntype: 'timefield',
        /**
         * @member {String[]} baseCls=['neo-timefield','neo-pickerfield','neo-textfield']
         */
        baseCls: ['neo-timefield', 'neo-pickerfield', 'neo-textfield'],
        /**
         * @member {Neo.collection.Base|null} collection=null
         */
        collection: null,
        /**
         * True hides the floating time list and restores input focus when a slot is picked.
         * @member {Boolean} hidePickerOnSelect=true
         */
        hidePickerOnSelect: true,
        /**
         * @member {String} inputType='time'
         * @reactive
         */
        inputType: 'time',
        /**
         * Additional used keys for the selection model
         * @member {Object} keys
         */
        keys: {
            'Down'  : 'onKeyDownDown',
            'Enter' : 'onKeyDownEnter',
            'Escape': 'onKeyDownEscape'
        },
        /**
         * @member {Neo.list.Base} list=null
         * @protected
         */
        list: null,
        /**
         * @member {Object|null} listConfig=null
         */
        listConfig: null,
        /**
         * The time at which the list ends, as hh:mm, or `null` for the end of the day
         * @member {String} maxValue_='16:00'
         * @reactive
         */
        maxValue_: '16:00',
        /**
         * The time at which the list starts, as hh:mm, or `null` for the start of the day
         * @member {String} minValue_='08:00'
         * @reactive
         */
        minValue_: '08:00',
        /**
         * The height of the picker container. Defaults to px.
         * @member {Number|null} pickerHeight=150
         */
        pickerHeight: 150,
        /**
         * Value in seconds, defaults to 5min
         * @member {Number} stepSize_=60*5
         * @reactive
         */
        stepSize_: 60 * 5, // 5min
        /**
         * @member {Object|Object[]} triggers=[{module:TimeTrigger}]
         * @protected
         * @reactive
         */
        triggers: [{
            module: TimeTrigger
        }],
        /**
         * @member {Intl.DateTimeFormat|null} valueFormat_=null
         * @protected
         * @reactive
         */
        valueFormat_: null
    }

    /**
     * Internal flag: a value picked in the list must not re-select that list item, which would scroll
     * and focus the very item the user just clicked
     * @member {Boolean} preventListSelect=false
     */
    preventListSelect = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me           = this,
            clearTrigger = me.getTrigger('clear'),
            {windowId}   = me;

        me.originalConfig.value = me.formatTime(me.value);

        clearTrigger?.onFieldChange();

        me.collection = Neo.create({
            module     : Collection,
            items      : me.createCollectionItems(),
            keyProperty: 'value'
        });

        me.list = Neo.create({
            module        : List,
            displayField  : 'value',
            itemsFocusable: false,
            navigator     : {eventSource: me.getInputElId(), windowId, workerKeys: ['Enter']},
            store         : me.collection,
            useInternalId : false,
            windowId,
            ...me.listConfig
        });

        me.list.keys._keys.push(
            {fn: 'onContainerKeyDownEnter',  key: 'Enter',  scope: me.id},
            {fn: 'onContainerKeyDownEscape', key: 'Escape', scope: me.id}
        );

        me.list.on({
            itemClick: me.onListItemClick,
            scope    : me
        })
    }

    /**
     * Triggered after the maxValue config got changed
     * @param {Text} value
     * @param {Text} oldValue
     * @protected
     */
    afterSetMaxValue(value, oldValue) {
        this.changeInputElKey('max', value);

        if (oldValue !== undefined) {
            this.recreateListItems()
        }
    }

    /**
     * Triggered after the minValue config got changed
     * @param {Text} value
     * @param {Text} oldValue
     * @protected
     */
    afterSetMinValue(value, oldValue) {
        this.changeInputElKey('min', value);

        if (oldValue !== undefined) {
            this.recreateListItems()
        }
    }

    /**
     * @summary Syncs the active list item on open and resets `list.focusIndex` on close so a cancelled arrow preview is not committed on the next Enter.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetPickerIsMounted(value, oldValue) {
        let me = this;

        if (value) {
            me.selectCurrentListItem()
        } else if (me.list) {
            me.list.focusIndex = null
        }
    }

    /**
     * @summary Keeps the input step, picker slots and default time precision in sync.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetStepSize(value, oldValue) {
        let me = this;

        me.changeInputElKey('step', value);

        if (oldValue !== undefined) {
            if ((value < 60) !== (oldValue < 60)) {
                me.defaultValueFormat = null

                // Reapply the bound at the new precision. afterSetMaxValue rebuilds the slots.
                if (me.endsAtMidnight && me.collection && me.list) {
                    me.maxValue = '24:00';
                    return
                }
            }

            if (me.collection && me.list) {
                me.recreateListItems()
            }
        }
    }

    /**
     * Triggered after the value config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        super.afterSetValue(value, oldValue);

        let me      = this,
            trigger = me.getTrigger('time');

        if (trigger) {
            trigger.value = value
        }

        if (me.pickerIsMounted && !me.preventListSelect) {
            me.selectCurrentListItem(true)
        }
    }

    /**
     * @summary Cache only the generated formatter so step changes never discard a custom one.
     * @param {Intl.DateTimeFormat|null} value
     * @param {Intl.DateTimeFormat|null} oldValue
     * @protected
     * @returns {Intl.DateTimeFormat}
     */
    beforeGetValueFormat(value, oldValue) {
        let me = this;

        if (!value) {
            me.defaultValueFormat ??= new Intl.DateTimeFormat(Neo.config.locale, {
                hour  : '2-digit',
                minute: '2-digit',
                second: me.stepSize < 60 ? '2-digit' : undefined,
                hour12: false
            });

            return me.defaultValueFormat
        }

        return value
    }

    /**
     * @summary Only explicit end-of-day bounds map to the last minute or second of the day.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     * @returns {String}
     */
    beforeSetMaxValue(value, oldValue) {
        let me = this;

        // At minute precision an explicit 23:59 looks identical to a normalized 24:00.
        me.endsAtMidnight = typeof value === 'string' && /^(?:24:00(?::00)?|12:00(?::00)?\s*AM)$/i.test(value.trim());

        if (me.endsAtMidnight) {
            return me.stepSize < 60 ? '23:59:59' : '23:59'
        }

        return me.formatTime(value)
    }

    /**
     * Triggered before the minValue config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     * @returns {String}
     */
    beforeSetMinValue(value, oldValue) {
        return this.formatTime(value)
    }

    /**
     * Triggered before the value config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     * @returns {String}
     */
    beforeSetValue(value, oldValue) {
        return this.formatTime(value)
    }

    /**
     * A cleared or unparseable `minValue` / `maxValue` falls back to `'00:00'` / `'23:59'`,
     * and a `stepSize` below one second yields no items.
     * @returns {Object[]}
     */
    createCollectionItems() {
        let me          = this,
            {stepSize}  = me,
            currentDate = new Date(),
            end         = (me.maxValue || '23:59').split(':').map(Number),
            endDate     = new Date(),
            start       = (me.minValue || '00:00').split(':').map(Number),
            listItems   = [],
            dt          = new Intl.DateTimeFormat(Neo.config.locale, {
                hour  : '2-digit',
                minute: '2-digit',
                second: stepSize < 60 ? '2-digit' : undefined
            });

        // The bounds may omit the seconds, so the current clock must not leak into them
        currentDate.setSeconds(0, 0);
        endDate    .setSeconds(0, 0);

        currentDate.setHours(...start);
        endDate    .setHours(...end);

        // setSeconds() works in whole seconds, so a smaller step would never advance the clock
        while (stepSize >= 1 && currentDate <= endDate) {
            listItems.push({
                value: dt.format(currentDate)
            });

            currentDate.setSeconds(currentDate.getSeconds() + stepSize)
        }

        return listItems
    }

    /**
     * @returns {Neo.component.DateSelector}
     */
    createPickerComponent() {
        return this.list
    }

    /**
     * Releases the list and the collection created for the time picker.
     * The list is created eagerly, so it needs its own cleanup in case the picker was never opened.
     * It gets destroyed before the collection, which it still uses as its store.
     * @param {Array} args
     */
    destroy(...args) {
        let {collection, list} = this;

        super.destroy(...args);

        if (list && !list.isDestroyed) {
            list.destroy()
        }

        collection?.destroy()
    }

    /**
     * @param {Function} [callback]
     */
    focusInputEl(callback) {
        let me = this;

        Neo.main.DomAccess.focus({
            appName : me.appName,
            id      : me.getInputElId(),
            windowId: me.windowId
        }).then(() => {
            callback?.apply(me)
        })
    }

    /**
     * Transforms AM / PM based times into a 24h format.
     * E.g. "08:00 AM" => "08:00". A value that does not parse as a time is no time, and returns null.
     * @param {String|null} value
     * @protected
     * @returns {String|null}
     */
    formatTime(value) {
        if (value) {
            let date = new Date(`November 23, 2019  ${value}`);

            return isNaN(date) ? null : this.valueFormat.format(date)
        }

        return value
    }

    /**
     * @summary Resolves the collection item matching the field's normalized 24h `value` across 12h and 24h locales.
     * @returns {Object|null}
     * @protected
     */
    getCurrentRecord() {
        let me      = this,
            {value} = me;

        if (!value || !me.collection) {
            return null
        }

        return me.collection.get(value) || me.collection.items.find(item => me.formatTime(item.value) === value) || null
    }

    /**
     * @summary Hides the floating time list and restores DOM focus to the input element.
     * @protected
     */
    hidePickerAndFocusInput() {
        let me = this;

        me.hidePicker();
        Neo.main.DomAccess && me.focus(me.getInputElId())
    }

    /**
     * @summary Closes the open time list and restores focus to the input when Enter lands inside the list container.
     * @param {Object} data
     * @protected
     */
    onContainerKeyDownEnter(data) {
        this.hidePickerOnSelect && this.hidePickerAndFocusInput()
    }

    /**
     * @param {Object} data
     * @protected
     */
    onContainerKeyDownEscape(data) {
        this.focusInputEl(this.hidePicker)
    }

    /**
     * @summary Commits the active time slot on Enter when the list is open, or opens a closed picker when allowed.
     * @param {Object} data
     * @protected
     */
    onKeyDownEnter(data) {
        let me = this,
            record;

        if (me.pickerIsMounted) {
            record = Neo.isNumber(me.list.focusIndex)
                ? me.collection.getAt(me.list.focusIndex)
                : me.getCurrentRecord();

            if (record) {
                me.onListItemClick({record})
            } else if (me.hidePickerOnSelect) {
                me.hidePickerAndFocusInput()
            }
        } else {
            super.onKeyDownEnter(data, me.selectCurrentListItem)
        }
    }

    /**
     * @summary Assigns the picked item through the `value` config and optionally closes the list, returning focus to the input.
     * @param {Object} data
     * @param {Object} data.record
     */
    onListItemClick(data) {
        let me      = this,
            wasOpen = me.picker?.hidden === false;

        me.preventListSelect = true;

        try {
            me.value = data.record.value
        } finally {
            me.preventListSelect = false
        }

        if (wasOpen && me.hidePickerOnSelect) {
            me.hidePickerAndFocusInput()
        }
    }

    /**
     *
     */
    recreateListItems() {
        let me = this;

        me.collection.clear();
        me.collection.add(me.createCollectionItems());
        me.list.createItems()
    }

    /**
     * @summary Resets the field, normalizing parseable time strings before delegating to `Text#reset()`.
     *
     * Parseable non-empty strings (e.g. `'09:00 AM'`) are converted via `formatTime()`, so the new baseline
     * matches the value normalized by `beforeSetValue()`. Unparseable strings pass through unchanged, so
     * `beforeSetValue()` resolves them to `null` instead of restoring the old baseline.
     * @param {String|null} [value=null]
     */
    reset(value=null) {
        let formatted;

        if (Neo.isString(value) && value !== '') {
            formatted = this.formatTime(value);

            if (formatted !== null) {
                value = formatted
            }
        }

        super.reset(value)
    }

    /**
     * @summary Selects and activates the current time slot in the list once its DOM items exist.
     * @param {Boolean} [preventFocus=false]
     */
    selectCurrentListItem(preventFocus=false) {
        let me     = this,
            {list} = me,
            record = me.getCurrentRecord(),
            id;

        // An empty or unmatched field has no current item, and the list cannot build an item id for one
        if (!record) {
            list.selectionModel.deselectAll();
            return
        }

        id = list.getItemId(record.value);

        list.selectionModel.select(id);

        if (!preventFocus) {
            if (list.mounted && list.vdom.cn.length) {
                list.focus(id)
            } else {
                list.on(list.vdom.cn.length ? 'mounted' : 'createItems', () => {
                    me.pickerIsMounted && list.focus(id)
                }, me, {once: true})
            }
        } else {
            Neo.main.DomAccess?.scrollIntoView({
                appName: me.appName,
                id     : id
            })
        }
    }
}

export default Neo.setupClass(Time);
