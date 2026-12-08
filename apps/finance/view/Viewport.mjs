import BaseViewport   from '../../../src/container/Viewport.mjs';
import Component      from '../../../src/component/Base.mjs';
import {isDescriptor} from '../../../src/core/ConfigSymbols.mjs';
import Label          from '../../../src/component/Label.mjs';
import SearchField    from '../../../src/form/field/Search.mjs';
import ThemeSwitcher  from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar        from '../../../src/toolbar/Base.mjs';
import Workspace      from './Workspace.mjs';

/**
 * @summary Opens the equity desk in its root window and follows that desk's appearance in a native pane.
 * @class Finance.view.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /** @member {String} className='Finance.view.Viewport' */
        className: 'Finance.view.Viewport',
        /** @member {String[]} cls */
        cls      : ['finance-viewport'],
        /** @member {Object} layout */
        layout   : {ntype: 'vbox', align: 'stretch'},
        /** @member {Object} marketToolbar The desk controls, mounted only in the owning window. */
        marketToolbar: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: Toolbar,
                cls   : ['finance-toolbar'],
                flex  : 'none',
                items : [{
                    module: Component,
                    cls   : ['finance-masthead'],
                    html  : '<h1>Market Desk</h1><p>Nasdaq-100 · Simulated quotes</p>'
                }, {
                    module              : SearchField,
                    ariaLabel           : 'Filter watchlist',
                    cls                 : ['finance-search'],
                    clearToOriginalValue: false,
                    listeners           : {change: 'onSearchChange'},
                    placeholderText     : 'Symbol, company or sector',
                    reference           : 'search-field'
                }, {
                    module   : Label,
                    bind     : {text: data => data.statusText},
                    cls      : ['finance-status'],
                    reference: 'status-label'
                }, {
                    bind     : {disabled: data => data.feedRunning},
                    handler  : 'onStartButtonClick',
                    iconCls  : 'fa fa-play',
                    reference: 'start-button',
                    text     : 'Start'
                }, {
                    bind     : {disabled: data => !data.feedRunning},
                    handler  : 'onStopButtonClick',
                    iconCls  : 'fa fa-pause',
                    reference: 'stop-button',
                    text     : 'Stop'
                }, {
                    module     : ThemeSwitcher,
                    showText   : false,
                    themeLabels: {
                        'neo-theme-dark'           : 'Classic Dark',
                        'neo-theme-light'          : 'Classic Light',
                        'neo-theme-emmy-dark'      : 'Amber Thread Dark',
                        'neo-theme-emmy-light'     : 'Amber Thread Light',
                        'neo-theme-euclid-dark'    : 'Margin Rule Dark',
                        'neo-theme-euclid-light'   : 'Margin Rule Light',
                        'neo-theme-julia-dark'     : 'Campanile Dark',
                        'neo-theme-julia-light'    : 'Campanile Light',
                        'neo-theme-maryam-dark'    : 'Floor Sheet Dark',
                        'neo-theme-maryam-light'   : 'Floor Sheet Light',
                        'neo-theme-mnemosyne-dark' : 'Kept Knot Dark',
                        'neo-theme-mnemosyne-light': 'Kept Knot Light',
                        'neo-theme-sophie-dark'    : 'Copper Threshold Dark',
                        'neo-theme-sophie-light'   : 'Copper Threshold Light'
                    }
                }]
            }
        },
        /** @member {Boolean} vessel True for a render target opened by the dock workspace. */
        vessel: false
    }

    /**
     * @summary Selects the opening layout from this window's dimensions and connects a vessel to its own root.
     * @returns {Promise<void>}
     * @protected
     */
    async onConstructed() {
        super.onConstructed();
        let me                        = this,
            {windowId}                = me,
            {innerWidth, nativeRoute} = await Neo.Main.getWindowData({windowId});

        if (me.isDestroyed) return;

        if (me.vessel) {
            me.addCls('finance-vessel');
            let owner = nativeRoute?.targetWindowId === windowId && Neo.apps[nativeRoute.ownerWindowId]?.mainView;
            if (owner instanceof Viewport && !owner.vessel) {
                me.theme = owner.getTheme();
                me.observeConfig(owner, 'theme', theme => { me.theme = theme })
            }
            return
        }

        me.add([Neo.clone(me.marketToolbar, true, true), {
            module: Workspace,
            ...(innerWidth < 800 && {
                activePerspective         : 'research',
                compact                   : true,
                enableDockTearOutLifecycle: false,
                perspectives              : {
                    overview: {center: {items: ['watchlist', 'instrument', 'tape'], activeItemId: 'watchlist'}},
                    research: {center: {items: ['instrument', 'tape', 'watchlist'], activeItemId: 'instrument'}}
                }
            })
        }])
    }
}

export default Neo.setupClass(Viewport);
