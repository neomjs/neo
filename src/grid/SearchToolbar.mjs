import Button                from '../button/Base.mjs';
import Catalog               from '../localization/Catalog.mjs';
import Component             from '../component/Base.mjs';
import Container             from '../container/Base.mjs';
import SearchField           from '../form/field/Search.mjs';
import SearchFilter          from '../collection/SearchFilter.mjs';
import SearchToolbarMessages from './SearchToolbarMessages.mjs';
import Toolbar               from '../toolbar/Base.mjs';
import {isDescriptor}        from '../core/ConfigSymbols.mjs';

/**
 * @summary Projects a Store's shared record search and exposes the filters owned by grid controls.
 * Attaching or destroying a toolbar never changes the Store's query or resolved field list.
 * @class Neo.grid.SearchToolbar
 * @extends Neo.toolbar.Base
 */
class SearchToolbar extends Toolbar {
    /**
     * Canonical English defaults and translator context owned by `Neo.grid.SearchToolbar`.
     * Registered with `Neo.localization.Catalog` for level-6 fallback and manifest discovery.
     * @member {Object.<String, {context: String, default: String}>} i18n
     * @static
     */
    static i18n = SearchToolbarMessages

    /**
     * Maps Store search refusal reasons to their localization keys; subclasses can extend for custom refusal reasons.
     * @member {Object.<String, String>} refusalMessageKeys
     * @static
     */
    static refusalMessageKeys = {
        'remote-projection': 'neo.grid.searchToolbar.refusal.remoteProjection',
        'unknown-field'    : 'neo.grid.searchToolbar.refusal.unknownField',
        'unsupported-field': 'neo.grid.searchToolbar.refusal.unsupportedField',
        'tree-population'  : 'neo.grid.searchToolbar.refusal.treePopulation'
    }

    static config = {
        /**
         * @member {String} className='Neo.grid.SearchToolbar'
         * @protected
         */
        className: 'Neo.grid.SearchToolbar',
        /**
         * @member {String} ntype='grid-search-toolbar'
         * @protected
         */
        ntype: 'grid-search-toolbar',
        /**
         * @member {String[]} baseCls=['neo-grid-search-toolbar','neo-toolbar']
         * @protected
         */
        baseCls: ['neo-grid-search-toolbar', 'neo-toolbar'],
        /**
         * Optional text conversions for declared Model fields. Stored with the search on an explicit write.
         * @member {Object|null} fieldText_=null
         * @reactive
         */
        fieldText_: {[isDescriptor]: true, clone: 'none', value: null},
        /**
         * @member {Neo.grid.Container|null} gridContainer_=null
         * @reactive
         */
        gridContainer_: null,
        /**
         * One wrapping row: the filter summary sits beside the search controls, so the first filter does not
         * push the grid, or an open header menu, down. It wraps below them only when the row is too narrow.
         * @member {Object} layout={ntype:'hbox',align:'center',wrap:'wrap',gap:'8px'}
         * @reactive
         */
        layout: {ntype: 'hbox', align: 'center', wrap: 'wrap', gap: '8px'},
        /**
         * Participates in its owning locale provider's `Set<Component>` registry so live locale
         * and catalog updates refresh child controls, open scope menus, and filter chips in place.
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * @member {Neo.data.Store|null} store_=null
         * @reactive
         */
        store_: null
    }

    /**
     * @member {String|null} refusal=null
     * @protected
     */
    refusal = null
    /**
     * Active summary chip and notice instances keyed by stable filter/notice identity for in-place reconciliation.
     * @member {Map.<Object|String, Neo.component.Base>} #summaryEntries
     * @private
     */
    #summaryEntries = new Map()
    /**
     * @member {Boolean} syncing=false
     * @protected
     */
    syncing = false

    /**
     * @summary Builds native controls once; `onConstructed` projects localized strings and subsequent Store and locale changes update in place.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.items = [{
            module: Toolbar,
            flex  : '1 1 24rem',
            cls   : ['neo-grid-search-controls'],
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap', gap: '8px'},
            items : [{
                module              : SearchField,
                reference           : 'query',
                flex                : '1 1 12rem',
                clearToOriginalValue: false,
                listeners           : {change: data => me.onSearchChange(data)}
            }, {
                module      : Button,
                reference   : 'scope',
                ui          : 'ghost',
                iconCls     : 'fa-solid fa-angle-down',
                iconPosition: 'end',
                handler     : () => me.updateScopeMenu(),
                menu        : {cls: ['neo-grid-search-scope-menu'], role: 'listbox', itemRole: 'option', items: []},
                vdom        : {'aria-haspopup': 'listbox'}
            }, {
                module   : Button,
                reference: 'case',
                ui       : 'ghost',
                handler  : () => me.writeSearch({caseSensitive: !me.getSearchFilter()?.caseSensitive})
            }]
        }, {
            module   : Container,
            reference: 'summary',
            cls      : ['neo-grid-filter-summary'],
            flex     : '0 1 auto',
            layout   : {ntype: 'hbox', align: 'center', wrap: 'wrap', gap: '4px'},
            items    : [{
                module   : Container,
                reference: 'entries',
                cls      : ['neo-grid-filter-entries'],
                flex     : '0 1 auto',
                layout   : {ntype: 'hbox', align: 'center', wrap: 'wrap', gap: '4px'},
                items    : []
            }, {
                module   : Button,
                reference: 'clear',
                cls      : ['neo-grid-filter-clear'],
                ui       : 'ghost',
                handler  : () => me.clearFilters()
            }]
        }]
    }

    /**
     * @summary Moves observation to the new Store without retiring the old Store's intent.
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me = this;

        if (me.isConstructed) {
            me.bindStore(value, oldValue);
            me.refusal = null;
            me.syncFromStore()
        }
    }

    /**
     * @summary Binds filter/load notifications; Observable consumes the listener object, so each call gets its own.
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     */
    bindStore(value, oldValue) {
        let me        = this,
            listeners = {filter: me.syncFromStore, load: me.syncFromStore, scope: me};

        oldValue?.un({...listeners});
        value?.on({...listeners})
    }

    /**
     * @summary Clears only the three grid UI roles; application and future roles remain intact.
     */
    clearFilters() {
        let me = this;

        if (me.store) {
            me.store.filters = me.store.filters.filter(filter => !me.isOwnedFilter(filter))
        }

        me.refusal = null;
        me.syncFromStore()
    }

    /**
     * @summary Releases observation and child controls; the borrowed Store and its search remain alive.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.#summaryEntries.clear();
        me.bindStore(null, me.store);
        super.destroy(...args)
    }

    /**
     * @summary Names fields through this grid's captions.
     * @param {String} name
     * @returns {String}
     */
    getFieldLabel(name) {
        let me     = this,
            column = me.gridContainer?.columns?.items?.find(column => column.dataField === name);

        return column
            ? column.text || me.t('neo.grid.searchToolbar.scope.unnamedColumn')
            : me.t('neo.grid.searchToolbar.scope.recordField', {field: name})
    }

    /**
     * @summary Identifies one matching choice without rewriting the stored list.
     * @param {String[]} [fields=this.getSearchFields()]
     * @returns {String|null}
     */
    getScopeKey(fields=this.getSearchFields()) {
        let me      = this,
            matches = scope => {
                let resolved = me.resolveScope(scope);
                return fields.length === resolved.length && fields.every(name => resolved.includes(name))
            };

        if (!fields.length) {
            return null
        }

        if (me.gridContainer && matches('columns')) {
            return 'columns'
        }

        if (matches('all')) {
            return 'all'
        }

        return fields.length === 1 ? `field:${fields[0]}` : null
    }

    /**
     * @summary Describes the stored list using its matching choice or field count.
     * @param {String[]} [fields=this.getSearchFields()]
     * @returns {String}
     */
    getScopeLabel(fields=this.getSearchFields()) {
        let me  = this,
            key = me.getScopeKey(fields);

        if (!fields.length) {
            return me.t('neo.grid.searchToolbar.scope.none')
        }

        if (key === 'columns') {
            return me.t('neo.grid.searchToolbar.scope.columns')
        }

        if (key === 'all') {
            return me.t('neo.grid.searchToolbar.scope.all')
        }

        return fields.length === 1
            ? me.getFieldLabel(fields[0])
            : me.t('neo.grid.searchToolbar.scope.selected', {count: fields.length})
    }

    /**
     * @summary Reads the stored scope; a new grid search starts with its declared columns, including locked ones.
     * @returns {String[]}
     */
    getSearchFields() {
        let me = this;

        return me.getSearchFilter()?.fields ?? me.resolveScope(me.gridContainer ? 'columns' : 'all')
    }

    /**
     * @summary Returns the one columnless search contribution, independent of either grid's columns.
     * @returns {Neo.collection.SearchFilter|null}
     */
    getSearchFilter() {
        return this.store?.getFilter(null, 'grid-search') || null
    }

    /**
     * @summary Enumerates the admitted UI roles instead of treating every named role as ours.
     * @param {Object} filter
     * @returns {Boolean}
     */
    isOwnedFilter(filter) {
        return ['header-inline', 'header-picker', 'grid-search'].includes(filter.ownerRole)
    }

    /**
     * @summary Subscribes after child controls exist and projects without creating a search contribution.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.syncLocalizedChrome();
        me.bindStore(me.store);
        me.syncFromStore()
    }

    /**
     * @summary Updates localized reactive child configs, filter chips, notices, and any initialized scope menu on locale updates.
     * @param {Object} payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);
        this.refreshLocalizedUi()
    }

    /**
     * @summary Writes user input only; Store projection must not become a second user edit.
     * @param {Object} data
     * @param {*}      data.value
     */
    onSearchChange({value}) {
        if (!this.syncing) {
            this.writeSearch({value})
        }
    }

    /**
     * @summary Reconciles summary filter chips and notices in place by stable identity so focused chip DOM nodes survive updates.
     * @param {Neo.container.Base} holder
     * @param {Object[]}           specs
     * @protected
     */
    reconcileSummaryEntries(holder, specs) {
        let entryMap         = this.#summaryEntries,
            desiredKeys      = new Set(specs.map(spec => spec.key)),
            structuralChange = false;

        for (let [key, existing] of [...entryMap.entries()]) {
            let spec = desiredKeys.has(key) ? specs.find(candidate => candidate.key === key) : null;

            if (!spec || existing.isDestroyed || !(existing instanceof spec.module)) {
                entryMap.delete(key);

                if (!existing.isDestroyed) {
                    holder.remove(existing, true, true);
                    structuralChange = true
                }
            }
        }

        for (let i = 0, len = specs.length; i < len; i++) {
            let spec  = specs[i],
                entry = entryMap.get(spec.key);

            if (entry && !entry.isDestroyed && entry instanceof spec.module) {
                entry.set(spec.updates);

                let currentIndex = holder.items.indexOf(entry);

                if (currentIndex !== -1 && currentIndex !== i) {
                    holder.moveTo(currentIndex, i);
                    structuralChange = true
                }
            } else {
                entry = holder.insert(i, spec.config, true);
                entryMap.set(spec.key, entry);
                structuralChange = true
            }
        }

        if (structuralChange) {
            holder.updateDepth = -1;
            holder.update()
        }
    }

    /**
     * @summary Re-resolves all localized chrome, filter summaries, and initialized scope menu items in place.
     * @protected
     */
    refreshLocalizedUi() {
        let me = this;

        if (!me.isConstructed || me.isDestroying || me.isDestroyed) {
            return
        }

        me.syncLocalizedChrome();
        me.syncFromStore();

        if (me.getItem('scope')?.menuList) {
            me.updateScopeMenu()
        }
    }

    /**
     * @summary Removes one owned contribution by identity, never another role on the same property.
     * @param {Object} filter
     */
    removeFilter(filter) {
        let me = this;

        if (me.store && me.isOwnedFilter(filter)) {
            me.store.filters = me.store.filters.filter(item => item !== filter)
        }
    }

    /**
     * @summary Resolves a user-chosen scope, including locked columns, without using viewport visibility.
     * @param {String} scope 'all', 'columns', or a Model field name
     * @returns {String[]}
     */
    resolveScope(scope) {
        let me      = this,
            {store} = me,
            hooks   = me.getSearchFilter()?.fieldText ?? me.fieldText;

        if (!store?.model) {
            return []
        }

        if (scope !== 'all' && scope !== 'columns') {
            return [scope]
        }

        let names = scope === 'all'
            ? [...store.model.fieldsMap.keys()]
            : (me.gridContainer?.columns?.items || []).map(column => column.dataField);

        return [...new Set(names)].filter(name =>
            name && store.model.getField(name) && !store.getSearchRefusal([name], hooks)
        )
    }

    /**
     * @summary Projects shared settings and every effective predicate without rebuilding the input or losing chip focus.
     */
    syncFromStore() {
        let me    = this,
            query = me.getItem('query');

        if (!(query instanceof SearchField) || me.isDestroying || me.isDestroyed) {
            return
        }

        let filter    = me.getSearchFilter(),
            fields    = me.getSearchFields(),
            filters   = me.store?.filters || [],
            effective = filters.filter(item => item.effective),
            specs     = [];

        me.syncing = true;

        try {
            let hasHeaders = effective.some(item => ['header-inline', 'header-picker'].includes(item.ownerRole));

            query.set({disabled: !me.store, value: filter?.value ?? ''});
            me.getItem('case').set({disabled: !me.store, pressed: filter?.caseSensitive === true});
            me.getItem('scope').set({disabled: !me.store, text: me.getScopeLabel(fields)});
            me.getItem('clear').set({disabled: !hasHeaders, hidden: !hasHeaders})
        } finally {
            me.syncing = false
        }

        for (let item of effective) {
            if (item.ownerRole === 'grid-search') {
                continue
            }

            let name = me.gridContainer?.columns?.items?.find(column => column.dataField === item.property)?.text || item.property;

            if (me.isOwnedFilter(item)) {
                let text      = me.t('neo.grid.searchToolbar.chip.label', {column: name, value: String(item.value)}),
                    ariaLabel = me.t('neo.grid.searchToolbar.chip.remove', {column: name});

                specs.push({
                    key    : item,
                    module : Button,
                    updates: {ariaLabel, text},
                    config : {
                        module      : Button,
                        ui          : 'ghost',
                        text,
                        ariaLabel,
                        iconCls     : 'fa-solid fa-xmark',
                        iconPosition: 'end',
                        handler     : () => me.removeFilter(item)
                    }
                })
            } else {
                let text = !item.filterBy && name
                    ? me.t('neo.grid.searchToolbar.restrictionField', {column: name})
                    : me.t('neo.grid.searchToolbar.restriction');

                specs.push({
                    key    : item,
                    module : Component,
                    updates: {text},
                    config : {module: Component, text}
                })
            }
        }

        if (!fields.length) {
            let text = me.t('neo.grid.searchToolbar.status.noSearchableField');

            specs.push({
                key    : 'notice:no-searchable-field',
                module : Component,
                updates: {text},
                config : {module: Component, text}
            })
        }

        if (filter?.disabled) {
            let text = me.t('neo.grid.searchToolbar.status.disabled');

            specs.push({
                key    : 'notice:disabled',
                module : Component,
                updates: {text},
                config : {module: Component, text}
            })
        }

        if (filter && !filter.effective && !filter.disabled && fields.length && String(filter.value ?? '').length) {
            let text = me.t('neo.grid.searchToolbar.status.enterTerm');

            specs.push({
                key    : 'notice:enter-term',
                module : Component,
                updates: {text},
                config : {module: Component, text}
            })
        }

        if (me.refusal) {
            let text = me.t(me.constructor.refusalMessageKeys[me.refusal] || 'neo.grid.searchToolbar.refusal.unavailable');

            specs.push({
                key    : 'notice:refusal',
                module : Component,
                updates: {text},
                config : {module: Component, text}
            })
        }

        let summary = me.getItem('summary'),
            holder  = me.getItem('entries');

        me.reconcileSummaryEntries(holder, specs);
        summary.hidden = !specs.length
    }

    /**
     * @summary Updates reactive configs and accessible names on child controls without rebuilding `SearchField` or dropping state.
     * @protected
     */
    syncLocalizedChrome() {
        let me    = this,
            query = me.getItem('query');

        if (!(query instanceof SearchField) || me.isDestroying || me.isDestroyed) {
            return
        }

        let queryLabel       = me.t('neo.grid.searchToolbar.query.label'),
            queryPlaceholder = me.t('neo.grid.searchToolbar.query.placeholder'),
            caseLabel        = me.t('neo.grid.searchToolbar.case.label'),
            caseTooltip      = me.t('neo.grid.searchToolbar.case.tooltip'),
            clearLabel       = me.t('neo.grid.searchToolbar.clear'),
            caseButton       = me.getItem('case'),
            clearButton      = me.getItem('clear');

        query.set({labelText: queryLabel, placeholderText: queryPlaceholder});

        if (query.getInputEl()?.['aria-label'] !== queryLabel) {
            query.changeInputElKey('aria-label', queryLabel)
        }

        caseButton.set({ariaLabel: caseTooltip, text: caseLabel, tooltip: caseTooltip});
        clearButton.text = clearLabel
    }

    /**
     * @summary Refreshes the already-owned menu when opened or localized, so changed columns never silently rewrite search.
     */
    updateScopeMenu() {
        let me      = this,
            button  = me.getItem('scope'),
            fields  = me.getSearchFields(),
            columns = me.gridContainer?.columns?.items || [],
            hooks   = me.getSearchFilter()?.fieldText ?? me.fieldText,
            active  = me.getScopeKey(fields),
            choice  = (id, text, resolveFields) => ({
                id,
                text,
                iconCls: active === id ? 'fa-solid fa-check' : '',
                handler: () => me.writeSearch({fields: resolveFields()})
            }),
            items   = [
                choice('columns', me.t('neo.grid.searchToolbar.scope.columns'), () => me.resolveScope('columns')),
                choice('all', me.t('neo.grid.searchToolbar.scope.all'), () => me.resolveScope('all')),
                {text: me.t('neo.grid.searchToolbar.scope.allHint'), disabled: true},
                {separator: true}
            ],
            seen    = new Set();

        for (let column of columns) {
            let name = column.dataField;

            if (name && !seen.has(name)) {
                seen.add(name);

                let label = me.getFieldLabel(name),
                    item  = choice(`field:${name}`, label, () => [name]);

                if (me.store?.getSearchRefusal([name], hooks)) {
                    item.text     = me.t('neo.grid.searchToolbar.scope.notSearchable', {column: label});
                    item.disabled = true
                }

                items.push(item)
            }
        }

        let separator    = me.t('neo.grid.searchToolbar.scope.fieldSeparator'),
            activeFields = fields.map(name => me.getFieldLabel(name)).join(separator) || me.t('neo.grid.searchToolbar.scope.searchingNone');

        items.push(
            {separator: true},
            {text: me.t('neo.grid.searchToolbar.scope.searching', {fields: activeFields}), disabled: true}
        );

        let applyItems = menu => {
            if (!button.isDestroyed && menu && !menu.isDestroyed) {
                menu.changeVdomRootKey('aria-labelledby', button.id);
                menu.align = {edgeAlign: 't0-b0', target: button.id, constrainTo: me.gridContainer?.id || 'document.body'};
                menu.selectionModel.deselectAll(true);
                menu.items = items;

                let selected = items.find(item => item.iconCls);

                if (selected) {
                    menu.selectionModel.select(menu.store.get(selected.id))
                }
            }
        };

        // Button owns this menu and its teardown; keep that instance instead of resetting its menu config.
        if (button.menuList) {
            applyItems(button.menuList)
        } else {
            button.menuListReady?.then(() => applyItems(button.menuList))
        }
    }

    /**
     * @summary Validates and writes one shared search, preserving application-owned disabled state and unrelated filters.
     * @param {Object} changes Query value, case sensitivity or an explicitly resolved fields list
     * @returns {Object} Written or refused result
     */
    writeSearch(changes) {
        let me      = this,
            {store} = me,
            filter  = me.getSearchFilter();

        if (!store) {
            return {status: 'refused', reason: 'store-unavailable'}
        }

        let fields    = changes.fields ?? me.getSearchFields().filter(name => store.model?.getField(name)),
            fieldText = filter?.fieldText ?? me.fieldText,
            reason    = store.getSearchRefusal(fields, fieldText);

        me.refusal = reason;

        if (reason) {
            me.syncFromStore();
            return {status: 'refused', reason}
        }

        let settings = {fields, fieldText, ...changes};

        settings.fields = fields;

        if (filter) {
            filter.set(settings)
        } else {
            store.filters = [...(store.filters || []), {
                module   : SearchFilter,
                ownerRole: 'grid-search',
                property : null,
                value    : '',
                ...settings
            }]
        }

        me.syncFromStore();
        return {status: 'written'}
    }
}

Catalog.registerDefaults(SearchToolbar.i18n, 'Neo.grid.SearchToolbar');

export default Neo.setupClass(SearchToolbar);
