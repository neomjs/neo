import Component               from '../../../src/component/Base.mjs';
import {getThemeNamespace,
        getThemeSheetPath,
        loadThemeHookManifest} from '../../../src/util/Theme.mjs';
import VNodeUtil               from '../../../src/util/VNode.mjs';
import MainContainerController from './MainContainerController.mjs';
import {foldClassMembers}      from './memberFold.mjs';
import {
    SCHEMA_VERSION,
    buildReferenceVdom,
    renderClass,
    renderClasses,
    renderDescriptor,
    renderLanding,
    renderMember,
    renderProse,
    renderSearch,
    renderType,
    sourceLinkNode
} from './referenceRenderer.mjs';
import {
    findReferenceMatches,
    getAncestorChain,
    indexMembers,
    isSearchFocusKey,
    kindLabel,
    moveSearchIndex
} from './referenceSearch.mjs';

const LOAD_ERROR_MISSING  = 'API reference data is missing. Run npm run generate-docs-json to build it.';
const LOAD_ERROR_OUTDATED = 'API reference data is outdated. Run npm run generate-docs-json to rebuild it.';
const LOAD_ERROR_TEXT     = 'The reference could not be loaded. Run npm run generate-docs-json and retry.';

const KNOWN_LOAD_ERRORS = new Set([LOAD_ERROR_MISSING, LOAD_ERROR_OUTDATED, LOAD_ERROR_TEXT]);

/**
 * @summary Reads compact own-members-only `schemaVersion: 2` API reference manifests inside the Neo
 * app worker, assembling ancestor and mixin shards on demand from canonical `docs/output/`.
 * @class Docs.preview.MainContainer
 * @extends Neo.component.Base
 */
class MainContainer extends Component {
    static config = {
        /**
         * @member {String} className='Docs.preview.MainContainer'
         * @protected
         */
        className: 'Docs.preview.MainContainer',
        /**
         * @member {String[]} baseCls=['docs-shell']
         */
        baseCls: ['docs-shell'],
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
            delegate: '.member-filter-input',
            input   : 'onMemberFilterInput'
        }, {
            click   : 'onToggleInherited',
            delegate: '.inherited-toggle'
        }, {
            click   : 'onToggleMemberKind',
            delegate: '.member-kind-chip'
        }, {
            click   : 'onToggleNamespace',
            delegate: '.ns-toggle'
        }, {
            click   : 'onToggleProtected',
            delegate: '.protected-toggle'
        }, {
            click   : 'onSectionJump',
            delegate: '.section-jump'
        }, {
            delegate: '.reference-search',
            focusin : 'onSearchFocus',
            input   : 'onSearchInput',
            keydown : 'onSearchKey'
        }, {
            keydown: 'onContainerKey'
        }],
        /**
         * Route prefix supplied by the standalone Docs (`#/reference/`) or Portal (`/docs-preview/`) host.
         * @member {String} routePrefix='#/reference/'
         */
        routePrefix: '#/reference/',
        /**
         * @member {Object} _vdom={'data-neo-worker-keys': '/'}
         * @protected
         */
        _vdom: {'data-neo-worker-keys': '/'}
    }

    activeMemberKinds = new Set()
    activeSearchIndex = 0
    catalog = null
    catalogClasses = new Map()
    codeBlocks = []
    copiedCodeIndex = null
    copyFeedbackTimer = null
    copyRequestId = 0
    currentClass = null
    currentMember = null
    error = ''
    expandedNamespaces = new Set()
    focusSelection = null
    headingFocusOnMount = null
    loaded = new Map()
    memberFilter = ''
    memberFilterFromInput = false
    pendingRoute = 0
    query = ''
    searchEntries = null
    searchRevealRequest = 0
    showInherited = true
    showProtected = false
    themeHookManifest = null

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
     * @summary Keeps a render that started before the latest keystroke from restoring an older input value.
     * @param {Object[]|null} deltas
     * @protected
     */
    afterVnodeSync(deltas) {
        super.afterVnodeSync(deltas);

        if (this.memberFilterFromInput) {
            this.syncMemberFilterInput()
        }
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
                me.query.trim() && me.renderReference()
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
     * @summary Rehydrates visible slots from an inline declaration index without duplicating them in cold JSON.
     * @param {Object} entry Class index entry.
     * @returns {Object[]}
     */
    indexMembers(entry) {
        return indexMembers(this.catalogClasses, entry)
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

        let targetShard = shardMap.get(classId),
            chain       = chainIds.map(id => shardMap.get(id)).filter(Boolean),
            folded      = foldClassMembers({
                chain,
                getMembers  : shard => me.allClassMembers(shard),
                getMixins   : shard => shard.directMixins || me.catalogClasses.get(shard.id)?.mixins || [],
                resolveClass: id => shardMap.get(id),
                stampExtra  : (member, shard) => ({
                    declaringIsEngineSource: shard.isEngineSource,
                    declaringSourceRevision: shard.sourceRevision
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
            catalog        : me.catalog,
            catalogClasses : me.catalogClasses,
            isVisibleMember: member => me.isVisibleMember(member),
            query          : me.query,
            searchEntries  : me.searchEntries,
            showProtected  : me.showProtected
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
     * @param {Object} member  Member record containing `kind` and `name`.
     * @returns {String}
     */
    memberHref(classId, {kind, name}) {
        return this.classHref(classId) + '/' + [kind, name].map(encodeURIComponent).join('/')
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
     * @summary Paints the chrome while the first route fetches its data and primes theme hooks.
     */
    onConstructed() {
        super.onConstructed();
        this.loadThemeHooks();
        this.renderReference()
    }

    /**
     * @summary Jumps focus into the search box when slash is pressed outside text controls.
     * @param {Object} data DOM keydown event payload.
     */
    onContainerKey(data) {
        if (isSearchFocusKey(data)) {
            this.focus({id: this.id + '__search', modality: 'keyboard'})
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
     * @summary Primes lazy `search.json` when the user focuses the search input.
     */
    onSearchFocus() {
        this.ensureSearchIndex()
    }

    /**
     * @summary Filters the search index as the user types.
     * @param {Object} data DOM input event payload.
     */
    onSearchInput({value}) {
        let me = this;

        me.set({
            activeSearchIndex  : 0,
            query              : value || '',
            searchRevealRequest: (me.searchRevealRequest || 0) + 1
        });
        me.ensureSearchIndex();
        me.renderReference();
        me.query.trim() && me.revealActiveSearchResult(0)
    }

    /**
     * @summary Moves through search results by keyboard and opens the highlighted match, keeping modality `'keyboard'`.
     * @param {Object} data DOM keydown event payload.
     */
    onSearchKey({key}) {
        let me      = this,
            matches = me.matches;

        if (key === 'ArrowDown' || key === 'ArrowUp') {
            if (matches.length) {
                let nextIndex = moveSearchIndex({current: me.activeSearchIndex, count: matches.length, key});

                me.activeSearchIndex = nextIndex;
                me.renderReference();
                me.revealActiveSearchResult(nextIndex)
            }
            return
        }

        if (key === 'Escape') {
            if (!me.query && me.activeSearchIndex === 0) return;
            me.set({
                activeSearchIndex  : 0,
                query              : '',
                searchRevealRequest: (me.searchRevealRequest || 0) + 1
            });
            me.renderReference();
            return
        }

        let match = matches[Math.min(me.activeSearchIndex, Math.max(matches.length - 1, 0))] || matches[0];

        if (key === 'Enter' && match) {
            let selection = {
                classId : match.classId,
                kind    : match.kind || null,
                memberId: match.kind ? match.name : null
            };

            if (me.currentClass?.id === selection.classId &&
                (me.currentMember?.kind || null) === selection.kind &&
                (me.currentMember?.name || null) === selection.memberId) {
                me.focus({id: me.headingId, modality: 'keyboard'});
                return
            }

            me.focusSelection = selection;
            Neo.Main.setRoute({value: me.resultHref(match).replace(/^#/, ''), windowId: me.windowId})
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
     * @summary Expands or collapses one namespace branch in the left class tree.
     * @param {Object} data DOM click event payload.
     */
    onToggleNamespace(data) {
        let me = this,
            ns = data?.target?.data?.namespace;

        if (!ns) return;

        if (me.expandedNamespaces.has(ns)) {
            me.expandedNamespaces.delete(ns)
        } else {
            me.expandedNamespaces.add(ns)
        }

        me.renderReference()
    }

    /**
     * @summary Toggles protected members without invalidating direct links.
     */
    onToggleProtected() {
        let me = this;

        me.showProtected = !me.showProtected;
        me.renderReference()
    }

    /**
     * @summary Loads the selected reference from `docs/output/`, preserving filters within one class
     * and the URL on missing or unsupported manifests.
     * @param {Object} [route={}] Route selection (`{classId, kind, memberId, search}`).
     * @returns {Promise<void>}
     */
    async openMember({classId = null, kind = null, memberId = null, search = ''}={}) {
        let me             = this,
            focusSelection = me.focusSelection,
            focusAfterOpen = Boolean(focusSelection &&
                focusSelection.classId === classId &&
                focusSelection.kind === (kind || null) &&
                focusSelection.memberId === (memberId || null)),
            request        = ++me.pendingRoute,
            base           = me.referenceOutputBase;

        me.resetCopyFeedback();
        me.set({error: '', focusSelection: null});

        // Honor optional query flags persisted via route.search or zero-RPC Neo.windowConfigs[windowId].url.search
        if (search) {
            let params = new URLSearchParams(search);
            if (params.get('protected') === '1') me.showProtected = true;
            if (params.get('inherited') === '0') me.showInherited = false
        }

        try {
            let catalog = await me.loadJson(new URL('index.json', base).href);

            if (request !== me.pendingRoute) return;

            if (me.catalog !== catalog) {
                let classes = catalog.classes || [];
                me.set({
                    catalog,
                    catalogClasses: new Map(classes.map(entry => [entry.id, entry]))
                })
            }

            if (!classId) {
                me.set({currentClass: null, currentMember: null});
                me.renderReference();
                return
            }

            if (!me.catalogClasses.has(classId)) {
                me.showMissing();
                return
            }

            let entry        = me.catalogClasses.get(classId),
                currentClass = await me.loadClassRecord(classId, base);

            if (request !== me.pendingRoute) return;

            if (entry?.namespace) {
                me.expandedNamespaces.add(entry.namespace)
            }

            let members       = me.allClassMembers(currentClass),
                currentMember = memberId
                    ? members.find(member => member.name === memberId && (!kind || member.kind === kind)) || null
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

        me.renderReference();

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
     * @summary Renders the collapsible namespace tree for all catalog classes.
     * @returns {Object[]}
     */
    renderClasses() {
        return renderClasses(this)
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
     * @summary Renders comment links and inline code as text or known reference routes.
     * @param {String} text Authored markdown/JSDoc prose.
     * @returns {Object[]}
     */
    renderProse(text) {
        return renderProse(this, text)
    }

    /**
     * @summary Projects the reader's current reference and live search results into semantic HTML.
     */
    renderReference() {
        let me = this;

        me.codeBlocks = [];
        me.vdom.cn    = buildReferenceVdom(me);
        me.update()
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
     * @returns {Promise<void>}
     * @protected
     */
    async revealActiveSearchResult(index) {
        let me      = this,
            request = me.searchRevealRequest = (me.searchRevealRequest || 0) + 1;

        if (typeof me.promiseUpdate === 'function' && me.mounted) {
            await me.promiseUpdate()
        }

        if (me.isDestroyed || request !== me.searchRevealRequest || me.activeSearchIndex !== index || !me.query.trim()) return;

        Neo.main?.DomAccess?.scrollIntoView?.({
            behavior: 'auto',
            block   : 'nearest',
            id      : me.id + '__result-' + index,
            inline  : 'nearest',
            windowId: me.windowId
        })
    }

    /**
     * @summary Keeps navigation usable on an unknown class or route while preserving the attempted URL.
     */
    showMissing() {
        let me = this;

        me.pendingRoute++;
        me.resetCopyFeedback();
        me.set({currentClass: null, currentMember: null, error: 'This reference was not found in the API reference.', focusSelection: null});
        me.renderReference()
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
            input = VNodeUtil.find(me.vnode, me.memberFilterId)?.vnode;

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
