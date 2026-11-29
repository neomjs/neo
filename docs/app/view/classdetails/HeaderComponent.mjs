import Component              from '../../../../src/component/Base.mjs';
import SourceViewComponent    from './SourceViewComponent.mjs';
import {getThemeResourcePath} from '../../../../src/util/Theme.mjs';

const manifests = new Map();

/**
 * @class Docs.view.classdetails.HeaderComponent
 * @extends Neo.component.Base
 */
class HeaderComponent extends Component {
    static config = {
        /**
         * @member {String} className='Docs.view.classdetails.HeaderComponent'
         * @protected
         */
        className: 'Docs.view.classdetails.HeaderComponent',
        /**
         * @member {String} ntype='classdetails-headercomponent'
         * @protected
         */
        ntype: 'classdetails-headercomponent',
        /**
         * @member {String[]} baseCls=['neo-docs-classdetails-headercomponent']
         */
        baseCls: ['neo-docs-classdetails-headercomponent'],
        /**
         * @member {Object|null} record_=null
         * @reactive
         */
        record_: null,
        /**
         * @member {Object} domListeners
         */
        domListeners: {
            click: {
                fn      : 'onHeaderClick', // Docs.app.view.MainContainerController
                delegate: '.neo-docs-header-text'
            }
        },
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {tag: 'span', cls: ['neo-docs-header-text']}
        ]}
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();

        let me         = this,
            className = me.record.className,
            store     = me.up('main-container').store,
            record    = store.find({$kind: className === 'Neo' ? 'module' : 'class', neoClassName: className})[0],
            i         = 0,
            len       = record?.tags?.length || 0,
            singleton = false;

        for (; i < len; i++) {
            if (record.tags[i].title === 'singleton') {
                singleton = true;
                break
            }
        }

        me.vdom.cn[0].html = singleton ? (className + ' → Singleton') : className;

        if (record?.description) {
            me.vdom.cn.push({
                cls : ['neo-docs-header-description'],
                html: record.description
            })
        }

        me.update();
        me.addThemeHooks(className)
    }

    /**
     * @summary Shows the public CSS hooks for the current Engine class when its build provides them.
     * @param {String} className Docs class name.
     * @returns {Promise<void>}
     * @protected
     */
    async addThemeHooks(className) {
        if (!className.startsWith('Neo.')) return;

        const me   = this,
              path = getThemeResourcePath('theme-hooks.json', Neo.config),
              file = className.slice(4).replaceAll('.', '/') + '.css';

        if (!manifests.has(path)) {
            manifests.set(path, fetch(path)
                .then(response => response.ok ? response.json() : null)
                .catch(() => null))
        }

        const manifest = await manifests.get(path),
              hooks    = manifest?.schemaVersion === 1 && manifest.components?.[file];

        if (me.isDestroyed || me.record?.className !== className || !Array.isArray(hooks) || !hooks.length) return;

        me.vdom.cn.push({
            tag: 'details',
            cls: ['neo-docs-theme-hooks'],
            cn : [
                {tag: 'summary', text: 'Theme hooks'},
                {
                    tag: 'ul',
                    cn : hooks.map(hook => ({
                        tag: 'li',
                        cn : [{
                            tag: 'details',
                            cn : [
                                {tag: 'summary', cn: [{tag: 'code', text: hook.name}]},
                                {
                                    cls: ['neo-docs-theme-hook-details'],
                                    cn : [
                                        hook.roles.length && {tag: 'div', text: 'Roles · ' + hook.roles.join(', ')},
                                        hook.declaredIn.length && {tag: 'div', text: 'Declared in · ' + hook.declaredIn.map(path => `resources/css/${path}`).join(', ')},
                                        ...hook.readers.map(({property, selector, line}) => ({
                                            tag : 'div',
                                            text: [property, selector, `resources/css/src/${file}:${line}`].filter(Boolean).join(' · ')
                                        }))
                                    ].filter(Boolean)
                                }
                            ]
                        }]
                    }))
                }
            ]
        });
        me.update()
    }
}

export default Neo.setupClass(HeaderComponent);
