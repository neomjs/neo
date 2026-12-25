import Button      from '../../../button/Base.mjs';
import Component   from '../../../component/Base.mjs';
import Container   from '../../../container/Base.mjs';
import Filter      from '../../../collection/Filter.mjs';
import Plugin      from '../../../plugin/Base.mjs';
import Store       from '../../../data/Store.mjs';
import Text        from '../../../form/field/Text.mjs';
import ValuePicker from '../../../list/ValuePicker.mjs';

const refusalMessages = {
    'incomplete-population': 'Wait for the complete data before filtering values.',
    'noncanonical-field'   : 'These values have not been normalized for counting.',
    'raw-complex-fields'   : 'Value counts need canonical records for complex fields.',
    'remote-projection'    : 'Values cannot be counted for a remote projection.',
    'tree-population'      : 'Value filtering is available for flat data.',
    'unknown-field'        : 'This column does not name a known data field.',
    'unknown-filter'       : 'The filter changed; reopen the value picker.',
    'unsupported-value'    : 'This column contains values the picker cannot compare.'
};

/**
 * @summary A per-column floating value filter projecting one Store-owned contribution.
 *
 * The source Store owns selection. This plugin owns only its trigger, floating surface and
 * options Store; disposing or rebinding it never removes the source's filter. Option keys map
 * directly to typed source values, independently of the options Model's normalization.
 *
 * @class Neo.grid.header.plugin.Menu
 * @extends Neo.plugin.Base
 */
class Menu extends Plugin {
    static config = {
        /**
         * @member {String} className='Neo.grid.header.plugin.Menu'
         * @protected
         */
        className: 'Neo.grid.header.plugin.Menu',
        /**
         * @member {String} ntype='plugin-grid-header-menu'
         * @protected
         */
        ntype: 'plugin-grid-header-menu'
    }

    /**
     * @member {Object|null} #dateFormatters=null
     * @private
     */
    #dateFormatters = null
    /**
     * @member {Array|null} #domListeners=null
     * @private
     */
    #domListeners = null
    /**
     * @member {Number} #generation=0
     * @private
     */
    #generation = 0
    /**
     * @member {Neo.grid.header.Button|null} hintTarget=null
     * @protected
     */
    hintTarget = null
    /**
     * @member {String} #keyPrefix=''
     * @private
     */
    #keyPrefix = ''
    /**
     * @member {Intl.Collator} #labelCollator
     * @private
     */
    #labelCollator = new Intl.Collator(undefined, {numeric: true})
    /**
     * @member {Number} #openSerial=0
     * @private
     */
    #openSerial = 0
    /**
     * @member {Neo.data.Store|null} optionsStore=null
     * @protected
     */
    optionsStore = null
    /**
     * @member {Object[]|null} #outsideListener=null
     * @private
     */
    #outsideListener = null
    /**
     * @member {Neo.component.Base|null} #outsideOwner=null
     * @private
     */
    #outsideOwner = null
    /**
     * @member {Boolean} #prepared=false
     * @private
     */
    #prepared = false
    /**
     * @member {Boolean} #queued=false
     * @private
     */
    #queued = false
    /**
     * @member {Boolean} #refused=false
     * @private
     */
    #refused = false
    /**
     * @member {Function|null} #releaseField=null
     * @private
     */
    #releaseField = null
    /**
     * @member {Function|null} #releaseFiltered=null
     * @private
     */
    #releaseFiltered = null
    /**
     * @member {Function|null} #releaseFilters=null
     * @private
     */
    #releaseFilters = null
    /**
     * @member {Function|null} #releaseStore=null
     * @private
     */
    #releaseStore = null
    /**
     * @member {Neo.data.Store|null} #store=null
     * @private
     */
    #store = null
    /**
     * @member {Neo.container.Base|null} surface=null
     * @protected
     */
    surface = null
    /**
     * @member {Neo.button.Base|null} trigger=null
     * @protected
     */
    trigger = null
    /**
     * @member {Neo.list.ValuePicker|null} valuePicker=null
     * @protected
     */
    valuePicker = null
    /**
     * @member {Map} #values
     * @private
     */
    #values = new Map()

    /**
     * @summary Rebinds borrowed source observers synchronously and fences queued work from the old tuple.
     * @param {Neo.data.Store|null} store
     */
    bindStore(store) {
        let me = this;

        me.#generation++;
        me.#queued = false;
        me.#releaseFilters?.();
        me.#releaseFilters = null;
        me.#store?.un(me.sourceListeners());
        me.#store     = store;
        me.#values    = new Map();
        me.#refused   = true;
        me.#keyPrefix = `${JSON.stringify([store?.id || null, me.owner.dataField])}:`;

        if (store) {
            store.on(me.sourceListeners());
            me.#releaseFilters = me.observeConfig(store, 'filters', () => me.scheduleRefresh())
        }

        if (me.surface && !me.surface.hidden && !me.hintTarget) {
            me.refreshOptions()
        }
    }

    /**
     * @summary Dismisses the complete island and restores native header focus.
     * @param {Boolean} [restoreFocus=true]
     */
    close(restoreFocus=true) {
        let me     = this,
            target = me.hintTarget || me.owner;

        ++me.#openSerial;
        me.hintTarget = null;

        if (!me.surface || me.surface.hidden) {
            return
        }

        me.surface.hidden = true;
        me.syncOutsideListener(false);

        if (restoreFocus && target && !target.isDestroyed) {
            target.focus()
        }
    }

    /**
     * @summary Dismisses the surface only when currently showing a disabled-column hint.
     * @param {Boolean} [restoreFocus=false]
     */
    closeHint(restoreFocus=false) {
        if (this.hintTarget) {
            this.close(restoreFocus)
        }
    }

    /**
     * @summary Closes any open menu or hint surface on sibling header plugins in the same wrapper.
     */
    closeSiblingMenus() {
        let me = this;

        for (let toolbar of me.owner.up('grid-header-wrapper')?.getToolbars() || []) {
            for (let item of toolbar.items || []) {
                let plugin = item.getPlugin('plugin-grid-header-menu');

                if (plugin && plugin !== me) {
                    plugin.close(false)
                }
            }
        }
    }

    /**
     * @summary Groups scalar types, orders numbers and Dates by value, and naturally collates labels.
     * @param {Object} a
     * @param {Object} b
     * @returns {Number}
     */
    compareOptions(a, b) {
        let typeA = a.value instanceof Date ? 'date' : a.value === null ? 'null' : typeof a.value,
            typeB = b.value instanceof Date ? 'date' : b.value === null ? 'null' : typeof b.value;

        if (typeA !== typeB) {
            return typeA < typeB ? -1 : 1
        }

        if (typeA === 'number' || typeA === 'date') {
            let valueA = typeA === 'date' ? a.value.getTime() : a.value,
                valueB = typeB === 'date' ? b.value.getTime() : b.value;

            return valueA < valueB ? -1 : valueA > valueB ? 1 : 0
        }

        return this.#labelCollator.compare(a.label, b.label) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    }

    /**
     * @summary Creates the owner-local floating interaction island without borrowing the source as its options Store.
     */
    createSurface() {
        let me      = this,
            {owner} = me;

        me.optionsStore = Neo.create(Store, {
            autoInitRecords: false,
            data           : [],
            keyProperty    : 'key',
            model          : {
                fields: [
                    {name: 'key'},
                    {name: 'value'},
                    {name: 'label'},
                    {name: 'count', type: 'Number'}
                ]
            }
        });

        // open() owns the initial focus, so it can yield to a value picked before it lands
        me.surface = Neo.create(Container, {
            appName        : owner.appName,
            cls            : ['neo-grid-column-menu'],
            floating       : true,
            focusOnMount   : false,
            hidden         : true,
            layout         : {align: 'stretch', ntype: 'vbox'},
            parentComponent: owner,
            parentId       : 'document.body',
            role           : 'dialog',
            vdom           : {'aria-label': `Filter ${owner.text || owner.dataField}`},
            width          : 320,
            windowId       : owner.windowId,
            items          : [{
                module       : Text,
                labelPosition: 'top',
                labelText    : 'Search values',
                listeners    : {change: ({value}) => {me.valuePicker.searchValue = value || ''}},
                reference    : 'search'
            }, {
                module   : ValuePicker,
                listeners: {selectionChange: data => me.onSelectionChange(data)},
                reference: 'values',
                store    : me.optionsStore
            }, {
                module   : Component,
                hidden   : true,
                reference: 'status',
                role     : 'status'
            }, {
                module   : Button,
                handler  : data => me.onClearClick(data),
                hidden   : true,
                reference: 'clear',
                text     : 'Clear'
            }]
        });

        me.valuePicker = me.surface.getItem('values');
        me.surface.addDomListeners({keydown: {fn: me.onSurfaceKeyDown, scope: me, bubble: true}});
        me.observeConfig(me.surface, 'mounted', value => me.syncOutsideListener(value))
    }

    /**
     * @summary Releases owned UI and borrowed observers while leaving source intent intact.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.#generation++;
        me.#openSerial++;
        me.#releaseStore?.();
        me.#releaseField?.();
        me.#releaseFilters?.();
        me.#releaseFiltered?.();
        me.#store?.un(me.sourceListeners());
        me.syncOutsideListener(false);

        if (me.#domListeners) {
            me.owner.removeDomListeners(me.#domListeners)
        }

        me.owner.un('mounted', me.onOwnerMounted, me);
        me.surface?.destroy(true);
        me.optionsStore?.destroy();

        if (me.trigger) {
            let updateOwner = !me.owner.isDestroying && !me.owner.isDestroyed;

            me.trigger.destroy(updateOwner, true);

            if (updateOwner) {
                me.owner.updateDepth = -1;
                me.owner.update()
            }
        }

        me.owner.removeCls('neo-grid-menu-enabled');
        super.destroy(...args)
    }

    /**
     * @summary Formats locale-aware Dates and distinct empty values without invoking a cell renderer.
     * Exact UTC midnight retains its calendar day independently of the local timezone.
     * @param {*} value
     * @returns {String}
     */
    formatValueLabel(value) {
        if (value instanceof Date) {
            let locale     = Neo.config.locale,
                formatters = this.#dateFormatters;

            if (!formatters || formatters.locale !== locale) {
                formatters = this.#dateFormatters = {
                    locale,
                    date    : new Intl.DateTimeFormat(locale, {dateStyle: 'medium'}),
                    dateTime: new Intl.DateTimeFormat(locale, {dateStyle: 'medium', timeStyle: 'medium'}),
                    utcDate : new Intl.DateTimeFormat(locale, {dateStyle: 'medium', timeZone: 'UTC'})
                }
            }

            let utcMidnight = value.getUTCHours() === 0 && value.getUTCMinutes() === 0 &&
                    value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0,
                midnight    = value.getHours() === 0 && value.getMinutes() === 0 &&
                    value.getSeconds() === 0 && value.getMilliseconds() === 0;

            return (utcMidnight ? formatters.utcDate : midnight ? formatters.date : formatters.dateTime).format(value)
        }

        if (value === '') {
            return '(blank)'
        }

        if (value === null) {
            return '(null)'
        }

        if (value === undefined) {
            return '(undefined)'
        }

        return String(value)
    }

    /**
     * @summary Names an option in its current source tuple so stale field/source intents cannot select a same-valued new option.
     * @param {*} value
     * @returns {String}
     */
    getOptionKey(value) {
        return this.#keyPrefix + Filter.getValueKey(value)
    }

    /**
     * @summary The filled glyph marks a filtered column; the outline glyph an unfiltered one.
     * @returns {String}
     */
    getTriggerGlyph() {
        return this.owner.isFiltered ? '▾' : '▿'
    }

    /**
     * @summary ARIA has no filtered columnheader attribute, so the trigger's label carries the state.
     * @returns {String}
     */
    getTriggerLabel() {
        let {owner} = this,
            label   = `Filter ${owner.text || owner.dataField}`;

        return owner.isFiltered ? `${label}, active` : label
    }

    /**
     * @summary True when a header event originated inside the header's inline filter control.
     * @param {Object} data
     * @param {Neo.grid.header.Button} [button=this.owner]
     * @returns {Boolean}
     */
    isFilterFieldEvent(data, button=this.owner) {
        let id = button?.filterField?.id;

        return Boolean(id && (data?.path || []).some(node => node.id === id))
    }

    /**
     * @summary Clears only the source tuple the native Clear button displayed at input capture.
     * @param {Object} data
     */
    onClearClick(data) {
        let me        = this,
            {surface} = me,
            clear     = surface.getItem('clear'),
            node      = data.path?.find(item => item.id === clear.id);

        if (node?.data?.pickerScope !== me.#keyPrefix) {
            return
        }

        // Clearing hides this button while it holds focus: the search field (open()'s target) takes focus first,
        // so the keyboard and Escape stay inside the menu
        Neo.main.DomAccess.focus({id: surface.getItem('search').getInputElId(), windowId: surface.windowId});
        me.onSelectionChange({selection: []})
    }

    /**
     * @summary Opens on the routed context menu without changing sorting.
     * @param {Object} data
     */
    onContextMenu(data) {
        let me = this;

        if (me.owner.cls.includes('neo-grid-command-entry') && !data.path?.some(node => node.id === me.trigger?.id)) {
            return
        }

        if (!me.isFilterFieldEvent(data)) {
            me.open()
        }
    }

    /**
     * @summary Opens on the header's context-menu keyboard gestures.
     * @param {Object} data
     */
    onHeaderKeyDown(data) {
        let me = this;

        if (me.owner.cls.includes('neo-grid-command-entry') && !data.path?.some(node => node.id === me.trigger?.id)) {
            return
        }

        if (data.key === 'Escape') {
            me.close()
        } else if ((data.key === 'ContextMenu' || data.key === 'F10' && data.shiftKey) && !me.isFilterFieldEvent(data)) {
            me.open()
        }
    }

    /**
     * @summary A pointer inside the surface or its trigger belongs to the same interaction island.
     * @param {Object} data
     */
    onOutsidePointer(data) {
        let me  = this,
            ids = new Set([me.surface?.id, !me.hintTarget && me.trigger?.id]);

        if (!(data.path || []).some(node => ids.has(node.id))) {
            me.close(!me.hintTarget)
        }
    }

    /**
     * @summary Installs the trigger and observes the header's current source tuple once.
     */
    onOwnerConstructed() {
        super.onOwnerConstructed();

        let me = this;

        if (me.#prepared || me.isDestroyed || me.isDestroying) {
            return
        }

        me.#prepared = true;

        let {owner} = me;

        owner.prepareColumnMenuWrapper();
        owner.addCls('neo-grid-menu-enabled');

        me.trigger = Neo.create(Button, {
            appName        : owner.appName,
            cls            : ['neo-grid-menu-trigger'],
            handler        : () => me.open(),
            parentComponent: owner,
            parentId       : owner.vdom.id,
            text           : me.getTriggerGlyph(),
            useRippleEffect: false,
            vdom           : {'aria-haspopup': 'dialog', 'aria-label': me.getTriggerLabel()},
            windowId       : owner.windowId
        });

        me.#releaseFiltered = me.observeConfig(owner, 'isFiltered', () => me.syncTrigger());
        me.trigger.addDomListeners({keydown: {fn: me.onHeaderKeyDown, scope: me, bubble: true}});
        owner.vdom.cn.push(me.trigger.createVdomReference());
        owner.updateDepth = -1;
        owner.update();

        me.#domListeners = [
            {contextmenu: me.onContextMenu, scope: me},
            {keydown: {fn: me.onHeaderKeyDown, scope: me, bubble: true}}
        ];

        if (owner.mounted) {
            me.trap((owner.parent || owner).promiseUpdate()).then(() => {
                if (!me.isDestroyed && !me.isDestroying) {
                    owner.addDomListeners(me.#domListeners)
                }
            }, err => {
                if (err === Neo.isDestroyed || err?.message === 'VDOM batch canceled by a destroyed component') {
                    if (!me.isDestroyed && !me.isDestroying && !owner.isDestroyed) {
                        owner.addDomListeners(me.#domListeners)
                    }
                    return
                }

                throw err
            })
        } else {
            owner.addDomListeners(me.#domListeners)
        }

        me.#releaseField = me.observeConfig(owner, 'dataField', () => me.bindStore(me.#store));

        let grid = owner.getGridContainer();

        if (grid) {
            me.#releaseStore = me.observeConfig(grid, 'store', store => me.bindStore(store));
            me.bindStore(grid.store);
            grid.headerMenuInstance?.refresh()
        }

        if (owner.windowId) {
            Neo.main.DomEvents.registerPreventDefaultTargets({
                // The trigger is a sibling of the header button, and the floating picker takes focus on ContextMenu
                // keydown before Windows Chrome dispatches contextmenu on keyup (inputs remain exempt in DomEvents).
                cls     : ['neo-grid-menu-enabled', 'neo-grid-menu-trigger', 'neo-grid-column-menu'],
                name    : 'contextmenu',
                windowId: owner.windowId
            })
        }
    }

    /**
     * @summary Writes only this tuple's contribution from typed source values; projection never calls this path.
     * @param {Object} data
     * @param {String[]} data.selection
     * @param {String[]} [data.added=[]]
     * @param {String[]} [data.removed=[]]
     */
    onSelectionChange({selection, added=[], removed=[]}) {
        let me = this;

        if (me.#refused || !me.#store) {
            return
        }

        if ([...selection, ...added, ...removed].some(key => !me.#values.has(key))) {
            return
        }

        let store  = me.#store,
            field  = me.owner.dataField,
            filter = store.getFilter(field, 'header-picker');

        if (!selection.length) {
            if (filter) {
                store.filters = store.filters.filter(item => item !== filter)
            }
        } else {
            let value = selection.map(key => me.#values.get(key));

            if (filter) {
                filter.value = value
            } else {
                store.filters = [...store.filters, {
                    operator             : 'typedIncluded',
                    ownerRole            : 'header-picker',
                    property             : field,
                    reapplyOnRecordChange: true,
                    value
                }]
            }
        }

        me.refreshOptions()
    }

    /**
     * @summary Escape dismisses from every focusable child of the floating surface.
     * @param {Object} data
     */
    onSurfaceKeyDown(data) {
        if (data.key === 'Escape') {
            this.close()
        }
    }

    /**
     * @summary Opens the floating surface in value-picker mode (default) or disabled-column hint mode (`hintButton`).
     *
     * Setting a new alignment replaces the initial defaults, so each target needs the document constraint.
     * The search field takes focus one round trip after the surface shows, so a value picked in between keeps focus:
     * the main thread skips the search focus while focus already sits inside the surface.
     * @param {Neo.grid.header.Button|null} [hintButton=null]
     * @returns {Promise}
     */
    async open(hintButton=null) {
        let me     = this,
            button = hintButton || me.owner,
            isHint = Boolean(hintButton);

        if (me.isDestroyed || me.isDestroying || !button || button.isDestroyed || Boolean(button.columnMenu) === isHint) {
            return
        }

        let commands = me.owner.getGridContainer()?.headerMenuInstance;

        if (commands?.invocation) {
            commands.unmount()
        }

        let serial = ++me.#openSerial;

        me.closeSiblingMenus();
        await me.trap((button.parent || button).promiseUpdate());

        if (me.isDestroyed || me.isDestroying || button.isDestroyed || Boolean(button.columnMenu) === isHint ||
            serial !== me.#openSerial) {
            return
        }

        if (!me.surface) {
            me.createSurface()
        }

        let retarget = !me.surface.hidden && me.hintTarget !== (isHint ? button : null);

        me.hintTarget = isHint ? button : null;

        me.surface.set({
            align: {axisLock: true, constrainTo: 'document.body', edgeAlign: 't0-b0', target: button.id},
            cls  : [isHint ? 'neo-grid-column-menu-hint' : 'neo-grid-column-menu'],
            width: isHint ? null : 320
        });

        me.surface.vdom['aria-label']       = `Filter ${button.text || button.dataField}`;
        me.surface.getItem('search').hidden = isHint;

        if (isHint) {
            me.valuePicker.hidden              = true;
            me.surface.getItem('clear').hidden = true;
            me.surface.getItem('status').set({hidden: false, html: 'Value filtering is off for this column.'})
        } else {
            me.refreshOptions()
        }

        me.surface.hidden = false;

        if (retarget) {
            me.surface.update()
        }

        await me.surface.promiseUpdate();

        if (!me.isDestroyed && serial === me.#openSerial && !me.surface.hidden) {
            let {surface} = me;

            if (retarget && surface.mounted && me.owner.windowId) {
                await surface.alignTo()
            }

            if (isHint) {
                button.focus()
            } else {
                Neo.main.DomAccess.focus({
                    id               : surface.getItem('search').getInputElId(),
                    unlessFocusWithin: surface.id,
                    windowId         : surface.windowId
                })
            }
        }
    }

    /**
     * @summary Opens the shared surface in hint mode.
     * @param {Neo.grid.header.Button} button
     * @returns {Promise}
     */
    openHint(button) {
        return this.open(button)
    }

    /**
     * @summary Projects selected zero-count values and contextual buckets, cancelling redundant queued recounts.
     */
    refreshOptions() {
        let me     = this,
            store  = me.#store,
            field  = me.owner.dataField,
            filter = store?.getFilter(field, 'header-picker'),
            buckets;

        me.#generation++;
        me.#queued = false;

        try {
            buckets = store ? store.getFilterValues(field, filter || null) : {refused: true, reason: 'incomplete-population'}
        } catch (error) {
            me.showRefusal('Unable to read values.');
            throw error
        }

        if (buckets.refused) {
            me.showRefusal(refusalMessages[buckets.reason] || 'Values cannot be counted for this data.');
            return
        }

        me.#refused = false;
        me.#values  = new Map();

        let records  = new Map(),
            selected = Array.isArray(filter?.value) ? filter.value : [];

        for (let bucket of buckets) {
            let key = me.getOptionKey(bucket.value);

            me.#values.set(key, bucket.value);
            records.set(key, {...bucket, key, label: me.formatValueLabel(bucket.value)})
        }

        for (let value of selected) {
            let key = me.getOptionKey(value);

            me.#values.set(key, value);

            if (!records.has(key)) {
                records.set(key, {count: 0, key, label: me.formatValueLabel(value), value})
            }
        }

        me.optionsStore.data = [...records.values()].sort((a, b) => me.compareOptions(a, b));

        me.valuePicker.set({
            hidden   : false,
            selection: selected.map(value => me.getOptionKey(value))
        });

        me.surface.getItem('status').hidden = true;

        let clear = me.surface.getItem('clear');

        clear.vdom['data-picker-scope'] = me.#keyPrefix;
        clear.hidden                    = !selected.length;
        clear.update()
    }

    /**
     * @summary Coalesces open-surface recounts and discards old-source or retired work.
     */
    scheduleRefresh() {
        let me = this;

        if (!me.surface || me.surface.hidden || me.hintTarget || me.#queued) {
            return
        }

        me.#queued = true;

        let generation = me.#generation;

        queueMicrotask(() => {
            if (generation !== me.#generation || me.isDestroyed || me.isDestroying) {
                return
            }

            me.#queued = false;

            if (!me.surface.hidden && !me.hintTarget) {
                me.refreshOptions()
            }
        })
    }

    /**
     * @summary Renders a visible refusal and disables value writes.
     * @param {String} message
     */
    showRefusal(message) {
        let me = this;

        me.#refused          = true;
        me.optionsStore.data = [];
        me.valuePicker.set({hidden: true, selection: []});
        me.surface.getItem('status').set({hidden: false, html: message});
        me.surface.getItem('clear').hidden = true
    }

    /**
     * @summary Returns a fresh listener config because Observable consumes its scope key. A batch's raw rows publish
     * only `rowsChange`, so the counts follow it too.
     * @returns {Object}
     */
    sourceListeners() {
        return {
            filter      : 'scheduleRefresh',
            load        : 'scheduleRefresh',
            mutate      : 'scheduleRefresh',
            recordChange: 'scheduleRefresh',
            rowsChange  : 'scheduleRefresh',
            scope       : this
        }
    }

    /**
     * @summary Keeps the outside-pointer listener bound only while the surface is mounted.
     * @param {Boolean} attach
     */
    syncOutsideListener(attach) {
        let me = this;

        if (attach && !me.#outsideOwner) {
            let owner = me.owner.app?.mainView;

            if (owner) {
                me.#outsideListener ||= [
                    {mousedown: me.onOutsidePointer, scope: me},
                    {touchstart: me.onOutsidePointer, scope: me}
                ];
                owner.addDomListeners(me.#outsideListener);
                me.#outsideOwner = owner
            }
        } else if (!attach && me.#outsideOwner) {
            me.#outsideOwner.removeDomListeners(me.#outsideListener);
            me.#outsideOwner = null
        }
    }

    /**
     * @summary Projects the header's filtered state into the trigger's glyph and label.
     */
    syncTrigger() {
        let me        = this,
            {trigger} = me;

        if (!trigger || trigger.isDestroyed) {
            return
        }

        trigger.vdom['aria-label'] = me.getTriggerLabel();
        trigger.text               = me.getTriggerGlyph();
        trigger.update()
    }
}

export default Neo.setupClass(Menu);
