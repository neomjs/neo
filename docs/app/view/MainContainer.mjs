import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import Splitter                  from '../../../src/component/Splitter.mjs';
import {getThemeNamespace,
        getThemeSheetPath,
        loadThemeHookManifest}   from '../../../src/util/Theme.mjs';
import VNodeUtil                             from '../../../src/util/VNode.mjs';
import MainContainerController               from './MainContainerController.mjs';
import NavigationList                        from './NavigationList.mjs';
import ReferenceArticle                      from './ReferenceArticle.mjs';
import ReferenceToolbar                      from './ReferenceToolbar.mjs';
import {foldClassMembers}                    from '../../../src/util/MemberFold.mjs';
import {experimentHref, experimentParam}     from './experimentRecipe.mjs';
import {fetchPractice, practiceDeclarations} from './practiceLinks.mjs';
import {
    SCHEMA_VERSION,
    assignIds,
    classExamples,
    renderClass,
    renderDescriptor,
    renderLanding,
    renderMember,
    renderProse,
    renderSearch,
    renderType,
    searchFieldAttributes,
    sourceLinkNode
} from './referenceRenderer.mjs';
import {
    findReferenceMatches,
    getAncestorChain,
    isListedClass,
    isSearchFocusKey,
    kindLabel,
    moveSearchIndex,
    routeKind
} from './referenceSearch.mjs';

const LOAD_ERROR_MISSING  = 'API reference data is missing. Run npm run generate-docs-json to build it.';
const LOAD_ERROR_OUTDATED = 'API reference data is outdated. Run npm run generate-docs-json to rebuild it.';
const LOAD_ERROR_TEXT     = 'The reference could not be loaded. Run npm run generate-docs-json and retry.';

const KNOWN_LOAD_ERRORS = new Set([LOAD_ERROR_MISSING, LOAD_ERROR_OUTDATED, LOAD_ERROR_TEXT]);

/**
 * @summary Reads compact own-members-only `schemaVersion: 2` API reference manifests inside the Neo
 * app worker, assembling ancestor and mixin shards on demand from canonical `docs/output/`.
 * @class Docs.view.MainContainer
 * @extends Neo.container.Base
 */
class MainContainer extends Container {
    /**
     * A slider reports each pixel, and each report renders the page.
     * @member {Object} delayable
     * @protected
     * @static
     */
    static delayable = {
        onExampleChange: {type: 'throttle', timer: 100}
    }

    static config = {
        /**
         * @member {String} className='Docs.view.MainContainer'
         * @protected
         */
        className: 'Docs.view.MainContainer',
        /**
         * @member {String[]} baseCls=['docs-shell', 'neo-container']
         */
        baseCls: ['docs-shell', 'neo-container'],
        /**
         * @member {Neo.controller.Component|null} controller=MainContainerController
         * @protected
         */
        controller: MainContainerController,
        /**
         * @member {Object[]} domListeners
         */
        domListeners: [{
            click   : 'onClearMemberFilter',
            delegate: '.member-filter-clear'
        }, {
            click   : 'onCopyCodeBlock',
            delegate: '.md-code-copy'
        }, {
            click   : 'onCopyExperiment',
            delegate: '.stage-copy-experiment'
        }, {
            delegate: '.member-filter-input',
            input   : 'onMemberFilterInput'
        }, {
            click   : 'onToggleInherited',
            delegate: '.inherited-toggle'
        }, {
            click   : 'onToggleMemberKind',
            delegate: '.member-kind-chip'
        }, {
            click   : 'onBrowseClasses',
            delegate: '.browse-classes'
        }, {
            click   : 'onCloseBrowser',
            delegate: '.result-link'
        }, {
            click   : 'onCloseBrowser',
            delegate: '.overview-link'
        }, {
            click   : 'onToggleProtected',
            delegate: '.protected-toggle'
        }, {
            click   : 'onSectionJump',
            delegate: '.section-jump'
        }, {
            click   : 'onResetExample',
            delegate: '.stage-reset'
        }, {
            click   : 'onToggleExampleWindow',
            delegate: '.stage-popout'
        }, {
            delegate: '.search-band',
            focusin : 'onSearchFocus',
            keydown : 'onSearchKey'
        }, {
            keydown: 'onContainerKey',
            vnodeId: 'document.body'
        }],
        /**
         * Page of a child app which can show a running example in a window of its own, relative to the host's page.
         * @member {String|null} exampleWindowUrl=null
         */
        exampleWindowUrl: null,
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                header: {
                    module     : ReferenceToolbar,
                    [mergeFrom]: 'toolbarConfig',
                    flex       : 'none'
                },
                workspace: {
                    module: Container,
                    layout: 'hbox',
                    flex  : 1,
                    cls   : ['reader-layout'],
                    items : [{
                        module   : Container,
                        tag      : 'nav',
                        cls      : ['reference-nav'],
                        reference: 'explorer',
                        width    : 276,
                        layout   : 'vbox',
                        items    : [{
                            module   : Component,
                            cls      : ['tree-heading'],
                            flex     : 'none',
                            reference: 'index'
                        }, {
                            module   : NavigationList,
                            flex     : 1,
                            listeners: {leafItemClick: 'up.onCloseBrowser'},
                            reference: 'tree'
                        }, {
                            module   : Component,
                            cls      : ['search-results'],
                            flex     : 1,
                            reference: 'results'
                        }]
                    }, {
                        module      : Splitter,
                        resizeTarget: 'previous',
                        size        : 4
                    }, {
                        module   : ReferenceArticle,
                        cls      : ['reference-content'],
                        flex     : 1,
                        listeners: {vnodeSync: 'up.onArticleVnodeSync'},
                        reference: 'article',
                        tag      : 'main'
                    }]
                }
            }
        },
        /**
         * @member {String} layout='vbox'
         * @reactive
         */
        layout: 'vbox',
        /**
         * Route prefix supplied by the standalone Docs (`#/reference/`) or Portal (`/docs/`) host.
         * @member {String} routePrefix='#/reference/'
         */
        routePrefix: '#/reference/',
        /**
         * Host-specific brand, appearance or navigation actions.
         * @member {Object|null} toolbarConfig_=null
         * @reactive
         */
        toolbarConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        }
    }

    activeMemberKinds = new Set()
    activeSearchIndex = 0
    article = null
    browsing = null
    catalog = null
    catalogClasses = new Map()
    codeBlocks = []
    copiedCodeIndex = null
    copyFeedbackTimer = null
    copyRequestId = 0
    currentClass = null
    currentMember = null
    error = ''
    /** @member {String|null} experimentRecipe=null */
    experimentRecipe = null
    /** @member {String} experimentSearch='' */
    experimentSearch = ''
    focusSelection = null
    headingFocusOnMount = null
    loaded = new Map()
    memberFilter = ''
    memberFilterFromInput = false
    pendingRoute = 0
    practiceEntries = null
    query = ''
    searchEntries = null
    searchRevealRequest = 0
    showInherited = true
    showProtected = false
    themeHookManifest = null
    treeCatalog = null

    /**
     * @summary Applies deferred heading focus once the reader is mounted.
     * @param {Boolean} value    Current mounted state.
     * @param {Boolean} oldValue Previous mounted state.
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (value) {
            let me           = this,
                focusRequest = me.headingFocusOnMount;

            me.headingFocusOnMount = null;

            if (focusRequest === me.pendingRoute && !me.isDestroyed) {
                me.focusRenderedHeading(focusRequest)
            }
        }
    }

    /**
     * @summary Refresh the theme carried by a lesson link without replacing the mounted example.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);

        let me  = this,
            key = me.currentMember ? me.currentMember.practiceKey : me.currentClass?.id;

        if (key && me.practiceEntries?.[key]) me.renderReference()
    }

    /**
     * @summary Collects all members on a class record across both flat `members[]` and categorized arrays.
     * @param {Object|null} record Class record.
     * @returns {Object[]}
     */
    allClassMembers(record) {
        if (!record) return [];
        if (Array.isArray(record.members)) return record.members;

        return [
            ...(record.configs   || []),
            ...(record.fields    || []),
            ...(record.accessors || []),
            ...(record.methods   || []),
            ...(record.events    || [])
        ]
    }

    /**
     * @summary Shares the viewed class through the active host router.
     * @param {String} classId Canonical class identifier.
     * @returns {String}
     */
    classHref(classId) {
        return (this.routePrefix || '#/') + encodeURIComponent(classId)
    }

    /**
     * @summary Clears any active code-copy feedback timer on teardown.
     * @param {...*} args
     */
    destroy(...args) {
        this.resetCopyFeedback();
        super.destroy(...args)
    }

    /**
     * @summary Resolves Docs assets against the Engine serving the worker, including an installed Engine.
     * @returns {URL}
     */
    get docsRoot() {
        return new URL('../../docs/', globalThis.location.href)
    }

    /**
     * @summary Collects the events of a class, inherited ones included, by name.
     * @param {Object} record Class record.
     * @returns {Object} `{access, href}` for each event
     */
    documentedEvents(record) {
        return Object.fromEntries(this.allClassMembers(record).filter(({kind}) => kind === 'event').map(member =>
            [member.name, {access: member.access, href: this.memberHref(record.id, member)}]))
    }

    /**
     * @summary Loads the list of all classes (`index.json`) and stores it for the navigation and the class pages.
     * Another address can arrive meanwhile, so callers compare `pendingRoute` afterwards.
     * @returns {Promise<void>}
     */
    async ensureCatalog() {
        let me      = this,
            catalog = await me.loadJson(new URL('index.json', me.referenceOutputBase).href);

        if (me.isDestroyed || me.catalog === catalog) return;

        me.set({
            catalog,
            catalogClasses : new Map((catalog.classes || []).map(entry => [entry.id, entry])),
            practiceEntries: null
        })
    }

    /**
     * @summary Lazily fetches the compact member search index (`search.json`) on first search interaction.
     * @returns {Promise<void>}
     */
    async ensureSearchIndex() {
        let me = this;

        if (me.searchEntries || !me.catalog?.searchIndexFile) return;

        let base = me.referenceOutputBase,
            url  = new URL(me.catalog.searchIndexFile, base).href;

        try {
            let data = await me.loadJson(url);

            if (!me.isDestroyed && Array.isArray(data?.entries)) {
                me.searchEntries = data.entries;
                me.query.trim() && me.renderNavigation()
            }
        } catch {
            // Class-level search from index.json stays available even if lazy search.json fails
        }
    }

    /**
     * @summary Uses the live demo for generated Docs and matches local examples to the reader's build.
     * @param {String} path Engine-relative example path.
     * @returns {{href: String, text: String}}
     */
    exampleLink(path) {
        let {docsRoot, windowId} = this,
            windowConfig         = Neo.windowConfigs?.[windowId],
            useLiveExample       = windowConfig?.docsUseLiveExamples ?? docsRoot.pathname.includes('/node_modules/neo.mjs/');

        if (useLiveExample) {
            return {href: new URL(path, 'https://neomjs.com/').href, text: 'Live example'}
        }

        let environment = windowConfig?.environment,
            exampleBase = environment === 'dist/production' || environment === 'dist/development'
                ? '../' + environment + '/'
                : '../';

        return {href: new URL(exampleBase + path, docsRoot).pathname, text: 'Example'}
    }

    /**
     * @summary Focuses the heading after the active card has a measurable DOM target.
     * @param {Number} request The reference request that owns this focus.
     * @returns {Promise<void>}
     * @protected
     */
    async focusRenderedHeading(request) {
        let me   = this,
            id   = me.headingId,
            rect = await me.waitForDomRect({id}).catch(() => null);

        if (rect?.width > 0 && rect.height > 0 && me.mounted && !me.isDestroyed && request === me.pendingRoute) {
            me.focus({id, modality: 'keyboard'})
        }
    }

    /**
     * @summary Resolves CSS custom-property theme hooks from the class record or runtime `theme-hooks.json`.
     * @param {Object} record Active class manifest record.
     * @returns {Object[]}
     */
    getClassThemeHooks(record) {
        let me = this;

        if (Array.isArray(record?.themeHooks) && record.themeHooks.length > 0) {
            return record.themeHooks
        }

        if (!me.themeHookManifest?.components || !record) {
            return []
        }

        let sheetClasses = new Set([record.id, ...(record.ancestors || []), ...(record.additionalThemeFiles || [])]),
            hooks        = new Map();

        for (let className of sheetClasses) {
            let file = getThemeSheetPath(getThemeNamespace(className));

            for (let hook of me.themeHookManifest.components[file] || []) {
                if (!hooks.has(hook.name)) {
                    hooks.set(hook.name, {className, file, ...hook})
                }
            }
        }

        return [...hooks.values()].sort((a, b) => a.name.localeCompare(b.name))
    }

    /**
     * @summary Identifies this reader's focus destination.
     * @returns {String}
     */
    get headingId() {
        return this.id + '__main-heading'
    }

    /**
     * @summary Includes protected members on request, and keeps a directly opened protected member discoverable.
     * @param {Object} member Member descriptor.
     * @returns {Boolean}
     */
    isVisibleMember(member) {
        let me = this;

        if (member.access === 'private') return false;
        return member.access !== 'protected' || me.showProtected || (me.currentMember && member.id === me.currentMember.id)
    }

    /**
     * @summary Distinguishes reactive configs from static configuration.
     * @param {Object} member Member descriptor.
     * @returns {String}
     */
    kindLabel(member) {
        return kindLabel(member)
    }

    /**
     * @summary Loads a class shard plus all catalog-listed ancestor (`parent`) and `mixins` shards on
     * demand via the session cache and assembles the effective merged member list without mutating
     * cached shards.
     * @param {String} classId Canonical class identifier.
     * @param {URL}    base    Resolved reference output base URL.
     * @returns {Promise<Object>}
     */
    async loadClassRecord(classId, base) {
        let me       = this,
            shardUrl = id => {
                let entry = me.catalogClasses.get(id),
                    file  = entry?.file || ('classes/' + encodeURIComponent(id) + '.json');

                return new URL(file, base).href
            };

        let chainIds  = [...getAncestorChain(me.catalogClasses, me.catalogClasses.get(classId)), classId],
            neededIds = new Set(chainIds),
            queue     = [...chainIds];

        while (queue.length) {
            let id    = queue.shift(),
                entry = me.catalogClasses.get(id);

            for (let mixinId of entry?.mixins || []) {
                if (mixinId && me.catalogClasses.has(mixinId) && !neededIds.has(mixinId)) {
                    neededIds.add(mixinId);
                    queue.push(mixinId)
                }
            }
        }

        let shardMap = new Map();
        await Promise.all([...neededIds].map(async id => {
            let shard = await me.loadJson(shardUrl(id));
            shardMap.set(id, shard)
        }));

        let declaration = practiceDeclarations(me.catalog?.practice),
            targetShard = shardMap.get(classId),
            chain       = chainIds.map(id => shardMap.get(id)).filter(Boolean),
            folded      = foldClassMembers({
                chain,
                getMembers  : shard => me.allClassMembers(shard),
                getMixins   : shard => shard.directMixins || me.catalogClasses.get(shard.id)?.mixins || [],
                resolveClass: id => shardMap.get(id),
                stampExtra  : (member, shard) => ({
                    declaringIsEngineSource: shard.isEngineSource,
                    declaringSourceRevision: shard.sourceRevision,
                    ...(declaration ? {practiceKey: declaration(member, shard)} : {})
                })
            });

        return {
            ...targetShard,
            members: folded.members
        }
    }

    /**
     * @summary Caches reference requests within one reader session, validating `schemaVersion === 2`
     * fail-closed on every read, distinguishing missing (`404`) from outdated manifests, and allowing
     * failed reads to retry.
     * @param {String} path Absolute or worker-relative JSON URL.
     * @returns {Promise<Object>}
     */
    loadJson(path) {
        let me = this;

        if (!me.loaded.has(path)) {
            let request = fetch(path).then(async response => {
                if (response.status === 404) throw new Error(LOAD_ERROR_MISSING);
                if (!response.ok) throw new Error(LOAD_ERROR_TEXT);

                let data = await response.json();

                if (data?.schemaVersion !== SCHEMA_VERSION) throw new Error(LOAD_ERROR_OUTDATED);

                return data
            }).catch(error => {
                me.loaded.delete(path);
                throw error instanceof Error && KNOWN_LOAD_ERRORS.has(error.message) ? error : new Error(LOAD_ERROR_TEXT)
            });

            me.loaded.set(path, request)
        }

        return me.loaded.get(path)
    }

    /**
     * @summary Load lessons once per index after rendering the article. Ignore a late
     * response when navigation, teardown or an index replacement has intervened.
     * @param {String} key Declaring API
     * @param {Number} request Active route generation
     * @returns {Promise<void>}
     * @protected
     */
    async loadPractice(key, request) {
        let me      = this,
            binding = me.catalog?.practice;

        if (me.practiceEntries || !key || !Array.isArray(binding?.keys) || !binding.keys.includes(key)) return;

        if (!me.loaded.has(binding)) {
            me.loaded.set(binding, fetchPractice(me.referenceOutputBase, binding))
        }

        let entries = await me.loaded.get(binding);
        if (me.isDestroyed || me.pendingRoute !== request || me.catalog?.practice !== binding) return;

        if (entries) {
            me.practiceEntries = entries;
            me.renderReference()
        }
    }

    /**
     * @summary Lazily loads `theme-hooks.json` once per reader instance for the Theme Hooks section.
     * @returns {Promise<void>}
     */
    async loadThemeHooks() {
        let me       = this,
            manifest = await loadThemeHookManifest(Neo.windowConfigs?.[me.windowId] || Neo.config);

        if (me.isDestroyed || !manifest) return;

        me.themeHookManifest = manifest;
        me.currentClass && !me.currentMember && me.renderReference()
    }

    /**
     * @summary Finds classes and members from `index.json` + lazy `search.json` without fetching class records.
     * @returns {Object[]}
     */
    get matches() {
        let me = this;

        return findReferenceMatches({
            catalog      : me.catalog,
            query        : me.query,
            searchEntries: me.searchEntries,
            showProtected: me.showProtected
        })
    }

    /**
     * @summary Identifies the input that regains focus when the clear button disappears.
     * @returns {String}
     */
    get memberFilterId() {
        return this.id + '__member-filter'
    }

    /**
     * @summary Provides a copyable link to a class member route.
     * @param {String} classId Canonical class identifier.
     * @param {Object} member  Member record containing `kind`, `name` and `static`.
     * @returns {String}
     */
    memberHref(classId, member) {
        return this.classHref(classId) + '/' + [routeKind(member), member.name].map(encodeURIComponent).join('/')
    }

    /**
     * @summary Keeps an in-flight article render from reverting the member-filter vnode behind newer keystrokes.
     * @param {Object}        data
     * @param {Object[]|null} data.deltas
     * @protected
     */
    onArticleVnodeSync({deltas}) {
        let me = this;

        if (me.memberFilterFromInput) {
            let inputId = me.memberFilterId;

            if (!deltas || deltas.some(delta => delta.id === inputId && (delta.action === 'removeNode' || Object.hasOwn(delta.attributes || {}, 'value')))) {
                me.memberFilterFromInput = false
            } else {
                me.syncMemberFilterInput()
            }
        }
    }

    /**
     * @summary Toggle the same navigation pane at narrow widths.
     */
    onBrowseClasses() {
        this.setBrowserOpen(!this.browsing)
    }

    /**
     * @summary Restores all member kinds and clears the text filter on the open class.
     */
    onClearMemberFilter() {
        let me = this;

        me.resetMemberFilters();
        me.renderReference();
        me.focus(me.memberFilterId)
    }

    /**
     * @summary Dismiss the drawer even when choosing the already active route.
     */
    onCloseBrowser() {
        if (this.browsing) this.setBrowserOpen(false)
    }

    /**
     * @summary Paints the chrome while the first route fetches its data and primes theme hooks.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.article = me.getReference('article');
        me.loadThemeHooks();
        me.renderReference()
    }

    /**
     * @summary Jumps focus into the search box when slash is pressed outside text controls, while the reader is on the page.
     * @param {Object} data DOM keydown event payload.
     */
    onContainerKey(data) {
        if (this.mounted && isSearchFocusKey(data)) {
            this.getReference('search').focus({modality: 'keyboard'})
        }
    }

    /**
     * @summary Copies a rendered fenced Markdown code block via the main-thread clipboard bridge.
     * @param {Object} data DOM click event payload.
     * @returns {Promise<void>}
     */
    async onCopyCodeBlock(data) {
        let me  = this,
            idx = Number(data?.target?.data?.codeIndex);

        if (!Number.isInteger(idx) || idx < 0 || idx >= me.codeBlocks.length) return;

        let code     = me.codeBlocks[idx],
            classId  = me.currentClass?.id || null,
            memberId = me.currentMember ? `${me.currentMember.kind}:${me.currentMember.name}` : null,
            routeId  = me.pendingRoute,
            request  = me.copyRequestId = (me.copyRequestId || 0) + 1,
            copied   = await Neo.main.DomAccess.writeClipboardText({
                text    : code,
                windowId: me.windowId
            });

        if (!copied || me.isDestroyed || request !== me.copyRequestId || routeId !== me.pendingRoute) return;

        let currentMemberId = me.currentMember ? `${me.currentMember.kind}:${me.currentMember.name}` : null;

        if ((me.currentClass?.id || null) !== classId || currentMemberId !== memberId || me.codeBlocks[idx] !== code) return;

        if (me.copyFeedbackTimer) {
            clearTimeout(me.copyFeedbackTimer)
        }

        me.copiedCodeIndex = idx;
        me.renderReference();

        me.copyFeedbackTimer = setTimeout(() => {
            me.copyFeedbackTimer = null;

            if (!me.isDestroyed && request === me.copyRequestId && me.copiedCodeIndex === idx) {
                me.copiedCodeIndex = null;
                me.renderReference()
            }
        }, 2000)
    }

    /**
     * @summary Copies only the explicit configuration recipe, not an application session or the current URL wholesale.
     * @returns {Promise<void>}
     */
    async onCopyExperiment() {
        let me      = this,
            [stage] = me.article.items,
            recipe  = stage?.getExperimentRecipe().recipe,
            base    = Neo.windowConfigs?.[me.windowId]?.url?.href;

        if (!recipe || !base || me.currentMember) return;

        let link = experimentHref(base, me.classHref(me.currentClass.id), me.experimentSearch, recipe),
            copied;

        try {
            copied = await Neo.main.DomAccess.writeClipboardText({text: link, windowId: me.windowId})
        } catch {
            copied = false
        }

        if (me.isDestroyed || stage !== me.article.items[0]) return;

        let currentRecipe = stage.getExperimentRecipe().recipe;

        stage.experimentStatus       = copied
            ? (currentRecipe === recipe ? 'Experiment link copied.' : 'Previous configuration copied.')
            : 'The experiment link could not be copied.';
        stage.experimentStatusRecipe = currentRecipe;
        me.renderReference()
    }

    /**
     * @summary Shows the fields, the code and the marks for the component as it is now.
     */
    onExampleChange() {
        let [stage] = this.article.items;

        if (stage?.experimentStatus && stage.experimentStatusRecipe !== stage.getExperimentRecipe().recipe) {
            stage.experimentStatus       = '';
            stage.experimentStatusRecipe = null
        }

        this.renderReference()
    }

    /**
     * @summary Leaves the links alone on a page whose example does not run.
     */
    onExampleError() {
        this.article.clearExample();
        this.renderReference()
    }

    /**
     * @summary Filters the current class without loading the global search index.
     * @param {Object} data DOM input event payload.
     */
    onMemberFilterInput({value}) {
        let me = this;

        me.memberFilter          = value || '';
        me.memberFilterFromInput = true;
        me.syncMemberFilterInput();
        me.renderReference()
    }

    /**
     * @summary Runs the example anew, which also undoes what a visitor did inside its component.
     */
    onResetExample() {
        let {article}                                                                                    = this,
            [{classId, configs, documentedEvents, example, experimentEnabled, showProtected, windowUrl}] = article.items;

        article.clearExample();
        article.showExample(example, {classId, configs, documentedEvents, experimentEnabled, showProtected, windowUrl});
        this.renderReference()
    }

    /**
     * @summary Filters the search index as the user types, and shows the class tree again once the field is empty.
     * @param {Object}      data Change event of the search field.
     * @param {String|null} data.value
     */
    onSearchChange({value}) {
        let me = this;

        me.set({
            activeSearchIndex  : 0,
            query              : value || '',
            searchRevealRequest: (me.searchRevealRequest || 0) + 1
        });
        me.ensureSearchIndex();
        me.setBrowserOpen(Boolean(me.query.trim()));
        if (me.query.trim()) {
            me.revealActiveSearchResult(0, me.renderNavigation({selection: me.matches}))
        } else {
            me.renderNavigation()
        }
    }

    /**
     * @summary Primes lazy `search.json` when the user focuses the search input.
     */
    onSearchFocus() {
        let me = this;

        me.ensureSearchIndex();
        if (me.query.trim()) me.setBrowserOpen(true)
    }

    /**
     * @summary Moves through search results by keyboard and opens the highlighted match, keeping modality `'keyboard'`.
     * @param {Object} data DOM keydown event payload.
     */
    onSearchKey({key}) {
        if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(key)) return;

        let me      = this,
            matches = me.matches;

        if (key === 'ArrowDown' || key === 'ArrowUp') {
            if (matches.length) {
                let nextIndex = moveSearchIndex({current: me.activeSearchIndex, count: matches.length, key});

                me.activeSearchIndex = nextIndex;
                me.revealActiveSearchResult(nextIndex, me.renderNavigation({selection: matches}))
            }
            return
        }

        if (key === 'Escape') {
            me.getReference('search').clear();
            return
        }

        let match = matches[Math.min(me.activeSearchIndex, Math.max(matches.length - 1, 0))] || matches[0];

        if (key === 'Enter' && match) {
            let {currentClass, currentMember} = me,
                href                          = me.resultHref(match);

            if (currentClass && href === me.resultHref({...currentMember, classId: currentClass.id})) {
                if (me.browsing) me.setBrowserOpen(false);
                me.focus({id: me.headingId, modality: 'keyboard'});
                return
            }

            me.focusSelection = href;
            Neo.Main.setRoute({value: href.replace(/^#/, ''), windowId: me.windowId})
        }
    }

    /**
     * @summary Scrolls the active class page smoothly to the selected section anchor.
     * @param {Object} data DOM click event payload.
     */
    onSectionJump(data) {
        let targetId = data?.target?.data?.sectionTarget;

        if (targetId) {
            Neo.main.DomAccess.scrollIntoView({
                behavior: 'smooth',
                id      : targetId,
                windowId: this.windowId
            })
        }
    }

    /**
     * @summary Moves the running component into a window of its own, or back.
     */
    onToggleExampleWindow() {
        this.article.items[0].toggleWindow()
    }

    /**
     * @summary Toggles inherited members on the class overview page.
     */
    onToggleInherited() {
        let me = this;

        me.showInherited = !me.showInherited;
        me.renderReference()
    }

    /**
     * @summary Selects member kinds independently. An empty selection shows every kind.
     * @param {Object} data DOM click event payload.
     */
    onToggleMemberKind({target}) {
        let me    = this,
            kinds = me.activeMemberKinds,
            kind  = target.data.kind;

        if (kinds.has(kind)) {
            kinds.delete(kind)
        } else {
            kinds.add(kind)
        }

        me.renderReference()
    }

    /**
     * @summary Toggles protected members without invalidating direct links.
     */
    onToggleProtected() {
        let me      = this,
            [stage] = me.article.items;

        me.showProtected = !me.showProtected;

        if (stage) {
            stage.showProtected = me.showProtected
        }

        me.renderReference()
    }

    /**
     * @summary Loads the selected reference from `docs/output/`, preserving filters within one class
     * and the URL on missing or unsupported manifests. A JSDoc link does not name the kind of its member:
     * `member` stands for any kind, and `static` for the static member of a name that an instance may share.
     * @param {Object} [route={}] Route selection (`{classId, kind, memberId, search, recipe, historyKey}`), with the member as
     * `memberHref()` writes it into the address.
     * @returns {Promise<void>}
     */
    async openMember({classId = null, kind = null, memberId = null, search = '', recipe, historyKey = null}={}) {
        let me             = this,
            focusAfterOpen = me.focusSelection === me.classHref(classId) + (memberId ? `/${kind}/${memberId}` : ''),
            request        = ++me.pendingRoute,
            base           = me.referenceOutputBase;

        if (kind === 'member') kind = null;

        let recipes = new URLSearchParams(search).getAll(experimentParam);

        me.experimentSearch = search;
        me.experimentRecipe = memberId ? null : recipe !== undefined ? recipe : recipes.length === 1 ? recipes[0] : recipes.length ? '' : null;

        if (me.experimentRecipe?.length > 1536) me.experimentRecipe = '';

        me.resetCopyFeedback();
        me.set({error: '', focusSelection: null});

        // Honor optional query flags persisted via route.search or zero-RPC Neo.windowConfigs[windowId].url.search
        if (search) {
            let params = new URLSearchParams(search);
            if (params.get('protected') === '1') me.showProtected = true;
            if (params.get('inherited') === '0') me.showInherited = false
        }

        try {
            await me.ensureCatalog();

            if (request !== me.pendingRoute) return;

            if (!classId) {
                me.set({currentClass: null, currentMember: null});
                me.renderReference(historyKey);
                return
            }

            if (!me.catalogClasses.has(classId)) {
                me.showMissing();
                return
            }

            let currentClass = await me.loadClassRecord(classId, base);

            if (request !== me.pendingRoute) return;

            let members       = me.allClassMembers(currentClass),
                currentMember = memberId
                    ? members.find(member => encodeURIComponent(member.name) === memberId &&
                        (!kind || (kind === 'static' ? member.static : member.kind === kind))) || null
                    : null;

            if (me.currentClass?.id !== classId) {
                me.resetMemberFilters()
            }

            me.set({currentClass, currentMember});

            if (memberId && !me.currentMember) {
                me.error = 'This member was not found in the API reference.'
            }
        } catch (error) {
            if (request !== me.pendingRoute) return;
            me.set({currentClass: null, currentMember: null, error: error?.message || LOAD_ERROR_TEXT})
        }

        me.renderReference(historyKey);

        if (me.catalog?.practice && !me.error && me.currentClass) {
            me.loadPractice(me.currentMember ? me.currentMember.practiceKey : me.currentClass.id, request)
        }

        if (focusAfterOpen && !me.error && me.currentClass) {
            if (!me.mounted) {
                me.headingFocusOnMount = request;
                return
            }

            await me.promiseUpdate();

            if (request === me.pendingRoute && !me.isDestroyed) {
                await me.focusRenderedHeading(request)
            }
        }
    }

    /**
     * @summary Names the page in sight for the title of the window: `columns - Neo.grid.Container`.
     * @returns {String} Empty on the landing page, and when nothing was found.
     */
    get pageTitle() {
        let {currentClass, currentMember, error} = this;

        return error ? '' : [currentMember?.name, currentClass?.id].filter(Boolean).join(' - ')
    }

    /**
     * @summary Resolves the generated `docs/output/` directory across Engine source,
     * `dist/esm`, `dist/development`, `dist/production`, `neomjs/pages`, and `npx neo-app --docs`.
     * @returns {URL}
     */
    get referenceOutputBase() {
        let url      = new URL(globalThis.location.href),
            pathname = url.pathname,
            rootPath;

        if (pathname.includes('/node_modules/neo.mjs/src/worker/')) {
            rootPath = pathname.slice(0, pathname.indexOf('/node_modules/neo.mjs/src/worker/') + 1)
        } else if (pathname.includes('/src/worker/')) {
            rootPath = pathname.slice(0, pathname.indexOf('/src/worker/') + 1)
        } else {
            rootPath = pathname.slice(0, pathname.lastIndexOf('/') + 1)
        }

        return new URL(rootPath + 'docs/output/', url.origin)
    }

    /**
     * @summary Registers a rendered fenced code block so its copy button can look up the dedented source text.
     * @param {String} code Dedented code block text.
     * @returns {Number}
     */
    registerCodeBlock(code) {
        this.codeBlocks.push(code);
        return this.codeBlocks.length - 1
    }

    /**
     * @summary Renders class overview VDOM.
     * @param {Object} record Active class manifest record.
     * @returns {Object[]}
     */
    renderClass(record) {
        return renderClass(this, record)
    }

    /**
     * @summary Shows only descriptor facts the producer could resolve.
     * @param {Object|null} descriptor Config descriptor metadata.
     * @returns {Object[]}
     */
    renderDescriptor(descriptor) {
        return renderDescriptor(descriptor)
    }

    /**
     * @summary Renders the landing overview when no class is selected.
     * @returns {Object[]}
     */
    renderLanding() {
        return renderLanding(this)
    }

    /**
     * @summary Renders a selected member's API facts, provenance, and verified/unverified Source link.
     * @returns {Object[]}
     */
    renderMember() {
        return renderMember(this)
    }

    /**
     * @summary Update only the navigation pane while typing in global search.
     * @param {Object} [options]
     * @param {Boolean} [options.changed=false] The class or member route changed.
     * @param {Object[]} [options.selection] Reuse the matches that determined a keyboard or input selection.
     * @returns {Promise|undefined} The update that paints a pending selection.
     * @protected
     */
    renderNavigation({changed=false, selection}={}) {
        let me        = this,
            searching = Boolean(me.query.trim()),
            matches   = selection || (searching ? me.matches : []),
            search    = me.getReference('search'),
            explorer  = me.getReference('explorer'),
            tree      = explorer.getReference('tree'),
            index     = explorer.getReference('index'),
            results   = explorer.getReference('results'),
            classId   = me.currentClass?.id,
            reveal    = changed || tree.hidden;

        Object.assign(search.getInputEl(), searchFieldAttributes(me, matches));
        search.update();
        explorer.changeVdomRootKey('aria-label', searching ? 'Search results' : 'API classes');
        tree.hidden    = searching;
        index.hidden   = searching;
        results.hidden = !searching;

        if (searching) {
            results.vdom.cn = me.renderSearch(matches);

            if (selection) return results.promiseUpdate();

            results.update();
            return
        }

        if (me.catalog && me.treeCatalog !== me.catalog) {
            tree.loadCatalog(me);
            me.treeCatalog = me.catalog;
            reveal = true
        }

        if (reveal) {
            index.vdom.cn = [{
                tag           : 'a',
                cls           : ['overview-link'],
                href          : me.usesPathname ? '/docs' : '#/reference',
                'aria-current': !classId && !me.error ? 'page' : null,
                cn            : [{tag: 'span', 'aria-hidden': 'true', cls: ['fa-solid', 'fa-book-open']}, {tag: 'span', text: 'Overview'}]
            }, {
                tag: 'h2',
                cn : [{tag: 'span', text: 'Classes'}, {tag: 'span', text: String([...me.catalogClasses.values()].filter(isListedClass).length)}]
            }];
            index.update();

            if (classId && tree.store.get(classId)) {
                tree.selectionModel.select(tree.store.get(classId));
                tree.expandAndScrollToItem(classId)
            } else {
                tree.selectionModel.deselectAll()
            }
        }
    }

    /**
     * @summary Renders comment links and inline code as text or known reference routes.
     * @param {String} text Authored markdown/JSDoc prose.
     * @returns {Object[]}
     */
    renderProse(text) {
        return renderProse(this, text)
    }

    /**
     * @summary Projects the reader's current reference and live search results into semantic HTML.
     * @param {String|null} [historyKey] Browser entry on navigation. Omit for an in-place update.
     */
    renderReference(historyKey) {
        let me                                     = this,
            {article, currentClass, currentMember} = me,
            route                                  = [currentClass?.id, currentMember && routeKind(currentMember), currentMember?.name],
            changed                                = article.enterPage(JSON.stringify([...route, me.error, me.experimentRecipe]), historyKey),
            page                                   = me.error || !me.catalog ? 'message' : currentMember ? 'member' : currentClass ? 'class' : 'landing',
            status                                 = !me.error && currentClass ? currentClass.id + ', ' + (currentMember
                ? kindLabel(currentMember) + ' ' + currentMember.name
                : 'class reference') : '';

        if (changed) {
            article.clearExample();

            if (page === 'class') {
                let [example] = classExamples(currentClass);

                article.showExample(example, {
                    classId         : currentClass.ancestors?.includes('Neo.component.Abstract') ? currentClass.id : null,
                    // The rows describe this class, so they have no place for the controls of another one
                    configs          : example?.module === currentClass.id && example.configs || [],
                    documentedEvents : me.documentedEvents(currentClass),
                    experimentEnabled: currentClass.isEngineSource === true && example?.module === currentClass.id,
                    experimentRecipe : me.experimentRecipe,
                    showProtected    : me.showProtected,
                    windowUrl        : me.exampleWindowUrl
                })
            }

            me.setBrowserOpen(false)
        }

        if (changed || me.query.trim() || me.catalog !== me.treeCatalog) {
            me.renderNavigation({changed})
        }

        me.codeBlocks = [];
        article.vdom.cn = [
            {tag: 'p', role: 'status', cls: ['route-status'], 'aria-live': 'polite', 'aria-atomic': 'true', text: status},
            {
                id : [me.id, page, ...route].filter(Boolean).join('/'),
                cls: ['docs-' + page],
                cn : me.renderMember()
            }
        ];
        assignIds(article.vdom);

        if (changed && me.mounted) {
            article.updatePage().catch(error => {
                if (error !== Neo.isDestroyed) throw error
            })
        } else {
            article.update()
        }
    }

    /**
     * @summary Renders search results.
     * @param {Object[]} results Ranked search results.
     * @returns {Object[]}
     */
    renderSearch(results) {
        return renderSearch(this, results)
    }

    /**
     * @summary Links known classes using producer-supplied spans without parsing type syntax in the reader.
     * @param {String}   text            Authored type expression text.
     * @param {Object[]} [references=[]] Producer-supplied class-reference spans.
     * @returns {Object}
     */
    renderType(text, references=[]) {
        return renderType(this, text, references)
    }

    /**
     * @summary Invalidates in-flight clipboard requests and clears active copy confirmation feedback.
     * @protected
     */
    resetCopyFeedback() {
        let me = this;

        me.copyRequestId = (me.copyRequestId || 0) + 1;

        if (me.copyFeedbackTimer) {
            clearTimeout(me.copyFeedbackTimer);
            me.copyFeedbackTimer = null
        }

        me.copiedCodeIndex = null
    }

    /**
     * @summary Resets class-local filters without changing the sidebar or visibility preferences.
     */
    resetMemberFilters() {
        this.set({
            activeMemberKinds    : new Set(),
            memberFilter         : '',
            memberFilterFromInput: false
        })
    }

    /**
     * @summary Shares the same route for clicking and keyboard selection.
     * @param {Object} result Search result object.
     * @returns {String}
     */
    resultHref(result) {
        return result.kind ? this.memberHref(result.classId, result) : this.classHref(result.classId)
    }

    /**
     * @summary Scrolls the active search option into view inside `.result-list` without moving input focus.
     * @param {Number} index Active zero-based option index inside the rendered listbox.
     * @param {Promise} [update] The render that owns this selection.
     * @returns {Promise<void>}
     * @protected
     */
    async revealActiveSearchResult(index, update) {
        let me      = this,
            id      = me.id + '__result-' + index,
            request = me.searchRevealRequest = (me.searchRevealRequest || 0) + 1;

        if (update) {
            try {
                await update
            } catch (error) {
                if (error === Neo.isDestroyed || me.isDestroyed) return;
                throw error
            }
        }

        if (me.isDestroyed || request !== me.searchRevealRequest || me.activeSearchIndex !== index || !me.query.trim()) return;

        Neo.main.DomAccess.scrollIntoView({
            behavior: 'auto',
            block   : 'nearest',
            id,
            inline  : 'nearest',
            windowId: me.windowId
        })
    }

    /**
     * @summary Keep the fixed disclosure in sync with the narrow-screen pane.
     * @param {Boolean} open
     * @protected
     */
    setBrowserOpen(open) {
        let me = this;

        if (me.browsing === open) return;

        let browse = me.getReference('browse');

        me.browsing = open;
        me.toggleCls('browse-open', open);
        browse.changeVdomRootKey('aria-expanded', String(open));
        browse.iconCls = open ? 'fa-solid fa-xmark' : 'fa-solid fa-bars';

        if (open && !me.query.trim() && me.currentClass && me.treeCatalog === me.catalog) {
            me.getReference('tree').expandAndScrollToItem(me.currentClass.id)
        }
    }

    /**
     * @summary Keeps navigation usable on an unknown class or route while preserving the attempted URL.
     */
    showMissing() {
        let me = this;

        me.pendingRoute++;
        me.resetCopyFeedback();
        me.set({currentClass: null, currentMember: null, error: 'This reference was not found in the API reference.', focusSelection: null});
        me.renderReference(null)
    }

    /**
     * @summary Builds a verified GitHub blob link, local workspace source link, or unverified source badge.
     * @param {Object} data Source link parameters.
     * @returns {Object|null}
     */
    sourceLinkNode(data) {
        return sourceLinkNode(this, data)
    }

    /**
     * @summary The browser already applied the edit. Mirror it in the previous vnode so the diff
     * doesn't send the value back over newer keystrokes.
     * @protected
     */
    syncMemberFilterInput() {
        let me    = this,
            input = VNodeUtil.find(me.article?.vnode ?? me.vnode, me.memberFilterId)?.vnode;

        if (input) {
            input.attributes.value = me.memberFilter
        }
    }

    /**
     * @summary Distinguishes pathname routes from hash routes with or without a view prefix.
     * @returns {Boolean}
     */
    get usesPathname() {
        return this.routePrefix?.startsWith('/') === true
    }
}

export default Neo.setupClass(MainContainer);
