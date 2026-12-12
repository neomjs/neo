import ComponentController                      from '../../../src/controller/Component.mjs';
import Component                                from '../../../src/component/Base.mjs';
import Container                                from '../../../src/container/Base.mjs';
import {ROLE_CATEGORIES, loadThemeHookManifest} from '../../../src/util/Theme.mjs';
import Button                                   from '../../../src/button/Base.mjs';
import GridContainer                            from '../../../src/grid/Container.mjs';
import HookStore                                from './HookStore.mjs';
import SearchFilter                             from '../../../src/collection/SearchFilter.mjs';

/**
 * @summary Controls the Theme Variables Explorer views and their data.
 * @class Neo.examples.theme.variables.ViewportController
 * @extends Neo.controller.Component
 */
class VariablesViewportController extends ComponentController {
    /**
     * @summary Copies a CSS custom property name to the clipboard.
     * @param {String} value CSS custom property name.
     * @returns {Promise<Boolean>}
     */
    async copyVariable(value) {
        try {
            return await Neo.main.DomAccess.writeClipboardText({
                text: value
            });
        } catch (error) {
            console.error('Unable to copy theme variable:', error);
            return false;
        }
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
                        let name         = record.get('name'),
                            roles        = record.get('roles') || [],
                            previewStyle = me.getHookPreviewStyle({name, roles});

                        return {
                            module: Component,
                            vdom  : {
                                tag  : 'span',
                                cls  : ['theme-hook-variable'],
                                style: {
                                    display   : 'flex',
                                    alignItems: 'center',
                                    gap       : '10px',
                                    width     : '100%',
                                    minWidth  : '0',
                                    height    : '100%',
                                    boxSizing : 'border-box',
                                    padding   : '4px 8px'
                                },
                                cn: [
                                    ...(previewStyle ? [{
                                        tag  : 'span',
                                        cls  : ['theme-hook-preview'],
                                        style: {
                                            display  : 'block',
                                            width    : '28px',
                                            height   : '22px',
                                            flex     : '0 0 28px',
                                            boxSizing: 'border-box',
                                            border   : '1px solid var(--neo-color-border-default)',
                                            ...previewStyle
                                        }
                                    }] : []),
                                    {
                                        tag  : 'span',
                                        cls  : ['theme-hook-name'],
                                        text : name,
                                        style: {
                                            display     : 'block',
                                            minWidth    : '0',
                                            overflow    : 'hidden',
                                            textOverflow: 'ellipsis',
                                            whiteSpace  : 'nowrap'
                                        }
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
                    renderer : ({value}) => ({
                        text: (value || []).join(', ')
                    })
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
            cssVariable = role.startsWith('--') ? role : `--${role}`;

        return {
            module: Container,
            cls   : ['theme-variable-card'],
            items : [{
                module: Component,
                cls   : ['theme-variable-swatch'],
                style : {
                    backgroundColor: `var(${cssVariable})`
                }
            }, {
                module: Component,
                cls   : ['theme-variable-name'],
                text  : role
            }, {
                module: Button,
                text  : 'Copy variable',
                handler() {
                    let button = this;

                    me.copyVariable(cssVariable).then(copied => {
                        if (!copied) {
                            return;
                        }

                        button.set({
                            text   : 'Copied!',
                            iconCls: 'fa-solid fa-check'
                        });

                        clearTimeout(button.copyFeedbackTimer);

                        button.copyFeedbackTimer = setTimeout(() => {
                            button.set({
                                text   : 'Copy variable',
                                iconCls: null
                            });
                        }, 1500);
                    });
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
        let roles         = hook.roles || [],
            colorRole     = roles.find(role => role.startsWith('--neo-color-')),
            radiusRole    = roles.find(role => role.startsWith('--neo-radius-')),
            elevationRole = roles.find(role => role.startsWith('--neo-elevation-'));

        // Semantic roles identify the token consumed by the component CSS.
        // Preview that token rather than the component variable's own name.
        if (colorRole) {
            return {
                backgroundColor: `var(${colorRole})`,
                border         : '1px solid var(--neo-color-border-default)'
            };
        }

        if (radiusRole) {
            return {
                backgroundColor: 'var(--neo-color-background-surface)',
                border         : '1px solid var(--neo-color-border-default)',
                borderRadius   : `var(${radiusRole})`
            };
        }

        if (elevationRole) {
            return {
                backgroundColor: 'var(--neo-color-background-surface)',
                border         : '1px solid var(--neo-color-border-subtle)',
                boxShadow      : `var(${elevationRole})`
            };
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

        return ROLE_CATEGORIES.find(category => normalized.includes(category)) || 'other';
    }

    /**
     * @summary Loads the theme hook manifest and initializes the hook store.
     * @returns {Promise<void>}
     */
    async initAsync() {
        let me = this;

        await super.initAsync();

        me.set({
            activeSection : 'roles',
            searchQuery   : '',
            activeCategory: 'all',
            manifest      : null
        });

        try {
            me.manifest = await loadThemeHookManifest(Neo.config);

            if (!me.manifest) {
                throw new Error('Unable to load theme hooks manifest.');
            }
        } catch (error) {
            console.error('Failed to load theme manifest:', error);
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
    }

    /**
     * @summary Creates the persistent semantic-role and component-hook views.
     * @returns {void}
     */
    initializeViews() {
        let me      = this,
            content = me.getReference('content');

        if (!content || !content.mounted || !me.manifest || me.viewsInitialized) {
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

        me.viewsInitialized = true;

        me.updateViewVisibility();
    }

    /**
     * @summary Handles density selection for the Explorer.
     * @param {Object} config Change event configuration.
     * @param {String} config.value Selected density.
     * @returns {void}
     */
    onDensityChange({value}) {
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
                        reader?.selector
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
        let me        = this,
            rolesView = me.getReference('roles-view');

        if (rolesView) {
            while (rolesView.items.length) {
                rolesView.removeAt(0);
            }

            me.createSemanticRoles().forEach(item => rolesView.add(item));
        }

        if (me.hookStore) {
            me.updateHookSearchFilter();
        }
    }

    /**
     * @summary Updates visibility without destroying either view.
     * @returns {void}
     */
    updateViewVisibility() {
        let me        = this,
            rolesView = me.getReference('roles-view'),
            hooksGrid = me.getReference('hooks-grid');

        if (!rolesView || !hooksGrid) {
            return;
        }

        rolesView.hidden = me.activeSection !== 'roles';
        hooksGrid.hidden = me.activeSection !== 'hooks';
    }
}

Neo.setupClass(VariablesViewportController);

export default VariablesViewportController;