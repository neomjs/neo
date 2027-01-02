import ComponentController from '../../../src/controller/Component.mjs';
import DeskCoordinator     from './DeskCoordinator.mjs';
import TreeState           from './TreeState.mjs';

/**
 * @summary What the tree, repository search, token memory control, route sync and controls of a window do.
 * @class Neo.examples.worker.livingTree.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.ViewportController'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.ViewportController',
        /**
         * Synchronizes `?repo=owner/name` pathname query updates and browser Back/Forward navigation.
         * @member {Object} routes={default:'onRouteChange'}
         * @reactive
         */
        routes: {
            default: 'onRouteChange'
        }
    }

    /**
     * Last pathname seen from boot or route updates so `?repo=` changes keep the page path intact.
     * @member {String|null} lastPathname=null
     * @protected
     */
    lastPathname = null
    /**
     * Last raw query string observed on the route so non-`repo` params such as `theme` stay preserved.
     * @member {String} lastSearch=''
     * @protected
     */
    lastSearch = ''

    /**
     * @summary Applies or clears the optional personal GitHub token in Data Worker memory only.
     * @returns {Promise<void>}
     */
    async onApplyTokenClick() {
        let me    = this,
            field = me.getReference('token-field'),
            token = field?.value || '';

        if (field && token) {
            field.value = null
        }

        await TreeState.setToken(token)
    }

    /**
     * @summary Clears the in-memory personal GitHub token from the Data Worker.
     * @returns {Promise<void>}
     */
    async onClearTokenClick() {
        let field = this.getReference('token-field');

        if (field) {
            field.value = null
        }

        await TreeState.setToken(null)
    }

    /**
     * @summary Lets the chosen light go.
     */
    onCloseClick() {
        this.setState('chosen', null)
    }

    /**
     * @summary Boots the main window with the requested `?repo=owner/name` or the bundled Neo.mjs history.
     * @protected
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        let me          = this,
            {component} = me;

        if (!component.isMain) {
            return
        }

        let bootHref = Neo.windowConfigs?.[component.windowId]?.url?.href || Neo.config.url?.href;

        if (bootHref) {
            let parsed = new URL(bootHref);

            me.set({
                lastPathname: parsed.pathname,
                lastSearch  : parsed.search.replace(/^\?/, '')
            })
        }

        me.openRepo(component.initialRepo || null, {syncRoute: false})
    }

    /**
     * @summary Lets the tree grow, or holds it.
     */
    onGrowClick() {
        let me = this;

        if (me.getState('isGrowing')) {
            TreeState.setData('isGrowing', false)
        } else {
            TreeState.grow()
        }
    }

    /**
     * @summary A window that is on the desk brings the history, if it's the first one.
     */
    onJoin() {
        DeskCoordinator.plant()
    }

    /**
     * @summary Loads the repository typed into the `owner/name` field and updates `?repo=` in the URL.
     * @returns {Promise<void>}
     */
    async onLoadRepoClick() {
        let me    = this,
            field = me.getReference('repo-field'),
            raw   = field?.value ?? '';

        await me.openRepo(raw, {syncRoute: true})
    }

    /**
     * @param {Object} data
     * @param {Number} data.index
     */
    onNodeClick({index}) {
        this.setState('chosen', index)
    }

    /**
     * @summary Opens another window next to this one. It shows what lies behind it.
     * @returns {Promise<void>}
     */
    async onOpenWindowClick() {
        let {theme, windowId} = this.component,
            name              = await DeskCoordinator.openDeskWindow({openerWindowId: windowId, theme});

        TreeState.setData('isBlocked', !name)
    }

    /**
     * @summary Returns to the bundled Neo.mjs tree when the repository input is cleared.
     * @returns {Promise<void>}
     */
    async onRepoClear() {
        await this.openRepo(null, {syncRoute: true})
    }

    /**
     * @summary Submits the repository input when the visitor presses Enter.
     * @param {Object} data DOM keydown payload.
     */
    onRepoKeyDown(data) {
        if (data?.key === 'Enter') {
            this.onLoadRepoClick()
        }
    }

    /**
     * @summary Returns from a custom repository or error screen back to Neo.mjs's prepared tree.
     * @returns {Promise<void>}
     */
    async onResetRepoClick() {
        await this.openRepo(null, {syncRoute: true})
    }

    /**
     * @summary Retries loading the currently entered or active repository after an error.
     * @returns {Promise<void>}
     */
    async onRetryClick() {
        let me     = this,
            field  = me.getReference('repo-field'),
            target = TreeState.getData('repo') || field?.value || null;

        await me.openRepo(target, {force: true, preserveStage: true, syncRoute: Boolean(target)})
    }

    /**
     * @summary Synchronizes the active repository when `?repo=` changes via browser Back/Forward or route updates.
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    onRouteChange(value, oldValue) {
        let me          = this,
            {component} = me;

        if (!component?.isMain || !value) {
            return
        }

        me.set({
            lastPathname: value.hashString || me.lastPathname,
            lastSearch  : value.search ?? ''
        });

        let queryRepo = value.query?.repo,
            nextRepo  = Array.isArray(queryRepo) ? queryRepo[0] : (queryRepo || null);

        if (nextRepo !== TreeState.getData('repo')) {
            me.openRepo(nextRepo, {syncRoute: false})
        }
    }

    /**
     * @summary Toggles the optional memory-only personal token input row.
     */
    onToggleTokenClick() {
        TreeState.setData('isTokenOpen', !TreeState.getData('isTokenOpen'))
    }

    /**
     * @summary Applies the personal token when the visitor presses Enter in the masked token field.
     * @param {Object} data DOM keydown payload.
     */
    onTokenKeyDown(data) {
        if (data?.key === 'Enter') {
            this.onApplyTokenClick()
        }
    }

    /**
     * @summary Validates and opens a repository via `TreeState`, syncing `?repo=owner/name` and the document title.
     * @param {String|null} rawRepo                       Target `owner/name` or empty/null for bundled Neo.mjs.
     * @param {Object}      [options={}]
     * @param {Boolean}     [options.force=false]         True to force a reload of the same repository.
     * @param {Boolean}     [options.preserveStage=false] True to keep already-loaded lights on stage while continuing.
     * @param {Boolean}     [options.syncRoute=true]      True to update `?repo=` in the browser address bar.
     * @returns {Promise<void>}
     * @protected
     */
    async openRepo(rawRepo, {force=false, preserveStage=false, syncRoute=true}={}) {
        let me     = this,
            parsed = TreeState.parseRepoInput(rawRepo);

        if (parsed === null) {
            await TreeState.openRepo(rawRepo, {force, preserveStage});
            return
        }

        let targetRepo = parsed || null;

        if (syncRoute) {
            me.syncUrl(targetRepo)
        }

        me.updateDocumentTitle(targetRepo);
        await TreeState.openRepo(targetRepo, {force, preserveStage})
    }

    /**
     * @summary Updates `?repo=owner/name` in the browser address bar while preserving other query parameters and never including tokens.
     * @param {String|null} repo Active `owner/name` slug, or `null` to omit `?repo=`.
     * @protected
     */
    syncUrl(repo) {
        let me         = this,
            {windowId} = me.component;

        if (!windowId || typeof Neo.Main?.setRoute !== 'function') {
            return
        }

        let pathname = me.lastPathname || '/examples/worker/livingTree/index.html',
            params   = new URLSearchParams(me.lastSearch || ''),
            parts    = [];

        params.delete('repo');

        for (let [key, value] of params.entries()) {
            parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
        }

        if (repo) {
            let [owner, name] = repo.split('/');

            parts.push(`repo=${encodeURIComponent(owner)}/${encodeURIComponent(name)}`)
        }

        let query = parts.join('&');

        me.lastSearch = query;
        Neo.Main.setRoute({value: `${pathname}${query ? `?${query}` : ''}`, windowId})
    }

    /**
     * @summary Updates the browser tab title to name the active repository when the `DocumentHead` addon is loaded.
     * @param {String|null} repo Active repository slug or `null` for the default title.
     * @protected
     */
    updateDocumentTitle(repo) {
        let {windowId} = this.component,
            title      = repo
                ? `${repo} — The Living Tree | Neo.mjs`
                : 'The Living Tree: open-source history in 3D | Neo.mjs';

        Neo.main?.addon?.DocumentHead?.setTitle?.({value: title, windowId})
    }
}

export default Neo.setupClass(ViewportController);
