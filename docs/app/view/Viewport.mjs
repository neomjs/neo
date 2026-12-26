import BaseViewport    from '../../../src/container/Viewport.mjs';
import MainContainer   from './MainContainer.mjs';
import StateProvider   from '../../../src/state/Provider.mjs';
import ThemeSwitcher   from '../../../src/button/ThemeSwitcher.mjs';
import {getStartTheme} from '../../../src/util/Theme.mjs';
import {logo}          from './illustrations.mjs';

/**
 * @summary The API reference as an app of its own, for a workspace that opens the Engine's Docs.
 *
 * A workspace keeps no copy of the Docs app. Its `docs/app.mjs` imports this module from the installed package:
 *
 *     import Viewport from '../node_modules/neo.mjs/docs/app/view/Viewport.mjs';
 *
 *     export const onStart = () => Neo.app({mainView: Viewport, name: 'Docs'});
 *
 * That line stays in created workspaces for years, so this path is a contract: what the view contains may change,
 * where it lives may not.
 * @class Docs.view.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Docs.view.Viewport'
         * @protected
         */
        className: 'Docs.view.Viewport',
        /**
         * @member {String[]} baseCls=['neo-docs-viewport','neo-viewport']
         */
        baseCls: ['neo-docs-viewport', 'neo-viewport'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module       : MainContainer,
            toolbarConfig: {
                cls  : ['reader-tools', 'top-bar'],
                items: {
                    brand: {
                        cls   : ['docs-title'],
                        weight: 20,
                        vdom  : {
                            cn: [{
                                tag : 'a',
                                cls : ['brand'],
                                href: '#/reference',
                                cn  : [{tag: 'img', alt: '', src: logo}, {tag: 'span', text: 'Neo API Reference'}]
                            }]
                        }
                    },
                    appearance: {
                        module: ThemeSwitcher,
                        bind  : {showText: data => !data.compact},
                        cls   : ['docs-scheme'],
                        weight: 40
                    }
                }
            }
        }],
        /**
         * @member {Object} layout={ntype:'fit'}
         */
        layout: {ntype: 'fit'},
        /**
         * @member {Boolean} monitorSize=true
         * @reactive
         */
        monitorSize: true,
        /**
         * @member {Neo.state.Provider} stateProvider
         * @reactive
         */
        stateProvider: {module: StateProvider, data: {compact: false}}
    }

    /**
     * @summary Starts in the theme the loader selected, so a workspace's entry stays two lines.
     * @param {Object} config
     */
    construct(config={}) {
        let me        = this,
            windowCfg = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
            resources = new URL('../../resources/', globalThis.location.href);

        // The examples on the class pages come from the installed Engine, and so do their data and pictures
        if (resources.pathname.includes('/node_modules/neo.mjs/')) {
            Neo.config.resourcesPath = windowCfg.resourcesPath = resources.href
        }

        config.theme ??= getStartTheme(windowCfg);

        super.construct(config);

        me.updateWidth(windowCfg.viewportWidth);
        me.on('resize', me.onResize, me);

        // The reader takes `/` into its search box, wherever the focus was. Firefox would open its find bar as well
        Neo.applyDeltas(me.windowId, {id: 'document.body', attributes: {'data-neo-worker-keys': '/'}})
    }

    /**
     * @summary Remember committed switches only. A URL override belongs to this visit.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);

        let me         = this,
            {windowId} = me,
            key        = (Neo.windowConfigs?.[windowId] || Neo.config).themeStorageKey;

        if (me.isConstructed && key && value && value !== oldValue) {
            Neo.main.addon.LocalStorage?.updateLocalStorageItem({key, value, windowId})
        }
    }

    /**
     * @summary Use the owning viewport's width even when a child is also being resized.
     * @param {Object} data
     * @protected
     */
    onResize(data) {
        if (data.id === this.id) {
            this.updateWidth(data.borderBoxSize.inlineSize)
        }
    }

    /**
     * @summary Leave room for search by keeping the theme action icon-only on compact screens.
     * @param {Number} width
     * @protected
     */
    updateWidth(width) {
        this.stateProvider.setData({compact: width <= 960})
    }
}

export default Neo.setupClass(Viewport);
