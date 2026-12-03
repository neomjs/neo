import Button         from '../button/Base.mjs';
import Catalog        from '../localization/Catalog.mjs';
import Component      from '../component/Base.mjs';
import Container      from '../container/Base.mjs';
import SearchField    from '../form/field/Search.mjs';
import SearchFilter   from '../collection/SearchFilter.mjs';
import Toolbar        from '../toolbar/Base.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

const refusalMessageKeys = {
    'remote-projection': 'neo.grid.searchToolbar.refusal.remoteProjection',
    'unknown-field'    : 'neo.grid.searchToolbar.refusal.unknownField',
    'unsupported-field': 'neo.grid.searchToolbar.refusal.unsupportedField',
    'tree-population'  : 'neo.grid.searchToolbar.refusal.treePopulation'
};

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
    static i18n = {
        'neo.grid.searchToolbar.case.label': {
            context: 'Short visible glyph or abbreviation on the case-sensitive search toggle button (overridable for non-Latin scripts)',
            default: 'Aa'
        },
        'neo.grid.searchToolbar.case.tooltip': {
            context: 'Tooltip and accessible name for the case-sensitive search toggle button',
            default: 'Match case'
        },
        'neo.grid.searchToolbar.chip.label': {
            context: 'Visible text on an active column filter chip in the toolbar summary',
            default: '{column}: {value}'
        },
        'neo.grid.searchToolbar.chip.remove': {
            context: 'Accessible name for a filter chip button that removes the column filter when activated',
            default: 'Remove {column} filter'
        },
        'neo.grid.searchToolbar.clear': {
            context: 'Button label that clears all grid-owned search and column header filters',
            default: 'Clear filters'
        },
        'neo.grid.searchToolbar.query.label': {
            context: 'Field label and accessible input name for the grid record search field',
            default: 'Search records'
        },
        'neo.grid.searchToolbar.query.placeholder': {
            context: 'Placeholder text inside the grid record search input',
            default: 'Search records'
        },
        'neo.grid.searchToolbar.refusal.remoteProjection': {
            context: 'Refusal notice shown when client-side search is attempted on a remotely projected Store',
            default: 'Search needs all records loaded locally'
        },
        'neo.grid.searchToolbar.refusal.treePopulation': {
            context: 'Refusal notice shown when search is unavailable for tree-structured Store data',
            default: 'Search is unavailable for tree data'
        },
        'neo.grid.searchToolbar.refusal.unavailable': {
            context: 'Generic fallback refusal notice when search cannot run on the current Store records',
            default: 'Search is unavailable for these records'
        },
        'neo.grid.searchToolbar.refusal.unknownField': {
            context: 'Refusal notice shown when a selected search field no longer exists on the Store model',
            default: 'The selected search field is no longer available'
        },
        'neo.grid.searchToolbar.refusal.unsupportedField': {
            context: 'Refusal notice shown when a selected column field cannot be searched without a text converter',
            default: 'The selected column cannot be searched'
        },
        'neo.grid.searchToolbar.restriction': {
            context: 'Notice indicating an application-owned callback filter that cannot be cleared by the toolbar',
            default: 'Application restriction'
        },
        'neo.grid.searchToolbar.restrictionField': {
            context: 'Notice indicating an application-owned property filter on a specific column or field',
            default: 'Application restriction: {column}'
        },
        'neo.grid.searchToolbar.scope.all': {
            context: 'Scope option expanding search across every searchable Store model field',
            default: 'All record fields'
        },
        'neo.grid.searchToolbar.scope.allHint': {
            context: 'Disabled explanatory helper item in the scope menu beneath All record fields',
            default: 'All record fields includes values outside this grid'
        },
        'neo.grid.searchToolbar.scope.columns': {
            context: 'Scope option limiting search to the grid\'s visible and locked columns',
            default: 'Grid columns'
        },
        'neo.grid.searchToolbar.scope.none': {
            context: 'Scope button caption when no model fields are searchable',
            default: 'No search fields'
        },
        'neo.grid.searchToolbar.scope.notSearchable': {
            context: 'Disabled scope menu item for a column whose field cannot be searched',
            default: '{column} (not searchable)'
        },
        'neo.grid.searchToolbar.scope.recordField': {
            context: 'Fallback caption for a searchable Store model field that has no matching grid column',
            default: 'Record field: {field}'
        },
        'neo.grid.searchToolbar.scope.searching': {
            context: 'Disabled footer row in the scope menu summarizing the currently searched fields',
            default: 'Searching: {fields}'
        },
        'neo.grid.searchToolbar.scope.searchingNone': {
            context: 'Placeholder substituted into {fields} in the scope menu footer when no fields are active',
            default: 'none'
        },
        'neo.grid.searchToolbar.scope.selected': {
            context: 'Scope button caption when multiple custom fields are active',
            default: 'Selected fields ({count})'
        },
        'neo.grid.searchToolbar.scope.unnamedColumn': {
            context: 'Fallback caption for a grid column with an empty header text',
            default: 'Unnamed column'
        },
        'neo.grid.searchToolbar.status.disabled': {
            context: 'Status notice shown when the application disables the grid-search filter',
            default: 'Search is disabled by the application'
        },
        'neo.grid.searchToolbar.status.enterTerm': {
            context: 'Status notice shown when the search input contains only whitespace',
            default: 'Enter a search term'
        },
        'neo.grid.searchToolbar.status.noSearchableField': {
            context: 'Status notice shown when the active search scope has zero searchable fields',
            default: 'No field is searchable'
        }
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
     * Last locale provider bound to this toolbar, used to refresh localized UI on dynamic adoption or reparenting.
     * @member {Neo.localization.Provider|null} #boundLocaleProvider=null
     * @private
     */
    #boundLocaleProvider = null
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
     * @member {String|null} refusal=null
     * @protected
     */
    refusal = null

    /**
     * @summary Builds native controls once; subsequent Store and locale changes update their values in place.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        const me               = this,
              queryLabel       = me.t('neo.grid.searchToolbar.query.label'),
              queryPlaceholder = me.t('neo.grid.searchToolbar.query.placeholder'),
              caseLabel        = me.t('neo.grid.searchToolbar.case.label'),
              caseTooltip      = me.t('neo.grid.searchToolbar.case.tooltip'),
              clearLabel       = me.t('neo.grid.searchToolbar.clear'),
              columnsLabel     = me.t('neo.grid.searchToolbar.scope.columns');

        me.items = [{
            module: Toolbar,
            flex  : '1 1 24rem',
            cls   : ['neo-grid-search-controls'],
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap', gap: '8px'},
            items : [{
                module              : SearchField,
                reference           : 'query',
                flex                : '1 1 12rem',
                labelText           : queryLabel,
                placeholderText     : queryPlaceholder,
                clearToOriginalValue: false,
                listeners           : {change: data => me.onSearchChange(data)}
            }, {
                module      : Button,
                reference   : 'scope',
                text        : columnsLabel,
                ui          : 'ghost',
                iconCls     : 'fa-solid fa-angle-down',
                iconPosition: 'end',
                handler     : () => me.updateScopeMenu(),
                menu        : {cls: ['neo-grid-search-scope-menu'], items: []}
            }, {
                module   : Button,
                reference: 'case',
                text     : caseLabel,
                ui       : 'ghost',
                tooltip  : caseTooltip,
                ariaLabel: caseTooltip,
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
                text     : clearLabel,
                ui       : 'ghost',
                handler  : () => me.clearFilters()
            }]
        }]
    }

    /**
     * @summary Subscribes after child controls exist and projects without creating a search contribution.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        const me = this;

        me.#boundLocaleProvider = me.getLocaleProvider();
        me.syncLocalizedChrome();
        me.bindStore(me.store);
        me.syncFromStore()
    }

    /**
     * @summary Moves observation to the new Store without retiring the old Store's intent.
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        if (this.isConstructed) {
            this.bindStore(value, oldValue);
            this.refusal = null;
            this.syncFromStore()
        }
    }

    /**
     * @summary Binds filter/load notifications; Observable consumes the listener object, so each call gets its own.
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     */
    bindStore(value, oldValue) {
        const listeners = {filter: this.syncFromStore, load: this.syncFromStore, scope: this};
        oldValue?.un({...listeners});
        value?.on({...listeners})
    }

    /**
     * @summary Returns the one columnless search contribution, independent of either grid's columns.
     * @returns {Neo.collection.SearchFilter|null}
     */
    getSearchFilter() {
        return this.store?.getFilter(null, 'grid-search') || null
    }

    /**
     * @summary Reads the stored scope; a new grid search starts with its declared columns, including locked ones.
     * @returns {String[]}
     */
    getSearchFields() {
        return this.getSearchFilter()?.fields ?? this.resolveScope(this.gridContainer ? 'columns' : 'all')
    }

    /**
     * @summary Names fields through this grid's captions.
     * @param {String} name
     * @returns {String}
     */
    getFieldLabel(name) {
        const me     = this,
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
        const matches = scope => {
            const resolved = this.resolveScope(scope);
            return fields.length === resolved.length && fields.every(name => resolved.includes(name))
        };
        if (!fields.length) return null;
        if (this.gridContainer && matches('columns')) return 'columns';
        if (matches('all')) return 'all';
        return fields.length === 1 ? `field:${fields[0]}` : null
    }

    /**
     * @summary Describes the stored list using its matching choice or field count.
     * @param {String[]} [fields=this.getSearchFields()]
     * @returns {String}
     */
    getScopeLabel(fields=this.getSearchFields()) {
        const me  = this,
              key = me.getScopeKey(fields);

        if (!fields.length) return me.t('neo.grid.searchToolbar.scope.none');
        if (key === 'columns') return me.t('neo.grid.searchToolbar.scope.columns');
        if (key === 'all') return me.t('neo.grid.searchToolbar.scope.all');
        return fields.length === 1
            ? me.getFieldLabel(fields[0])
            : me.t('neo.grid.searchToolbar.scope.selected', {count: fields.length})
    }

    /**
     * @summary Resolves a user-chosen scope, including locked columns, without using viewport visibility.
     * @param {String} scope 'all', 'columns', or a Model field name
     * @returns {String[]}
     */
    resolveScope(scope) {
        const me    = this, store = me.store,
              hooks = me.getSearchFilter()?.fieldText ?? me.fieldText;
        if (!store?.model) return [];
        if (scope !== 'all' && scope !== 'columns') return [scope];
        const names = scope === 'all' ? [...store.model.fieldsMap.keys()] : scope === 'columns' ?
            (me.gridContainer?.columns?.items || []).map(column => column.dataField) : [scope];
        return [...new Set(names)].filter(name => name && store.model.getField(name) &&
            !store.getSearchRefusal([name], hooks))
    }

    /**
     * @summary Refreshes the already-owned menu when opened or localized, so changed columns never silently rewrite search.
     */
    updateScopeMenu() {
        const me      = this,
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

        for (const column of columns) {
            const name = column.dataField;

            if (name && !seen.has(name)) {
                seen.add(name);

                const label = me.getFieldLabel(name),
                      item  = choice(`field:${name}`, label, () => [name]);

                if (me.store?.getSearchRefusal([name], hooks)) {
                    item.text     = me.t('neo.grid.searchToolbar.scope.notSearchable', {column: label});
                    item.disabled = true
                }

                items.push(item)
            }
        }

        const activeFields = fields.map(name => me.getFieldLabel(name)).join(', ') || me.t('neo.grid.searchToolbar.scope.searchingNone');

        items.push(
            {separator: true},
            {text: me.t('neo.grid.searchToolbar.scope.searching', {fields: activeFields}), disabled: true}
        );

        const applyItems = menu => {
            if (!button.isDestroyed && menu && !menu.isDestroyed) {
                menu.align = {edgeAlign: 't0-b0', target: button.id, constrainTo: me.gridContainer?.id || 'document.body'};
                menu.selectionModel.deselectAll(true);
                menu.items = items;

                const selected = items.find(item => item.iconCls);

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
     * @summary Writes user input only; Store projection must not become a second user edit.
     * @param {Object} data
     * @param {*}      data.value
     */
    onSearchChange({value}) {
        if (!this.syncing) this.writeSearch({value})
    }

    /**
     * @summary Validates and writes one shared search, preserving application-owned disabled state and unrelated filters.
     * @param {Object} changes Query value, case sensitivity or an explicitly resolved fields list
     * @returns {Object} Written or refused result
     */
    writeSearch(changes) {
        const me = this, store = me.store, filter = me.getSearchFilter();
        if (!store) return {status: 'refused', reason: 'store-unavailable'};
        const fields    = changes.fields ?? me.getSearchFields().filter(name => store.model?.getField(name)),
              fieldText = filter?.fieldText ?? me.fieldText,
              reason    = store.getSearchRefusal(fields, fieldText);
        me.refusal = reason;
        if (reason) {
            me.syncFromStore();
            return {status: 'refused', reason}
        }
        const settings = {fields, fieldText, ...changes};
        settings.fields = fields;
        if (filter) {
            filter.set(settings)
        } else {
            store.filters = [...(store.filters || []), {
                module: SearchFilter, ownerRole: 'grid-search', property: null, value: '', ...settings
            }]
        }
        me.syncFromStore();
        return {status: 'written'}
    }

    /**
     * @summary Clears only the three grid UI roles; application and future roles remain intact.
     */
    clearFilters() {
        if (this.store) this.store.filters = this.store.filters.filter(filter => !this.isOwnedFilter(filter));
        this.refusal = null;
        this.syncFromStore()
    }

    /**
     * @summary Removes one owned contribution by identity, never another role on the same property.
     * @param {Object} filter
     */
    removeFilter(filter) {
        if (this.store && this.isOwnedFilter(filter)) {
            this.store.filters = this.store.filters.filter(item => item !== filter)
        }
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
     * @summary Updates localized reactive child configs, filter chips, notices, and any initialized scope menu on locale updates.
     * @param {Object} payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);
        this.refreshLocalizedUi()
    }

    /**
     * @summary Re-resolves all localized chrome, filter summaries, and initialized scope menu items in place.
     * @protected
     */
    refreshLocalizedUi() {
        const me = this;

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
     * @summary Reconciles summary filter chips and notices in place by stable identity so focused chip DOM nodes survive updates.
     * @param {Neo.container.Base} holder
     * @param {Object[]}           specs
     * @protected
     */
    reconcileSummaryEntries(holder, specs) {
        const entryMap    = this.#summaryEntries,
              desiredKeys = new Set(specs.map(spec => spec.key));

        let structuralChange = false;

        for (const [key, existing] of [...entryMap.entries()]) {
            const spec = desiredKeys.has(key) ? specs.find(candidate => candidate.key === key) : null;

            if (!spec || existing.isDestroyed || !(existing instanceof spec.module)) {
                entryMap.delete(key);

                if (!existing.isDestroyed) {
                    holder.remove(existing, true, true);
                    structuralChange = true
                }
            }
        }

        for (let i = 0, len = specs.length; i < len; i++) {
            const spec  = specs[i];
            let   entry = entryMap.get(spec.key);

            if (entry && !entry.isDestroyed && entry instanceof spec.module) {
                entry.set(spec.updates);

                const currentIndex = holder.items.indexOf(entry);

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
     * @summary Updates reactive configs and accessible names on child controls without rebuilding `SearchField` or dropping state.
     * @protected
     */
    syncLocalizedChrome() {
        const me    = this,
              query = me.getItem('query');

        if (!(query instanceof SearchField) || me.isDestroying || me.isDestroyed) {
            return
        }

        const queryLabel         = me.t('neo.grid.searchToolbar.query.label'),
              queryPlaceholder   = me.t('neo.grid.searchToolbar.query.placeholder'),
              caseLabel          = me.t('neo.grid.searchToolbar.case.label'),
              caseTooltip        = me.t('neo.grid.searchToolbar.case.tooltip'),
              clearLabel         = me.t('neo.grid.searchToolbar.clear'),
              caseButton         = me.getItem('case'),
              clearButton        = me.getItem('clear'),
              currentTooltip     = caseButton.tooltip,
              currentTooltipText = typeof currentTooltip === 'string' ? currentTooltip : currentTooltip?.text,
              caseUpdates        = {ariaLabel: caseTooltip, text: caseLabel};

        query.set({labelText: queryLabel, placeholderText: queryPlaceholder});

        if (query.getInputEl()?.['aria-label'] !== queryLabel) {
            query.changeInputElKey('aria-label', queryLabel)
        }

        if (currentTooltipText !== caseTooltip) {
            if (currentTooltip?.ownInstance) {
                currentTooltip.text = caseTooltip
            } else {
                caseUpdates.tooltip = Neo.isObject(currentTooltip) && !currentTooltip.isShared
                    ? {...currentTooltip, text: caseTooltip}
                    : caseTooltip
            }
        }

        caseButton.set(caseUpdates);
        clearButton.text = clearLabel
    }

    /**
     * @summary Refreshes localized UI when this toolbar is dynamically adopted into a container with a different locale provider.
     * @param {Boolean} [cascade=false]
     * @protected
     */
    syncLocaleRegistration(cascade=false) {
        super.syncLocaleRegistration(cascade);

        const me       = this,
              provider = me.getLocaleProvider();

        if (provider !== me.#boundLocaleProvider) {
            me.#boundLocaleProvider = provider;
            me.refreshLocalizedUi()
        }
    }

    /**
     * @summary Projects shared settings and every effective predicate without rebuilding the input or losing chip focus.
     */
    syncFromStore() {
        const me    = this,
              query = me.getItem('query');

        if (!(query instanceof SearchField) || me.isDestroying || me.isDestroyed) return;

        const filter    = me.getSearchFilter(),
              fields    = me.getSearchFields(),
              filters   = me.store?.filters || [],
              effective = filters.filter(item => item.effective),
              specs     = [];

        me.syncing = true;
        try {
            query.set({value: filter?.value ?? '', disabled: !me.store});
            me.getItem('case').set({pressed: filter?.caseSensitive === true, disabled: !me.store});
            me.getItem('scope').set({text: me.getScopeLabel(fields), disabled: !me.store});
            const hasHeaders = effective.some(item => ['header-inline', 'header-picker'].includes(item.ownerRole));
            me.getItem('clear').set({hidden: !hasHeaders, disabled: !hasHeaders})
        } finally {
            me.syncing = false
        }

        for (const item of effective) {
            if (item.ownerRole === 'grid-search') continue;

            const name = me.gridContainer?.columns?.items?.find(column => column.dataField === item.property)?.text || item.property;

            if (me.isOwnedFilter(item)) {
                const text      = me.t('neo.grid.searchToolbar.chip.label', {column: name, value: String(item.value)}),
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
                const text = !item.filterBy && name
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
            const text = me.t('neo.grid.searchToolbar.status.noSearchableField');

            specs.push({
                key    : 'notice:no-searchable-field',
                module : Component,
                updates: {text},
                config : {module: Component, text}
            })
        }

        if (filter?.disabled) {
            const text = me.t('neo.grid.searchToolbar.status.disabled');

            specs.push({
                key    : 'notice:disabled',
                module : Component,
                updates: {text},
                config : {module: Component, text}
            })
        }

        if (filter && !filter.effective && !filter.disabled && fields.length && String(filter.value ?? '').length) {
            const text = me.t('neo.grid.searchToolbar.status.enterTerm');

            specs.push({
                key    : 'notice:enter-term',
                module : Component,
                updates: {text},
                config : {module: Component, text}
            })
        }

        if (me.refusal) {
            const text = me.t(refusalMessageKeys[me.refusal] || 'neo.grid.searchToolbar.refusal.unavailable');

            specs.push({
                key    : 'notice:refusal',
                module : Component,
                updates: {text},
                config : {module: Component, text}
            })
        }

        const summary = me.getItem('summary'),
              holder  = me.getItem('entries');

        me.reconcileSummaryEntries(holder, specs);
        summary.hidden = !specs.length
    }

    /**
     * @summary Releases observation and child controls; the borrowed Store and its search remain alive.
     * @param {...*} args
     */
    destroy(...args) {
        this.#boundLocaleProvider = null;
        this.#summaryEntries.clear();
        this.bindStore(null, this.store);
        super.destroy(...args)
    }
}

Catalog.registerDefaults(SearchToolbar.i18n, 'Neo.grid.SearchToolbar');

export default Neo.setupClass(SearchToolbar);
