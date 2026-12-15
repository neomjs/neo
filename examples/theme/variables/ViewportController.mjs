import ComponentController                      from '../../../src/controller/Component.mjs';
import Component                                from '../../../src/component/Base.mjs';
import Container                                from '../../../src/container/Base.mjs';
import {ROLE_CATEGORIES, loadThemeHookManifest} from '../../../src/util/Theme.mjs';
import Button                                   from '../../../src/button/Base.mjs';
import GridContainer                            from '../../../src/grid/Container.mjs';
import Filter                                   from '../../../src/collection/Filter.mjs';
import HookStore                                from './HookStore.mjs';
import SearchFilter                             from '../../../src/collection/SearchFilter.mjs';

/**
 * @summary Controls the Theme Variables Explorer views and their data.
 * @class Neo.examples.theme.variables.ViewportController
 * @extends Neo.controller.Component
 */
class VariablesViewportController extends ComponentController {
    /**
     * @summary Announces clipboard success or failure through the Explorer's live region.
     * @param {String} message Accessible clipboard status message.
     * @returns {void}
     */
    announceCopyStatus(message) {
        let me     = this,
            status = me.getReference('copy-status');

        if (!status || status.isDestroyed || status.isDestroying || me.component?.isDestroyed) {
            return
        }

        status.text = message;
    }

    /**
     * @summary Copies a CSS custom property name to the clipboard.
     * @param {String} value CSS custom property name.
     * @returns {Promise<Boolean>}
     */
    async copyVariable(cssVariable, button=null) {
        let me    = this,
            value = `var(${cssVariable})`,
            copied;

        try {
            copied = await Neo.main.DomAccess.writeClipboardText({text: value});
        } catch (error) {
            console.error('Unable to copy theme variable:', error);
            copied = false;
        }

        if (me.isDestroyed || me.component?.isDestroyed || me.component?.isDestroying) {
            return false
        }

        me.announceCopyStatus(copied
            ? `Copied ${value} to clipboard.`
            : `Unable to copy ${value} to clipboard.`);

        if (button) {
            me.updateCopyButtonFeedback(button, copied);
        }

        return copied;
    }

    /**
     * @summary Creates the Grid that displays component CSS hooks.
     * @returns {Object} Grid configuration.
     */
    createHooksGrid() {
        let me = this;

        return {
            module   : GridContainer,
            reference: 'hooks-grid',
            store    : me.hookStore,
            columns  : [
                {
                    dataField: 'component',
                    text     : 'Component',
                    width    : 200
                },
                {
                    dataField: 'name',
                    text     : 'CSS Variable',
                    width    : 320,
                    component: ({record}) => {
                        let name    = record.get('name'),
                            roles   = record.get('roles') || [],
                            readers = record.get('readers') || [],
                            preview = me.getHookPreviewStyle({name, roles, readers});

                        return {
                            module      : Component,
                            cls         : ['theme-hook-variable'],
                            domListeners: [{
                                click: {
                                    delegate: '.theme-hook-name',
                                    fn      : me.onHookVariableClick,
                                    scope   : me
                                }
                            }],
                            vdom       : {
                                tag: 'span',
                                cn : [
                                    ...(preview ? [{
                                        tag  : 'span',
                                        cls  : ['theme-hook-preview', `theme-hook-preview--${preview.className}`],
                                        style: preview.style,
                                        cn   : preview.text ? [{tag: 'span', text: preview.text}] : []
                                    }] : []),
                                    {
                                        tag         : 'button',
                                        type        : 'button',
                                        cls         : ['theme-hook-name'],
                                        'aria-label': `Copy CSS variable var(${name})`,
                                        data        : {variable: name},
                                        text        : name
                                    }
                                ]
                            }
                        };
                    }
                },
                {
                    dataField: 'roles',
                    text     : 'Semantic Roles',
                    width    : 300,
                    renderer : ({value}) => ({
                        text: (value || []).join(', ')
                    })
                },
                {
                    dataField: 'declaredIn',
                    text     : 'Declared In',
                    flex     : 1,
                    renderer : ({record, value}) => {
                        let declaredIn = value || [],
                            readers    = record.get('readers') || [],
                            readerText = readers.map(reader => {
                                let location = reader.selector || 'unknown selector';

                                return `${reader.property} at ${location}:${reader.line}`
                            });

                        return {
                            text: [...declaredIn, ...readerText].join(' · ')
                        }
                    }
                }
            ]
        };
    }

    /**
     * @summary Creates a card for a semantic theme role.
     * @param {String} role Semantic role custom property.
     * @returns {Object} Card configuration.
     */
    createRoleCard(role) {
        let me          = this,
            cssVariable = role.startsWith('--') ? role : `--${role}`,
            preview     = me.getRolePreview(cssVariable);

        return {
            module: Container,
            cls   : ['theme-variable-card'],
            items : [
                ...(preview ? [{
                    module: Component,
                    cls   : ['theme-variable-swatch', `theme-variable-swatch--${preview.className}`],
                    flex  : 'none',
                    style : preview.style,
                    vdom  : {
                        tag: 'span',
                        cn : preview.children || (preview.text ? [{
                            tag : 'span',
                            cls : ['theme-variable-preview-sample'],
                            text: preview.text
                        }] : [])
                    }
                }] : []), {
                module: Component,
                cls   : ['theme-variable-name'],
                text  : cssVariable
            }, {
                module: Component,
                cls   : ['theme-variable-value'],
                text  : me.getThemeVariableValue(cssVariable)
            }, {
                module: Button,
                text  : 'Copy variable',
                handler() {
                    me.copyVariable(cssVariable, this);
                }
            }]
        };
    }

    /**
     * @summary Creates the semantic-role categories and their cards.
     * @returns {Object[]} Category container configurations.
     */
    createSemanticRoles() {
        let me         = this,
            roles      = me.getFilteredRoles(),
            categories = [...new Set(
                roles.map(role => me.getRoleCategory(role))
            )];

        return categories.map(category => ({
            module: Container,
            cls   : ['theme-variable-category'],
            items : [{
                module: Component,
                tag   : 'h2',
                text  : category
            }, {
                module: Container,
                cls   : ['theme-variable-grid'],
                items : roles
                    .filter(role => me.getRoleCategory(role) === category)
                    .map(role => me.createRoleCard(role))
            }]
        }));
    }

    /**
     * @summary Returns semantic roles matching the active search and category.
     * @returns {String[]} Matching semantic role names.
     */
    getFilteredRoles() {
        let me          = this,
            roles       = me.manifest?.roles || [],
            searchTerms = me.searchQuery.split(/\s+/).filter(Boolean);

        return roles.filter(role => {
            let normalizedRole  = role.toLowerCase(),
                matchesSearch   = searchTerms.every(term => normalizedRole.includes(term)),
                category        = me.getRoleCategory(role),
                matchesCategory = me.activeCategory === 'all' || category === me.activeCategory;

            return matchesSearch && matchesCategory;
        });
    }

    /**
     * @summary Returns the preview style for supported semantic roles used by a hook.
     * @param {Object} hook Hook manifest record.
     * @param {String[]} hook.roles Semantic roles consumed by the hook.
     * @returns {Object|null} Inline preview style, or null when unsupported.
     */
    getHookPreviewStyle(hook) {
        let roles      = hook.roles || [],
            properties = [...new Set((hook.readers || []).map(reader => reader?.property).filter(Boolean))];

        if (!roles.length || properties.length !== 1) {
            return null
        }

        let property       = properties[0],
            colorRole      = roles.find(role => role.startsWith('--neo-color-') && role !== '--neo-color-scheme'),
            widthRole      = roles.find(role => role.startsWith('--neo-border-width-') || role === '--neo-control-border-width'),
            radiusRole     = roles.find(role => role.startsWith('--neo-radius-')),
            elevationRole  = roles.find(role => role.startsWith('--neo-elevation-')),
            textRole       = roles.find(role => role.startsWith('--neo-color-text-')),
            backgroundRole = roles.find(role => role.startsWith('--neo-color-background-'));

        if (property === 'border' && colorRole?.startsWith('--neo-color-border-') && widthRole) {
            return {
                className: 'border',
                style    : {borderWidth: `var(${widthRole})`, borderColor: `var(${colorRole})`}
            }
        }

        if (property === 'border-radius' && radiusRole) {
            return {className: 'radius', style: {borderRadius: `var(${radiusRole})`}}
        }

        if (property === 'box-shadow' && elevationRole) {
            return {className: 'elevation', style: {boxShadow: `var(${elevationRole})`}}
        }

        if (['background', 'background-color'].includes(property) && backgroundRole) {
            return {className: 'color-background', style: {backgroundColor: `var(${backgroundRole})`}}
        }

        if (property === 'color' && textRole) {
            return {className: 'color-text', style: {color: `var(${textRole})`}, text: 'Aa'}
        }

        if (property === 'border-color' && colorRole?.startsWith('--neo-color-border-')) {
            return {className: 'color-border', style: {borderColor: `var(${colorRole})`}}
        }

        if (property === 'font-family') {
            let role = roles.find(item => item.startsWith('--neo-font-family-'));

            return role ? {className: 'font-family', style: {fontFamily: `var(${role})`}, text: 'Aa'} : null
        }

        if (property === 'font-size') {
            let role = roles.find(item => item.startsWith('--neo-font-size-') || item.startsWith('--neo-control-font-size-'));

            return role ? {className: 'font-size', style: {fontSize: `var(${role})`}, text: 'Aa'} : null
        }

        if (property === 'font-weight') {
            let role = roles.find(item => item.startsWith('--neo-font-weight-'));

            return role ? {className: 'font-weight', style: {fontWeight: `var(${role})`}, text: 'Aa'} : null
        }

        if (property === 'line-height') {
            let role = roles.find(item => item.startsWith('--neo-line-height-'));

            return role ? {className: 'line-height', style: {lineHeight: `var(${role})`}, text: 'Aa'} : null
        }

        if (property === 'letter-spacing') {
            let role = roles.find(item => item.startsWith('--neo-letter-spacing-'));

            return role ? {className: 'letter-spacing', style: {letterSpacing: `var(${role})`}, text: 'Aa'} : null
        }

        if (property === 'opacity') {
            let role = roles.find(item => item.startsWith('--neo-opacity-') || item.startsWith('--neo-button-opacity-'));

            return role ? {className: 'opacity', style: {opacity: `var(${role})`}} : null
        }

        return null;
    }

    /**
     * @summary Resolves the semantic category from a role custom property name.
     * @param {String} role Semantic role custom property.
     * @returns {String} Matching role category, or "other".
     */
    getRoleCategory(role) {
        let normalized = role.toLowerCase();

        return ROLE_CATEGORIES.find(category => normalized.startsWith(`--neo-${category}-`)) || 'other';
    }

    /**
     * @summary Returns a category-specific preview for a semantic theme role.
     * @param {String} role Semantic role custom property.
     * @returns {Object|null} Preview class, styles and optional sample content.
     */
    getRolePreview(role) {
        let me       = this,
            variable = `var(${role})`,
            category = me.getRoleCategory(role);

        if (role === '--neo-color-scheme') {
            return null
        }

        if (category === 'color') {
            if (role.startsWith('--neo-color-background-')) {
                return {className: 'color-background', style: {backgroundColor: variable}}
            }

            if (role.startsWith('--neo-color-text-')) {
                return {className: 'color-text', style: {color: variable}, text: 'Aa'}
            }

            if (role.startsWith('--neo-color-border-')) {
                return {className: 'color-border', style: {borderColor: variable}}
            }

            if (role === '--neo-color-focus-ring') {
                return {
                    className: 'color-focus-ring',
                    style    : {outlineColor: variable}
                }
            }

            if (role.startsWith('--neo-color-shadow')) {
                return {className: 'color-shadow', style: {boxShadow: `0 4px 12px ${variable}`}}
            }

            return null
        }

        if (category === 'space') {
            return {
                className: 'space',
                children : [{
                    tag  : 'span',
                    cls  : ['theme-variable-preview-mark'],
                    style: {width: variable}
                }]
            }
        }

        if (category === 'control') {
            if (role.startsWith('--neo-control-height-')) {
                return {
                    className: 'control-height',
                    children : [{
                        tag  : 'span',
                        cls  : ['theme-variable-preview-mark'],
                        style: {height: variable, width: '44px'}
                    }]
                }
            }

            if (role.startsWith('--neo-control-padding-inline-')) {
                return {
                    className: 'control-padding',
                    style    : {paddingInline: variable},
                    text     : 'Aa'
                }
            }

            if (role.startsWith('--neo-control-font-size-')) {
                return {className: 'control-font-size', style: {fontSize: variable}, text: 'Aa'}
            }

            if (role === '--neo-control-gap') {
                return {
                    className: 'control-gap',
                    style    : {gap: variable},
                    children : [
                        {tag: 'span', cls: ['theme-variable-preview-mark'], text: 'A'},
                        {tag: 'span', cls: ['theme-variable-preview-mark'], text: 'B'}
                    ]
                }
            }

            if (role === '--neo-control-radius') {
                return {className: 'control-radius', style: {borderRadius: variable}}
            }

            if (role === '--neo-control-border-width') {
                return {className: 'control-border-width', style: {borderWidth: variable}}
            }

            return null
        }

        if (category === 'font') {
            if (role.startsWith('--neo-font-family-')) {
                return {className: 'font-family', style: {fontFamily: variable}, text: 'Aa'}
            }

            if (role.startsWith('--neo-font-size-')) {
                return {className: 'font-size', style: {fontSize: variable}, text: 'Aa'}
            }

            if (role.startsWith('--neo-font-weight-')) {
                return {className: 'font-weight', style: {fontWeight: variable}, text: 'Aa'}
            }

            if (role === '--neo-font-smoothing') {
                return {className: 'font-smoothing', style: {WebkitFontSmoothing: variable}, text: 'Aa'}
            }
        }

        if (category === 'line-height') {
            return {
                className: 'line-height',
                style    : {lineHeight: variable},
                children : [
                    {tag: 'span', text: 'Aa'},
                    {tag: 'span', text: 'Aa'}
                ]
            }
        }

        if (category === 'letter-spacing') {
            return {className: 'letter-spacing', style: {letterSpacing: variable}, text: 'Aa'}
        }

        if (category === 'radius') {
            return {className: 'radius', style: {borderRadius: variable}}
        }

        if (category === 'border-width') {
            return {className: 'border-width', style: {borderWidth: variable}}
        }

        if (category === 'focus-ring') {
            let isWidth = role.endsWith('-width');

            return {
                className: 'focus-ring',
                style    : {
                    outlineOffset: isWidth ? 'var(--neo-focus-ring-offset)' : variable,
                    outlineWidth : isWidth ? variable : 'var(--neo-focus-ring-width)'
                }
            }
        }

        if (category === 'opacity') {
            return {className: 'opacity', style: {opacity: variable}}
        }

        if (category === 'elevation') {
            return {className: 'elevation', style: {boxShadow: variable}}
        }

        return null
    }

    /**
     * @summary Returns the resolved value of a semantic role for the active theme.
     * @param {String} role Semantic role custom property.
     * @returns {String} Resolved value, or a loading/failure label.
     */
    getThemeVariableValue(role) {
        let me = this;

        return me.themeValues?.[role] ?? (me.themeValuesResolved ? 'Value unavailable' : 'Resolving value…')
    }

    /**
     * @summary Loads the theme hook manifest and initializes the hook store.
     * @returns {Promise<void>}
     */
    async initAsync() {
        let me = this;

        await super.initAsync();

        me.set({
            activeCategory      : 'all',
            activeComponent     : 'all',
            activeSection       : 'roles',
            manifest            : null,
            searchQuery         : '',
            themeValues         : {},
            themeValuesRequestId: 0,
            themeValuesResolved : false
        });

        try {
            me.manifest = await loadThemeHookManifest(Neo.config);

            if (!me.manifest) {
                throw new Error('Unable to load theme hooks manifest.');
            }
        } catch (error) {
            console.error('Failed to load theme manifest:', error);
            me.manifestLoadError = error;
            me.initializeViews();
            return;
        }

        let id = 0;

        me.hookRecords = Object.entries(me.manifest.components).flatMap(
            ([component, hooks]) => hooks.map(hook => ({
                id        : ++id,
                component,
                name      : hook.name,
                roles     : hook.roles || [],
                declaredIn: hook.declaredIn || [],
                readers   : hook.readers || []
            }))
        );

        me.hookStore = Neo.create(HookStore, {
            data: me.hookRecords
        });

        me.initializeViews();
    }

    /**
     * @summary Creates the persistent semantic-role and component-hook views.
     * @returns {void}
     */
    initializeViews() {
        let me      = this,
            content = me.getReference('content');

        if (!content || !content.mounted || me.viewsInitialized) {
            return;
        }

        if (me.manifestLoadError) {
            let placeholder = me.getReference('content-placeholder');

            if (placeholder) {
                placeholder.set({
                    text: 'Unable to load theme variables. Please reload the page.'
                });
            }

            return;
        }

        if (!me.manifest || !me.hookStore) {
            return;
        }

        let placeholder = me.getReference('content-placeholder');

        if (placeholder) {
            content.remove(placeholder);
        }

        content.add({
            module   : Container,
            reference: 'roles-view',
            items    : me.createSemanticRoles()
        });

        content.add(me.createHooksGrid());
        content.add({
            module   : Component,
            cls      : ['theme-variables-copy-status'],
            reference: 'copy-status',
            role     : 'status',
            tag      : 'span',
            text     : '',
            vdom     : {
                'aria-live'  : 'polite',
                'aria-atomic': 'true'
            }
        });

        me.viewsInitialized = true;

        me.updateComponentFilterChoices();
        me.updateViewVisibility();
        me.updateSearchResults();
        me.observeConfig(me.component, 'theme', () => me.updateThemeValues());
        me.updateThemeValues();
    }

    /**
     * @summary Handles density selection for the Explorer.
     * @param {Object} config Change event configuration.
     * @param {String} config.value Selected density.
     * @returns {void}
     */
    async onDensityChange({value}) {
        let me             = this,
            densityClasses = [
                'neo-density-compact',
                'neo-density-comfortable'
            ],
            addClass = value === 'compact'
                ? 'neo-density-compact'
                : value === 'comfortable'
                    ? 'neo-density-comfortable'
                    : [];

        me.component.removeAddCls(densityClasses, addClass);
        await me.updateThemeValues();
    }

    /**
     * @summary Applies the selected component filter to the hook Store.
     * @param {Object} config Change event configuration.
     * @param {String} config.value Selected component or "all".
     * @returns {void}
     */
    onHookComponentChange() {
        let me        = this,
            component = me.getReference('component-filter');

        me.activeComponent = component?.getSubmitValue() || 'all';
        me.updateHookComponentFilter();
    }

    /**
     * @summary Copies the hook variable named by an activated VDOM button.
     * @param {Object} event Serialized Neo DOM event data.
     * @returns {void}
     */
    onHookVariableClick(event) {
        let me     = this,
            target = event.path?.find(node => node.cls?.includes('theme-hook-name')),
            name   = target?.data?.variable;

        if (name && !me.isDestroyed && !me.component?.isDestroyed) {
            me.copyVariable(name);
        }
    }

    /**
     * @summary Applies the selected semantic-role category.
     * @param {Object} config Change event configuration.
     * @param {String} config.value Selected category or "all".
     * @returns {void}
     */
    onRoleCategoryChange() {
        let me     = this,
            filter = me.getReference('role-filter');

        me.activeCategory = filter?.getSubmitValue() || 'all';
        me.refreshSemanticRoles();
    }

    /**
     * @summary Updates the search query and refreshes both Explorer views.
     * @param {Object} config Change event configuration.
     * @param {String} config.value Current search value.
     * @returns {void}
     */
    onSearchChange({value}) {
        let me = this;

        me.searchQuery = value?.trim().toLowerCase() || '';
        me.updateSearchResults();
    }

    /**
     * @summary Handles switching between Semantic Roles and Component Hooks.
     * @param {Object} config Change event configuration.
     * @param {String} config.value Selected section.
     * @returns {void}
     */
    onTabChange({value}) {
        let me = this;

        me.activeSection = value;

        if (!me.viewsInitialized) {
            me.initializeViews();
        } else {
            me.updateViewVisibility();
        }
    }

    /**
     * @summary Rebuilds only the semantic-role cards after search or active-theme values change.
     * @returns {void}
     */
    refreshSemanticRoles() {
        let me        = this,
            rolesView = me.getReference('roles-view');

        if (!rolesView) {
            return
        }

        while (rolesView.items.length) {
            rolesView.removeAt(0)
        }

        me.createSemanticRoles().forEach(item => rolesView.add(item));
    }

    /**
     * @summary Populates the component filter from manifest component names.
     * @returns {void}
     */
    updateComponentFilterChoices() {
        let me     = this,
            filter = me.getReference('component-filter'),
            names  = Object.keys(me.manifest?.components || {}).sort();

        if (!filter) {
            return;
        }

        filter.set({
            store: [{id: 'all', text: 'All components'}, ...names.map(name => ({id: name, text: name}))],
            value: 'all'
        });
    }

    /**
     * @summary Updates a role-card copy button and schedules a destruction-aware reset.
     * @param {Neo.button.Base} button Role-card copy button.
     * @param {Boolean} copied Whether the clipboard write succeeded.
     * @returns {void}
     */
    updateCopyButtonFeedback(button, copied) {
        let me = this;

        if (button.isDestroyed || button.isDestroying || me.isDestroyed || me.component?.isDestroyed) {
            return
        }

        button.copyFeedbackAbortController?.abort();

        let abortController = new AbortController();

        button.copyFeedbackAbortController = abortController;
        button.set({
            iconCls: copied ? 'fa-solid fa-check' : 'fa-solid fa-triangle-exclamation',
            text   : copied ? 'Copied!' : 'Copy failed'
        });

        button.timeout(1500, {signal: abortController.signal}).then(() => {
            if (button.isDestroyed || button.isDestroying || me.isDestroyed || me.component?.isDestroyed ||
                button.copyFeedbackAbortController !== abortController) {
                return
            }

            button.copyFeedbackAbortController = null;
            button.set({
                iconCls: null,
                text   : 'Copy variable'
            });
        }).catch(() => {});
    }

    /**
     * @summary Filters hook records by their owning component while retaining the query search filter.
     * @returns {void}
     */
    updateHookComponentFilter() {
        let me        = this,
            ownerRole = 'theme-variables-component',
            filter    = me.hookStore?.getFilter('component', ownerRole),
            value     = me.activeComponent === 'all' ? null : me.activeComponent;

        if (!me.hookStore) {
            return;
        }

        if (filter) {
            filter.value = value;
        } else {
            me.hookStore.filters = [
                ...me.hookStore.filters,
                {
                    module  : Filter,
                    ownerRole,
                    property: 'component',
                    operator: '===',
                    value
                }
            ];
        }
    }

    /**
     * @summary Updates the Store search filter for component hooks.
     * @returns {void}
     */
    updateHookSearchFilter() {
        let me        = this,
            ownerRole = 'theme-variables-search',
            fields    = [
                'component',
                'name',
                'roles',
                'declaredIn',
                'readers'
            ],
            fieldText = {
                roles     : value => Array.isArray(value) ? value.join(' ') : '',
                declaredIn: value => Array.isArray(value) ? value.join(' ') : '',
                readers   : value => Array.isArray(value)
                    ? value.flatMap(reader => [
                        reader?.property,
                        reader?.selector,
                        reader?.line
                    ]).filter(Boolean).join(' ')
                    : ''
            },
            filter = me.hookStore.getFilter(null, ownerRole);

        if (filter) {
            filter.set({
                value: me.searchQuery,
                fields,
                fieldText
            });
        } else {
            me.hookStore.filters = [
                ...me.hookStore.filters,
                {
                    module  : SearchFilter,
                    ownerRole,
                    property: null,
                    value   : me.searchQuery,
                    fields,
                    fieldText
                }
            ];
        }
    }

    /**
     * @summary Rebuilds the semantic-role cards and reapplies the hook search filter.
     * @returns {void}
     */
    updateSearchResults() {
        let me = this;

        me.refreshSemanticRoles();

        if (me.hookStore) {
            me.updateHookSearchFilter();
            me.updateHookComponentFilter();
        }
    }

    /**
     * @summary Resolves manifest role values for the active theme in one Stylesheet request.
     * @returns {Promise<void>}
     */
    async updateThemeValues() {
        let me         = this,
            component  = me.component,
            roles      = me.manifest?.roles || [],
            colorRoles = roles.filter(role => role.startsWith('--neo-color-') && role !== '--neo-color-scheme'),
            valueRoles = roles.filter(role => !colorRoles.includes(role)),
            requestId  = ++me.themeValuesRequestId;

        me.themeValuesResolved = false;

        try {
            // Config observers run before afterSetTheme() updates the viewport's theme class.
            // Yield to the completed config pass, then wait for its VDOM class update before reading CSS.
            await Promise.resolve();

            if (requestId !== me.themeValuesRequestId || !component?.mounted || component.isDestroyed || component.isDestroying) {
                return
            }

            await component.promiseUpdate();

            if (requestId !== me.themeValuesRequestId || !component.mounted || component.isDestroyed || component.isDestroying) {
                return
            }

            let resolved = await Neo.main.addon.Stylesheet.resolveThemeVariables({
                colors: colorRoles,
                id    : component.id,
                values: valueRoles
            });

            if (requestId !== me.themeValuesRequestId || !component.mounted || component.isDestroyed || component.isDestroying) {
                return
            }

            me.themeValues = {...resolved.values, ...resolved.colors};
            me.themeValuesResolved = true;
            me.refreshSemanticRoles()
        } catch (error) {
            if (requestId !== me.themeValuesRequestId || !component?.mounted || component.isDestroyed || component.isDestroying) {
                return
            }

            me.themeValues = {};
            me.themeValuesResolved = true;
            console.error('Unable to resolve theme variable values:', error);
            me.refreshSemanticRoles()
        }
    }

    /**
     * @summary Updates visibility without destroying either view.
     * @returns {void}
     */
    updateViewVisibility() {
        let me              = this,
            rolesView       = me.getReference('roles-view'),
            hooksGrid       = me.getReference('hooks-grid'),
            roleFilter      = me.getReference('role-filter'),
            componentFilter = me.getReference('component-filter');

        if (!rolesView || !hooksGrid) {
            return;
        }

        rolesView.hidden = me.activeSection !== 'roles';
        hooksGrid.hidden = me.activeSection !== 'hooks';
        roleFilter.hidden = me.activeSection !== 'roles';
        componentFilter.hidden = me.activeSection !== 'hooks';
    }
}

Neo.setupClass(VariablesViewportController);

export default VariablesViewportController;
