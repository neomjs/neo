import Component               from '../../../../src/component/Base.mjs';
import Container               from '../../../../src/container/Base.mjs';
import SearchField             from '../../../../src/form/field/Search.mjs';
import {loadThemeHookManifest} from '../../../../src/util/Theme.mjs';

/**
 * @summary A searchable reference for the CSS hooks of the open class.
 * @class Docs.view.classdetails.ThemeHooksPanel
 * @extends Neo.container.Base
 */
class ThemeHooksPanel extends Container {
    static config = {
        /**
         * @member {String} className='Docs.view.classdetails.ThemeHooksPanel'
         * @protected
         */
        className: 'Docs.view.classdetails.ThemeHooksPanel',
        /**
         * @member {String[]} cls=['neo-docs-theme-hooks-panel']
         */
        cls: ['neo-docs-theme-hooks-panel'],
        /**
         * @member {Object[]} items
         * @reactive
         */
        items: [{
            module         : SearchField,
            cls            : ['neo-docs-theme-hooks-search'],
            flex           : 'none',
            height         : 32,
            listeners      : {change: 'onThemeHookSearch'},
            placeholderText: 'Filter theme hooks',
            width          : 300
        }, {
            module: Component,
            cls   : ['neo-docs-theme-hooks-results'],
            flex  : 1
        }],
        /**
         * @member {Object} layout
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * @member {String} query_=''
         * @reactive
         */
        query_: ''
    }

    /** @member {Object[]|null} hooks=null */
    hooks = null;

    /** @member {String} cssFile='' */
    cssFile = '';

    /** @summary Reads the shared theme index for this class reference. */
    onConstructed() {
        super.onConstructed();
        this.loadHooks()
    }

    /** @summary Filters the loaded reference when the search text changes. */
    afterSetQuery() {
        if (this.hooks) this.renderHooks();
    }

    /** @summary Resolves the class to its CSS sheet and retains the indexed hooks. */
    async loadHooks() {
        const me        = this,
              className = me.up('classdetails-maincontainer').structureData.className,
              isEngine  = className.startsWith('Neo.'),
              manifest  = isEngine ? await loadThemeHookManifest(Neo.config) : null;

        if (me.isDestroyed) return;

        me.cssFile = isEngine ? className.slice(4).replaceAll('.', '/') + '.css' : '';
        me.hooks   = manifest?.components?.[me.cssFile] || [];
        me.renderHooks()
    }

    /** @summary Renders matching names with individual descriptions and source locations. */
    renderHooks() {
        const me    = this,
              terms = (me.query || '').trim().toLowerCase().split(/\s+/u).filter(Boolean),
              rows  = me.hooks.filter(hook => {
                  const searchable = [hook.name, ...hook.roles].join(' ').toLowerCase();

                  return terms.every(term => searchable.includes(term))
              }),
              output = me.items[1];

        output.vdom.cn = rows.length ? rows.map(hook => me.createHookRow(hook)) : [
            {tag: 'p', text: terms.length ? 'No matching theme hooks.' : 'No theme hooks for this class.'}
        ];
        output.update()
    }

    /**
     * @summary Creates one disclosure without crowding the reference index with its source detail.
     * @param {Object} hook Version 1 manifest hook.
     * @returns {Object} VDOM description.
     */
    createHookRow(hook) {
        const groups = [
            ['Roles', hook.roles],
            ['Declarations', hook.declaredIn.map(file => `resources/css/${file}`)],
            ['Readers', hook.readers.map(({property, selector, line}) =>
                [property, selector, `resources/css/src/${this.cssFile}:${line}`].filter(Boolean).join(' · ')
            )]
        ];

        return {
            tag: 'details',
            cn : [
                {tag: 'summary', cn: [{tag: 'code', text: hook.name}]},
                {
                    tag: 'dl',
                    cls: ['neo-docs-theme-hook-detail'],
                    cn : groups.filter(([, values]) => values.length).flatMap(([label, values]) => [
                        {tag: 'dt', text: label},
                        {tag: 'dd', cn: values.map(text => ({tag: 'div', cn: [{tag: 'code', text}]}))}
                    ])
                }
            ]
        }
    }
}

export default Neo.setupClass(ThemeHooksPanel);
