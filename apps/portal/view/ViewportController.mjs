import Controller from '../../../src/controller/Component.mjs';
import CubeLayout from '../../../src/layout/Cube.mjs';
import SeoService from '../service/Seo.mjs';

/**
 * @summary The main controller for the portal's viewport.
 *
 * This controller is the central hub for the portal application. It is responsible for:
 * - **Top-Level Routing:** It uses the `routes` config to map the main URL hash changes (e.g., /home, /learn, /blog) to specific methods, which in turn control which main view is active. It's important to note that while this controller handles the top-level navigation, child views can implement their own nested routing logic (see `Portal.view.learn.MainContainerController` for an example).
 * - **Layout Management:** It manages the main content area's layout, including the "mixed" mode which uses a CubeLayout for slick transitions between views.
 * - **SEO:** It coordinates with `Portal.service.Seo` and the `DocumentHead` main-thread addon to update each browser window's document title on route changes.
 * - **Multi-Window Coordination:** It handles the disconnection of child windows, such as the live code example previews.
 *
 * @class Portal.view.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends Controller {
    /**
     * Valid values for mainContentLayout
     * @member {String[]} mainContentLayouts=['card','cube','mixed']
     * @protected
     * @static
     */
    static mainContentLayouts = ['card', 'cube', 'mixed']

    /**
     * Identifies the latest appearance choice while a reveal is pending.
     * @member {Number} themeRequest=0
     * @protected
     */
    themeRequest = 0

    static config = {
        /**
         * @member {String} className='Portal.view.ViewportController'
         * @protected
         */
        className: 'Portal.view.ViewportController',
        /**
         * @member {String} ntype='viewport-controller'
         * @protected
         */
        ntype: 'viewport-controller',
        /**
         * @member {Number|null} activeIndex_=null
         * @reactive
         */
        activeIndex_: null,
        /**
         * @member {String|null} defaultHash='/'
         */
        defaultHash: '/',
        /**
         * @member {String} mainContentLayout_='card'
         * @reactive
         */
        mainContentLayout_: 'card',
        /**
         * @member {Object} routes
         */
        routes: {
            '/'                                 : 'onHomeRoute',
            '/about-us'                         : 'onAboutUsRoute',
            '/docs'                             : 'onDocsRoute',
            '/docs/{classId}'                   : 'onDocsRoute',
            '/docs/{classId}/{kind}/{*memberId}': 'onDocsRoute',
            '/docs-preview'                     : 'onDocsPreviewRoute',
            '/docs-preview/{*path}'             : 'onDocsPreviewRoute',
            '/examples'                         : 'onExamplesRoute',
            '/examples/{itemId}'                : 'onExamplesRoute',
            '/home'                             : 'onHomeRoute',
            '/learn'                            : 'onLearnRoute',
            '/learn/{*itemId}'                  : 'onLearnRoute',
            '/news'                             : 'onNewsRoute',
            '/news/{*itemId}'                   : 'onNewsRoute',
            '/services'                         : 'onServicesRoute',
            '/services/{section}'               : 'onServicesRoute'
        },
        /**
         * Values are: large, medium, small, xSmall
         * @member {String|null} size_=null
         * @reactive
         */
        size_: null
    }

    /**
     * @member {String[]} connectedApps=[]
     */
    connectedApps = []
    /**
     * Internal flag to store the amount of main navigation changes
     * @member {Number} #transitionId=0
     * @private
     */
    #transitionId = 0

    /**
     * @summary Marks the section in the header, and cancels the browser's own action for `/` where a search field takes it.
     *
     * Examples and the API reference move the focus into their field on `/`, wherever on the page it was. Firefox would open
     * its find bar as well. The body is the region of the key then, so the Portal sets it for all of its sections.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetActiveIndex(value, oldValue) {
        if (value !== null) {
            this.updateHeaderToolbar();

            Neo.applyDeltas(this.windowId, {
                id        : 'document.body',
                attributes: {'data-neo-worker-keys': [4, 6].includes(value) ? '/' : null}
            })
        }
    }

    /**
     * Triggered after the mainContentLayout config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetMainContentLayout(value, oldValue) {
        let me                      = this,
            {activeIndex, windowId} = me,
            container               = me.component.getItem('main-content'); // happens before instantiation

        if (oldValue === undefined) {
            // We can not turn this method itself into async and await the addon response,
            // since the container needs its layout right away
            Neo.main.addon.LocalStorage.readLocalStorageItem({
                key: 'mainContentLayout',
                windowId
            }).then(({value}) => {
                if (value && value !== 'card') {
                    me.mainContentLayout = value
                }
            })
        }

        if (value === 'cube') {
            container.layout = {ntype: 'cube', activeIndex, fitContainer: true, hideInactiveCardsOnDestroy: true}
        } else {
            container.layout = {ntype: 'card', activeIndex}
        }

        Neo.main.addon.LocalStorage.updateLocalStorageItem({key: 'mainContentLayout', value, windowId})
    }

    /**
     * Triggered after the size config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetSize(value, oldValue) {
        value && this.updateHeaderToolbar()
    }

    /**
     * Triggered before the mainContentLayout config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetMainContentLayout(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'mainContentLayout')
    }

    /**
     * The route handlers (e.g., onAboutUsRoute, onBlogRoute) are now only responsible for
     * setting the main content index. The logic for updating the document head is centralized
     * in the onHashChange method.
     * @param {Object} params
     * @param {Object} value
     * @param {Object} oldValue
     */
    onAboutUsRoute(params, value, oldValue) {
        this.setMainContentIndex(5)
    }

    /**
     * @param {Object} data
     * @param {String} data.appName
     * @param {Number} data.windowId
     */
    async onAppDisconnect({appName, windowId}) {
        // Close popup windows when closing or reloading the main window
        if (appName === 'Portal') {
            Neo.Main.windowCloseAll({windowId})
        }
    }

    /**
     * @summary The window boots in its start theme: the App worker resolves `?theme=`, the stored `portalTheme`
     * (`themeStorageKey` → `storedTheme`) and the OS scheme before `Stylesheet#setThemeMap` stamps it on the body. The viewport takes it over once its
     * state provider exists, without writing it back to storage.
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        this.setTheme(this.component.getTheme(), false)
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        Neo.currentWorker.on({
            disconnect: me.onAppDisconnect,
            scope     : me
        })
    }

    /**
     * @summary Replaces an address which was saved while the reference lived under `/docs-preview` with its present one.
     * The history keeps one entry for both.
     * @param {Object} params
     * @param {Object} route
     */
    onDocsPreviewRoute(params, {fragment, hashString, search}) {
        Neo.Main.setRoute({
            replace : true,
            value   : hashString.replace('/docs-preview', '/docs') + (search ? '?' + search : '') + (fragment ? '#' + fragment : ''),
            windowId: this.windowId
        })
    }

    /**
     * @summary Opens the API Reference reader card for `/docs`, a class and a member, and names the window after it.
     * @param {Object} params The optional class and member path segments.
     * @param {Object} route  The active route, including query state.
     * @returns {Promise<void>|undefined}
     */
    async onDocsRoute(params={}, route) {
        let me                        = this,
            windowConfig              = Neo.windowConfigs?.[me.windowId] ?? Neo.config,
            {classId, kind, memberId} = params,
            index                     = 6,
            content                   = me.getReference('main-content');

        me.docsRoute = route;
        await me.setMainContentIndex(index);

        let item   = content?.items?.[index],
            reader = typeof item?.openMember === 'function'
                ? item
                : (item && content?.layout?.loadModule ? await content.layout.loadModule(item, index) : null);

        if (!reader || me.activeIndex !== index || me.docsRoute !== route) return;

        await reader.openMember({
            classId   : classId || null,
            historyKey: route?.historyKey,
            kind      : classId ? kind : null,
            memberId  : classId ? memberId : null,
            search    : route?.search ?? windowConfig?.url?.search ?? ''
        });

        SeoService.setRouteTitle({
            route   : route?.hashString,
            title   : reader.pageTitle && `${reader.pageTitle} - Neo.mjs`,
            windowId: me.windowId
        })
    }

    /**
     * @param {Object} params
     * @param {Object} value
     * @param {Object} oldValue
     */
    onExamplesRoute(params, value, oldValue) {
        this.setMainContentIndex(4)
    }

    /**
     * @summary Registers the active route navigation with `Portal.service.Seo` before running async layout
     * transitions so warm leaf controllers and fallback window titles stay ordered per `windowId`.
     * @param {Object} value               The new route object.
     * @param {String} value.hashString    The new hash string.
     * @param {Object} oldValue            The previous route object.
     * @param {String} oldValue.hashString The previous hash string.
     * @returns {Promise<void>}
     */
    async onHashChange(value, oldValue) {
        if (value?.windowId === this.windowId) {
            SeoService.onRouteChanged(value)
        }

        await super.onHashChange(value, oldValue)
    }

    /**
     * @param {Object} params
     * @param {Object} value
     * @param {Object} oldValue
     */
    onHomeRoute(params, value, oldValue) {
        this.setMainContentIndex(0)
    }

    /**
     * @param {Object} params
     * @param {Object} value
     * @param {Object} oldValue
     */
    onLearnRoute(params, value, oldValue) {
        this.setMainContentIndex(1)
    }

    /**
     * @param {Object} data
     */
    onMediumSearchFieldChange(data) {
        this.getReference('medium-list').filterItems(data)
    }

    /**
     * @param {Object} params
     * @param {Object} value
     * @param {Object} oldValue
     */
    onNewsRoute(params, value, oldValue) {
        this.setMainContentIndex(2)
    }

    /**
     * @param {Object} params
     * @param {Object} value
     * @param {Object} oldValue
     * @returns {Promise<void>}
     */
    async onServicesRoute(params, value, oldValue) {
        await this.setMainContentIndex(3);

        let servicesView = this.getReference('services-container');

        if (servicesView?.mounted) {
            servicesView.syncRouteSection(value, params)
        }
    }

    /**
     * @summary Switches appearance and refreshes the header geometry once the new layout lands.
     *
     * A theme the window has not loaded comes in first (`loadTheme`), as `Neo.button.ThemeSwitcher`'s does: a load
     * inside the transition's delay would race its capture. A switch superseded meanwhile, or a failed load, keeps the
     * painted theme.
     * @param {Object} data
     * @param {String} [theme] Explicit choice from the appearance menu. Otherwise flip the current scheme.
     */
    async onSwitchTheme(data, theme) {
        // `getTheme()` answers what is actually on screen, the start theme until the first switch, so the
        // first click toggles away from it instead of assuming light and "switching" to the dark theme already shown.
        let me       = this,
            viewport = me.component,
            oldTheme = viewport.getTheme(),
            newTheme = theme || oldTheme.replace(/(dark|light)$/, scheme => scheme === 'light' ? 'dark' : 'light'),
            loaded   = false,
            config   = Neo.windowConfigs?.[me.windowId] || Neo.config,
            request;

        if (!config.themes?.includes(newTheme)) return;
        request = me.themeRequest = (me.themeRequest || 0) + 1;
        if (newTheme === oldTheme) {
            me.setTheme(newTheme);
            return
        }

        try {
            loaded = await viewport.loadTheme(newTheme)
        } catch {
            // The failure leaves the painted theme, and choosing the theme again retries it
        }

        if (!loaded || me.isDestroyed || me.themeRequest !== request) return;

        // The reveal geometry belongs to the realm that owns the DOM: the App worker knows where
        // the pointer was, not how a pseudo-element resolves a length. Passing the raw coordinates
        // keeps the unit decision in one engine place instead of one copy per app.
        //
        // The catch is the decorative promise kept. The engine resolves rather than rejects — no
        // API returns false, a failed reveal is caught inside — but this is a REMOTE method, and
        // the transport can reject for reasons the callee never sees. Without this, a rejected
        // round trip would skip the theme change entirely and leave the button doing nothing at
        // all, which is a worse outcome than the missing animation it was meant to guard.
        await Neo.main.DomAccess.startViewTransition({
            delay   : 100,
            reveal  : {x: data?.clientX, y: data?.clientY},
            windowId: me.windowId
        }).catch(() => {});

        if (!me.isDestroyed && me.themeRequest === request) {
            me.setTheme(newTheme);

            try {
                await viewport.promiseUpdate()
            } catch (error) {
                if (error === Neo.isDestroyed || Neo.currentWorker?.isDeparture?.(error, me.windowId)) return;

                throw error
            }

            if (!me.isDestroyed && me.themeRequest === request) {
                await me.getReference('header-toolbar')?.getReference('header-canvas')?.updateNavRects()
            }
        }
    }

    /**
     * This method orchestrates the visual transition between the main content cards.
     * It uses a "mixed" layout mode, which temporarily switches to a CubeLayout for
     * a 3D transition effect, and then back to a CardLayout for performance.
     * @param {Number} index
     */
    async setMainContentIndex(index) {
        let me                               = this,
            {activeIndex, mainContentLayout} = me,
            container                        = me.getReference('main-content'),
            updateLayout                     = true,
            transitionId;

        if (index !== activeIndex) {
            me.activeIndex = index;

            // The main thread reads the position before the update below takes the home out of the DOM
            activeIndex === 0 && container.items[0].saveDocumentScroll?.();

            if (
                mainContentLayout === 'mixed' &&
                // skip the initial layout-switch, since we do not need a transition
                Neo.isNumber(activeIndex) &&
                // also skip the layout switch in case the index >= 6, since a cube only has 6 faces
                index < 6 &&
                // also skip the layout switch in case we navigate back from a non-cube item
                activeIndex < 6
            ) {
                me.#transitionId++;

                transitionId = me.#transitionId;
                updateLayout = false;

                // enable "fast clicking" on main nav items => do not replace a cube layout with a new instance of cube
                if (container.layout.ntype !== 'layout-cube') {
                    await container.set({
                        layout: {ntype: 'cube', activeIndex, fitContainer: true, hideInactiveCardsOnDestroy: true}
                    });
                    await me.timeout(20)
                }

                container.layout.activeIndex = index;

                await me.timeout(1100);

                if (transitionId === me.#transitionId) {
                    await container.set({
                        layout: {ntype: 'card', activeIndex: index}
                    });
                    await me.timeout(20)
                }
            }

            if (updateLayout) {
                container.layout.activeIndex = index
            }
        }
    }

    /**
     * @param {String} theme
     * @param {Boolean} [updateStorage=true]
     */
    setTheme(theme, updateStorage=true) {
        let me = this;

        me.component.theme = theme;

        me.syncTheme(theme);

        if (updateStorage) {
            Neo.main.addon.LocalStorage.updateLocalStorageItem({
                key     : 'portalTheme',
                value   : theme,
                windowId: me.windowId
            })
        }
    }

    /**
     * @summary Passes the theme on screen to what follows it: the switch button's icon, and the state provider's
     * `theme`, which the examples' launch links hand to the example they open.
     * @param {String} theme The theme currently on screen
     */
    syncTheme(theme) {
        this.updateThemeSwitchIcon(theme);
        this.setState({theme})
    }

    /**
     * @summary Syncs the header toolbar's active section button with `activeIndex`.
     */
    updateHeaderToolbar() {
        let me            = this,
            {activeIndex} = me;

        if (Neo.isNumber(activeIndex)) {
            let headerToolbar = me.getReference('header-toolbar'),
                // By content index: /about-us at 5 has no button of its own
                refs          = ['home-button', 'learn-button', 'news-header-button', 'services-button', 'examples-button', null, 'docs-button'],
                activeRef     = refs[activeIndex],
                activeBtn     = activeRef && me.getReference(activeRef);

            if (headerToolbar) {
                headerToolbar.activeId = activeBtn?.id || null
            }
        }
    }

    /**
     * Shows the icon for the theme the button switches to: a sun while the dark theme is on screen,
     * a moon while the light theme is.
     * @param {String} theme The theme currently on screen
     */
    updateThemeSwitchIcon(theme) {
        let btn = this.getReference('theme-switch-button');

        if (btn) {
            btn.iconCls = theme?.endsWith('-dark') ? 'fa-solid fa-sun' : 'fa-solid fa-moon'
        }
    }
}

export default Neo.setupClass(ViewportController);
