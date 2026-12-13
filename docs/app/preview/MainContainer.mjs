import Component               from '../../../src/component/Base.mjs';
import {getThemeNamespace,
        getThemeSheetPath,
        loadThemeHookManifest} from '../../../src/util/Theme.mjs';
import StringUtil              from '../../../src/util/String.mjs';
import MainContainerController from './MainContainerController.mjs';

const kindLabels = {
    accessor      : 'Accessor',
    config        : 'Config',
    event         : 'Event',
    field         : 'Field',
    getter        : 'Getter',
    method        : 'Method',
    'static-field': 'Static field'
};

const codeToKind = {
    a : 'accessor',
    c : 'config',
    e : 'event',
    f : 'field',
    g : 'getter',
    m : 'method',
    sf: 'static-field'
};

const accessCodeMap = {
    p: 'public',
    r: 'protected',
    v: 'private'
};

const featuredClasses = [
    'Neo.core.Base',
    'Neo.component.Base',
    'Neo.container.Base',
    'Neo.button.Base',
    'Neo.button.Split',
    'Neo.grid.Container',
    'Neo.grid.View',
    'Neo.data.Store',
    'Neo.state.Provider'
];

const SCHEMA_VERSION      = 2;
const LOAD_ERROR_MISSING  = 'API reference data is missing. Run npm run generate-docs-json to build it.';
const LOAD_ERROR_OUTDATED = 'API reference data is outdated. Run npm run generate-docs-json to rebuild it.';
const LOAD_ERROR_TEXT     = 'The reference could not be loaded. Run npm run generate-docs-json and retry.';

const KNOWN_LOAD_ERRORS = new Set([LOAD_ERROR_MISSING, LOAD_ERROR_OUTDATED, LOAD_ERROR_TEXT]);

/**
 * @summary Reads compact own-members-only `schemaVersion: 2` API reference manifests inside the Neo
 * app worker, assembling ancestor and mixin shards on demand without fetching legacy `all.json`.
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
         * @member {Object} domListeners
         */
        domListeners: {
            click  : [
                {delegate: '.inherited-toggle', fn: 'onToggleInherited'},
                {delegate: '.ns-toggle',        fn: 'onToggleNamespace'},
                {delegate: '.protected-toggle', fn: 'onToggleProtected'},
                {delegate: '.section-jump',     fn: 'onSectionJump'}
            ],
            focusin: {delegate: '.reference-search', fn: 'onSearchFocus'},
            input  : {delegate: '.reference-search', fn: 'onSearchInput'},
            keydown: {delegate: '.reference-search', fn: 'onSearchKey'}
        },
        /**
         * Route prefix supplied by the standalone Docs (`#/reference/`) or Portal (`/docs-preview/`) host.
         * @member {String} routePrefix='#/reference/'
         */
        routePrefix: '#/reference/',
        /**
         * @member {Object} _vdom={}
         * @protected
         */
        _vdom: {}
    }

    catalog = null
    catalogClasses = new Map()
    currentClass = null
    currentMember = null
    error = ''
    expandedNamespaces = new Set()
    focusSelection = null
    headingFocusOnMount = null
    loaded = new Map()
    pendingRoute = 0
    query = ''
    searchEntries = null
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
        let me      = this,
            visited = new Set(),
            slots   = new Map();

        for (let owner = entry; owner && !visited.has(owner.id); owner = me.catalogClasses.get(owner.parent)) {
            visited.add(owner.id);
            for (let member of owner.members || []) {
                let key = member.kind + '/' + member.name;
                if (!slots.has(key)) slots.set(key, member)
            }
        }

        return [...slots.values()]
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
        return member.reactive && member.kind === 'config' ? 'Reactive config' : kindLabels[member.kind] || member.kind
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
            },
            chainIds = [],
            seenUp   = new Set();

        for (let id = classId; id && !seenUp.has(id); id = me.catalogClasses.get(id)?.parent) {
            seenUp.add(id);
            if (id === classId || me.catalogClasses.has(id)) {
                chainIds.push(id)
            }
        }
        chainIds.reverse();

        let neededIds = new Set(chainIds),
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
            if (entry?.parent && me.catalogClasses.has(entry.parent) && !neededIds.has(entry.parent)) {
                neededIds.add(entry.parent);
                queue.push(entry.parent)
            }
        }

        let shardMap = new Map();
        await Promise.all([...neededIds].map(async id => {
            let shard = await me.loadJson(shardUrl(id));
            shardMap.set(id, shard)
        }));

        let targetShard = shardMap.get(classId);
        if (chainIds.length === 1 && !targetShard?.directMixins?.length && !me.catalogClasses.get(classId)?.mixins?.length) {
            return targetShard
        }

        let slots   = new Map(),
            slotKey = member => {
                let group = member.kind === 'field' || member.kind === 'static-field' ? 'field'
                    : member.kind === 'getter' || member.kind === 'accessor' ? 'accessor'
                    : member.kind;

                return `${group}:${member.static ? 'static:' : ''}${member.name}`
            },
            stampFrom = (member, shard, overrides = {}) => ({
                ...member,
                declaringClass         : member.declaringClass || shard.id,
                declaringIsEngineSource: shard.isEngineSource,
                declaringSourceRevision: shard.sourceRevision,
                ...overrides
            }),
            applyMixin = (mixinId, installedOn, visitedMixins) => {
                if (!mixinId || visitedMixins.has(mixinId) || !shardMap.has(mixinId)) return;
                visitedMixins.add(mixinId);

                let mixinChain = [],
                    seenMixin  = new Set();

                for (let cur = mixinId; cur && !seenMixin.has(cur) && shardMap.has(cur); cur = me.catalogClasses.get(cur)?.parent) {
                    seenMixin.add(cur);
                    mixinChain.push(cur)
                }
                mixinChain.reverse();

                for (let stepId of mixinChain) {
                    let mixinShard = shardMap.get(stepId);
                    for (let member of me.allClassMembers(mixinShard)) {
                        let key  = slotKey(member),
                            prev = slots.get(key);

                        slots.set(key, stampFrom(member, mixinShard, {
                            installedOn,
                            overrides : member.overrides ?? (prev ? prev.declaringClass : null),
                            provenance: {declaringClass: stepId, installedOn, via: 'mixin'},
                            reactive  : member.kind === 'config' ? Boolean(member.reactive || member.declaresReactivity || prev?.reactive) : member.reactive
                        }))
                    }
                    for (let nested of mixinShard.directMixins || me.catalogClasses.get(stepId)?.mixins || []) {
                        applyMixin(nested, installedOn, visitedMixins)
                    }
                }
            };

        for (let stepId of chainIds) {
            let shard = shardMap.get(stepId);
            if (!shard) continue;

            let isOwn = stepId === classId;
            for (let member of me.allClassMembers(shard)) {
                let key  = slotKey(member),
                    prev = slots.get(key);

                slots.set(key, stampFrom(member, shard, {
                    overrides : member.overrides ?? (prev ? prev.declaringClass : null),
                    provenance: isOwn ? (member.provenance || {declaringClass: stepId, via: 'own'}) : {declaringClass: stepId, via: 'extends'},
                    reactive  : member.kind === 'config' ? Boolean(member.reactive || member.declaresReactivity || prev?.reactive) : member.reactive
                }))
            }

            let stepMixins = shard.directMixins || me.catalogClasses.get(stepId)?.mixins || [];
            for (let mixinId of stepMixins) {
                applyMixin(mixinId, stepId, new Set())
            }
        }

        let mergedMembers   = [...slots.values()].sort((a, b) => a.name.localeCompare(b.name) || Number(Boolean(a.static)) - Number(Boolean(b.static))),
            instanceMethods = new Set(mergedMembers.filter(m => m.kind === 'method' && !m.static).map(m => m.name));

        for (let member of mergedMembers) {
            if (member.kind === 'config' && member.reactive) {
                let pascal = member.name.charAt(0).toUpperCase() + member.name.slice(1),
                    hooks  = ['beforeGet', 'beforeSet', 'afterSet'].map(prefix => prefix + pascal).filter(name => instanceMethods.has(name));

                if (hooks.length !== (member.hooks?.length || 0)) {
                    member.hooks = hooks
                }
            }
        }

        return {
            ...targetShard,
            members: mergedMembers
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
        let me    = this,
            query = me.query.trim().toLowerCase();

        if (!query || !me.catalog) return [];

        let classes      = me.catalog.classes || [],
            tokens       = query.split(/\s+/).filter(Boolean),
            matchesAll   = haystack => tokens.every(token => haystack.includes(token)),
            classMatches = classes
                .filter(entry => matchesAll((entry.id + ' ' + (entry.ntype || '') + ' ' + (entry.summary || '')).toLowerCase()))
                .map(entry => ({classId: entry.id, kind: null, name: entry.id})),
            memberMatches = [];

        if (Array.isArray(me.searchEntries)) {
            let byClassIdx = new Map(),
                seen       = new Set(),
                pushTuple  = (classId, tuple) => {
                    let [, kindCode, name, sourceKey, accCode, flags] = tuple,
                        access                                        = accessCodeMap[accCode] || 'public';

                    if (access === 'private') return;
                    if (access === 'protected' && !me.showProtected) return;

                    let kind     = codeToKind[kindCode] || kindCode,
                        key      = classId + '#' + kind + '/' + name,
                        reactive = Boolean(flags & 1),
                        label    = reactive && kind === 'config' ? 'reactive config' : (kindLabels[kind] || kind).toLowerCase(),
                        haystack = (classId + ' ' + name + ' ' + (sourceKey || '') + ' ' + label).toLowerCase();

                    if (!seen.has(key) && matchesAll(haystack)) {
                        seen.add(key);
                        memberMatches.push({access, classId, kind, name, reactive})
                    }
                };

            for (let tuple of me.searchEntries) {
                let classIdx = tuple[0],
                    entry    = classes[classIdx];

                if (!entry) continue;

                let bucket = byClassIdx.get(classIdx);
                if (!bucket) {
                    bucket = [];
                    byClassIdx.set(classIdx, bucket)
                }
                bucket.push(tuple);
                pushTuple(entry.id, tuple)
            }

            if (tokens.length > 1) {
                let classIndexById = new Map(classes.map((entry, idx) => [entry.id, idx]));

                for (let entry of classes) {
                    let idLower = (entry.id + ' ' + (entry.ntype || '')).toLowerCase();
                    if (!tokens.some(token => idLower.includes(token))) continue;

                    let visited = new Set([entry.id]),
                        queue   = [];

                    if (entry.parent) queue.push(entry.parent);
                    for (let mixinId of entry.mixins || []) queue.push(mixinId);

                    while (queue.length) {
                        let sourceId = queue.shift();
                        if (!sourceId || visited.has(sourceId)) continue;
                        visited.add(sourceId);

                        let srcIdx = classIndexById.get(sourceId);
                        if (srcIdx !== undefined) {
                            for (let tuple of byClassIdx.get(srcIdx) || []) {
                                pushTuple(entry.id, tuple)
                            }
                            let srcEntry = classes[srcIdx];
                            if (srcEntry?.parent) queue.push(srcEntry.parent);
                            for (let mixinId of srcEntry?.mixins || []) queue.push(mixinId)
                        }
                    }
                }
            }
        } else {
            for (let entry of classes) {
                for (let member of me.indexMembers(entry)) {
                    let haystack = (entry.id + ' ' + member.name + ' ' + me.kindLabel(member)).toLowerCase();

                    if (me.isVisibleMember(member) && matchesAll(haystack)) {
                        memberMatches.push({classId: entry.id, ...member})
                    }
                }
            }
        }

        return [...classMatches, ...memberMatches]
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
     * @summary Paints the chrome while the first route fetches its data and primes theme hooks.
     */
    onConstructed() {
        super.onConstructed();
        this.loadThemeHooks();
        this.renderReference()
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

        me.query = value || '';
        me.ensureSearchIndex();
        me.renderReference()
    }

    /**
     * @summary Opens the first matching class or member by keyboard, keeping modality `'keyboard'`.
     * @param {Object} data DOM keydown event payload.
     */
    onSearchKey({key}) {
        let me    = this,
            first = me.matches[0];

        if (key === 'Enter' && first) {
            let selection = {
                classId : first.classId,
                kind    : first.kind || null,
                memberId: first.kind ? first.name : null
            };

            if (me.currentClass?.id === selection.classId &&
                (me.currentMember?.kind || null) === selection.kind &&
                (me.currentMember?.name || null) === selection.memberId) {
                me.focus({id: me.headingId, modality: 'keyboard'});
                return
            }

            me.focusSelection = selection;
            Neo.Main.setRoute({value: me.resultHref(first).replace(/^#/, ''), windowId: me.windowId})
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
     * @summary Loads the catalog and selected class/member (or landing view) from generated
     * `docs/output/reference-preview/`, failing closed while preserving URL/hash on missing or
     * unsupported manifests.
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

            me.set({currentClass, currentMember});

            if (memberId && !me.currentMember) {
                me.error = 'This member is outside the preview.'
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
     * @summary Resolves the generated `docs/output/reference-preview/` directory across Engine source,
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

        return new URL(rootPath + 'docs/output/reference-preview/', url.origin)
    }

    /**
     * @summary Presents class overview documentation with on-page section navigation and dedicated
     * Configs, Fields, Accessors, Methods, Events, and Theme Hooks sections.
     * @param {Object} record Active class manifest record.
     * @returns {Object[]}
     */
    renderClass(record) {
        let me         = this,
            allMembers = me.allClassMembers(record),
            filterFn   = m => me.isVisibleMember(m) && (me.showInherited || !m.declaringClass || m.declaringClass === record.id),
            configs    = (record.configs   || allMembers.filter(m => m.kind === 'config')).filter(filterFn),
            fields     = (record.fields    || allMembers.filter(m => m.kind === 'field' || m.kind === 'static-field')).filter(filterFn),
            accessors  = (record.accessors || allMembers.filter(m => m.kind === 'getter' || m.kind === 'accessor')).filter(filterFn),
            methods    = (record.methods   || allMembers.filter(m => m.kind === 'method')).filter(filterFn),
            events     = (record.events    || allMembers.filter(m => m.kind === 'event')).filter(filterFn),
            themeHooks = me.getClassThemeHooks(record),
            sections   = [
                {id: me.id + '__sec-configs',    items: configs,    label: 'Configs'},
                {id: me.id + '__sec-fields',     items: fields,     label: 'Fields'},
                {id: me.id + '__sec-accessors',  items: accessors,  label: 'Accessors'},
                {id: me.id + '__sec-methods',    items: methods,    label: 'Methods'},
                {id: me.id + '__sec-events',     items: events,     label: 'Events'},
                {id: me.id + '__sec-themehooks', items: themeHooks, label: 'Theme Hooks', isThemeHook: true}
            ].filter(sec => sec.items.length > 0),
            sourceNode  = me.sourceLinkNode({line: record.line, record, sourcePath: record.source || record.repoPath});

        return [
            {tag: 'p', cls: ['class-path'], text: record.namespace || record.root || 'API'},
            {tag: 'h1', id: me.headingId, tabindex: -1, text: record.id},
            ...(record.ntype || record.singleton ? [{
                cls: ['class-badges'],
                cn : [
                    ...(record.ntype ? [{tag: 'span', cls: ['badge'], text: `ntype: ${record.ntype}`}] : []),
                    ...(record.singleton ? [{tag: 'span', cls: ['badge', 'badge-accent'], text: 'singleton'}] : [])
                ]
            }] : []),
            ...(record.description ? [{tag: 'p', cls: ['summary'], cn: me.renderProse(record.description)}] : []),
            ...(record.parent ? [{
                tag: 'p',
                cls: ['extends-line'],
                cn : [
                    {tag: 'span', text: 'Extends '},
                    me.catalogClasses.has(record.parent)
                        ? {tag: 'a', href: me.classHref(record.parent), text: record.parent}
                        : {tag: 'code', text: record.parent}
                ]
            }] : record.parentBinding?.symbol ? [{
                tag: 'p',
                cls: ['extends-line'],
                cn : [{tag: 'span', text: 'Extends '}, {tag: 'code', text: record.parentBinding.symbol}]
            }] : []),
            ...(record.mixins?.length ? [{
                tag: 'p',
                cls: ['mixins-line'],
                cn : [
                    {tag: 'span', text: 'Mixins: '},
                    ...record.mixins.flatMap((mixin, idx) => {
                        let mixinId = typeof mixin === 'string' ? mixin : (mixin.classId || mixin.symbol),
                            node    = me.catalogClasses.has(mixinId)
                                ? {tag: 'a', href: me.classHref(mixinId), text: mixinId}
                                : {tag: 'code', text: mixinId};

                        return idx > 0 ? [{tag: 'span', text: ', '}, node] : [node]
                    })
                ]
            }] : []),
            ...(sections.length ? [{
                tag         : 'nav',
                'aria-label': 'On this page',
                cls         : ['section-toc'],
                cn          : sections.map(sec => ({
                    tag : 'button',
                    cls : ['section-jump'],
                    data: {sectionTarget: sec.id},
                    text: `${sec.label} (${sec.items.length})`,
                    type: 'button'
                }))
            }] : []),
            ...sections.flatMap(sec => [
                {tag: 'h2', id: sec.id, cls: ['section-heading'], text: `${sec.label} (${sec.items.length})`},
                sec.isThemeHook
                    ? {
                        tag: 'ul',
                        cls: ['member-cards'],
                        cn : sec.items.map(hook => ({
                            tag: 'li',
                            cls: ['member-card'],
                            cn : [
                                {tag: 'code', text: hook.name},
                                ...(hook.roles?.length ? [{tag: 'small', text: '→ ' + hook.roles.join(', ')}] : []),
                                {tag: 'small', text: hook.className}
                            ]
                        }))
                    }
                    : {
                        tag: 'ul',
                        cls: ['member-cards'],
                        cn : sec.items.map(member => {
                            let snippet = member.summary || (member.description ? member.description.split(/\n\s*\n/)[0] : '');

                            return {
                                tag: 'li',
                                cls: ['member-card'],
                                cn : [
                                    {
                                        cls: ['member-card-head'],
                                        cn : [
                                            {tag: 'a', href: me.memberHref(record.id, member), text: member.name},
                                            ...(member.reactive && member.kind === 'config' ? [{tag: 'span', cls: ['badge', 'badge-accent'], text: 'reactive'}] : []),
                                            ...(member.static ? [{tag: 'span', cls: ['badge'], text: 'static'}] : []),
                                            ...(member.readOnly ? [{tag: 'span', cls: ['badge'], text: 'readonly'}] : []),
                                            ...(member.declaringClass && member.declaringClass !== record.id
                                                ? [{tag: 'span', cls: ['badge', 'badge-muted'], text: member.installedOn ? 'mixin' : 'inherited'}]
                                                : [])
                                        ]
                                    },
                                    ...(member.type ? [{cls: ['member-card-type'], cn: [me.renderType(member.type, member.typeReferences)]}] : []),
                                    ...(snippet ? [{tag: 'p', cls: ['member-card-summary'], cn: me.renderProse(snippet)}] : [])
                                ]
                            }
                        })
                    }
            ]),
            ...(sourceNode ? [{tag: 'nav', 'aria-label': 'Class source', cls: ['member-resources'], cn: [sourceNode]}] : [])
        ]
    }

    /**
     * @summary Renders the collapsible namespace tree for all catalog classes.
     * @returns {Object[]}
     */
    renderClasses() {
        let me      = this,
            classes = me.catalog?.classes ?? [],
            groups  = new Map();

        if (!classes.length) {
            return [{tag: 'h2', text: 'Classes'}]
        }

        for (let entry of classes) {
            let ns = entry.namespace || entry.root || 'Core';
            if (!groups.has(ns)) groups.set(ns, []);
            groups.get(ns).push(entry)
        }

        let autoExpandAll = groups.size <= 12,
            isEngineNs    = ns => ns === 'Neo' || ns.startsWith('Neo.'),
            sortedGroups  = [...groups.entries()].sort(([a], [b]) =>
                Number(isEngineNs(b)) - Number(isEngineNs(a)) || a.localeCompare(b)
            );

        return [
            {tag: 'h2', text: `Classes (${classes.length})`},
            ...sortedGroups.map(([ns, entries]) => {
                let expanded = autoExpandAll || me.expandedNamespaces.has(ns) ||
                    entries.some(entry => entry.id === me.currentClass?.id);

                return {
                    tag: 'section',
                    cls: ['ns-group'],
                    cn : [
                        {
                            tag            : 'button',
                            'aria-expanded': String(expanded),
                            cls            : ['ns-toggle'],
                            data           : {namespace: ns},
                            text           : `${expanded ? '▾' : '▸'} ${ns} (${entries.length})`,
                            type           : 'button'
                        },
                        ...(expanded ? entries.map(entry => ({
                            tag           : 'a',
                            'aria-current': me.currentClass?.id === entry.id && !me.currentMember ? 'page' : null,
                            cls           : ['member-link'],
                            href          : me.classHref(entry.id),
                            cn            : [
                                {tag: 'span', text: entry.name || entry.id},
                                ...(entry.ntype ? [{tag: 'small', text: entry.ntype}] : [])
                            ]
                        })) : [])
                    ]
                }
            })
        ]
    }

    /**
     * @summary Shows only descriptor facts the producer could resolve.
     * @param {Object|null} descriptor Config descriptor metadata.
     * @returns {Object[]}
     */
    renderDescriptor(descriptor) {
        if (!descriptor) return [];

        let options = Object.entries(descriptor.options ?? {}),
            sources = descriptor.mergeFrom ?? [],
            rows    = [
                ...options.flatMap(([label, fact]) => [
                    {tag: 'dt', text: label},
                    {tag: 'dd', cn: [{tag: 'code', text: fact.state === 'literal' ? JSON.stringify(fact.value) : fact.state === 'callable' ? 'Callable' : 'Unresolved'}]}
                ]),
                ...sources.flatMap(({path, source}) => [
                    {tag: 'dt', cn: [{tag: 'code', text: path.join('.')}]},
                    {tag: 'dd', cn: [{tag: 'code', text: source.state === 'literal' ? String(source.value) : 'Unresolved'}]}
                ])
            ];

        return rows.length ? [{tag: 'h2', text: 'Descriptor'}, {tag: 'dl', cls: ['facts'], cn: rows}] : []
    }

    /**
     * @summary Renders the landing overview when `/docs-preview` or `#/reference` has no selected class.
     * @returns {Object[]}
     */
    renderLanding() {
        let me       = this,
            counts   = me.catalog?.counts,
            featured = featuredClasses.filter(id => me.catalogClasses.has(id));

        return [
            {tag: 'p', cls: ['class-path'], text: `Option E Preview · schemaVersion ${SCHEMA_VERSION}`},
            {tag: 'h1', id: me.headingId, tabindex: -1, text: 'Neo.mjs API Reference'},
            {tag: 'p', cls: ['summary'], text: 'AST-canonical configs, reactive hooks, descriptors, inherited mixins, authored events, and theme hooks — loaded on demand without all.json.'},
            ...(counts ? [{
                cls: ['landing-stats'],
                cn : [
                    {cls: ['stat-card'], cn: [{tag: 'strong', text: String(counts.classes)},  {tag: 'span', text: 'Classes'}]},
                    {cls: ['stat-card'], cn: [{tag: 'strong', text: String(counts.configs)},  {tag: 'span', text: 'Configs'}]},
                    {cls: ['stat-card'], cn: [{tag: 'strong', text: String(counts.methods)},  {tag: 'span', text: 'Methods'}]},
                    {cls: ['stat-card'], cn: [{tag: 'strong', text: String(counts.events)},   {tag: 'span', text: 'Events'}]}
                ]
            }] : []),
            ...(featured.length ? [
                {tag: 'h2', text: 'Core entrypoints'},
                {
                    tag: 'ul',
                    cls: ['landing-grid'],
                    cn : featured.map(id => {
                        let entry = me.catalogClasses.get(id);
                        return {
                            tag: 'li',
                            cls: ['landing-card'],
                            cn : [
                                {tag: 'a', href: me.classHref(id), text: id},
                                ...(entry?.summary ? [{tag: 'p', text: entry.summary}] : [])
                            ]
                        }
                    })
                }
            ] : [])
        ]
    }

    /**
     * @summary Renders a selected member's API facts, provenance, and verified/unverified Source link.
     * @returns {Object[]}
     */
    renderMember() {
        let me                                                    = this,
            {catalog, currentClass, currentMember: member, error} = me;

        if (error) {
            return [{tag: 'p', role: 'alert', text: error}]
        }

        if (!catalog) {
            return [{tag: 'p', role: 'status', text: 'Loading reference…'}]
        }

        if (!currentClass) {
            return me.renderLanding()
        }

        if (!member) {
            return me.renderClass(currentClass)
        }

        let inherited     = Boolean(member.declaringClass && member.declaringClass !== currentClass.id),
            fromMixin     = Boolean(member.installedOn && member.installedOn !== member.declaringClass),
            type          = Array.isArray(member.type) ? member.type.join(' | ') : member.type,
            parameters    = member.kind === 'method' ? member.params ?? member.payload : member.payload,
            defaultState  = member.default?.state,
            sourceNode    = me.sourceLinkNode({line: member.source?.line, member, record: currentClass, sourcePath: member.source?.path}),
            memberExample = currentClass.examples?.[0]?.path,
            payload       = parameters || [];

        return [
            {tag: 'p', cls: ['class-path'], cn: [{tag: 'a', href: me.classHref(currentClass.id), text: currentClass.id}]},
            {tag: 'h1', id: me.headingId, tabindex: -1, text: member.name},
            {tag: 'p', cls: ['member-kind'], text: me.kindLabel(member)},
            ...(member.description ? [{tag: 'p', cls: ['summary'], cn: me.renderProse(member.description)}] : []),
            {tag: 'dl', cls: ['facts'], cn: [
                ...(member.signature ? [{tag: 'dt', text: 'Signature'}, {tag: 'dd', cn: [{tag: 'code', text: member.signature}]}] : []),
                ...(type ? [{tag: 'dt', text: 'Type'}, {tag: 'dd', cls: ['reference-type'], cn: [me.renderType(type, member.typeReferences)]}] : []),
                ...(member.readOnly ? [{tag: 'dt', text: 'Mutability'}, {tag: 'dd', text: 'Read only'}] : []),
                ...(member.overrides ? [{tag: 'dt', text: 'Overrides'}, {tag: 'dd', cn: [
                    {tag: 'a', href: me.memberHref(member.overrides, member), text: member.overrides}
                ]}] : []),
                ...(defaultState === 'literal' ? [{tag: 'dt', text: 'Default'}, {
                    tag: 'dd', cn: [{tag: 'code', text: JSON.stringify(member.default.value)}]
                }] : []),
                ...(defaultState === 'computed' ? [{tag: 'dt', text: 'Value'}, {tag: 'dd', text: 'Computed at runtime'}] : []),
                ...(defaultState === 'unresolved' ? [{tag: 'dt', text: 'Default'}, {tag: 'dd', text: 'Unresolved from source'}] : []),
                ...(member.access && member.access !== 'public' ? [{tag: 'dt', text: 'Access'}, {
                    tag: 'dd', text: member.access
                }] : []),
                {tag: 'dt', text: fromMixin ? 'From mixin' : inherited ? 'Inherited from' : 'Declared in'},
                {tag: 'dd', cn: inherited
                    ? [{tag: 'a', href: me.memberHref(member.declaringClass, member), text: member.declaringClass}]
                    : [{tag: 'code', text: member.declaringClass || currentClass.id}]},
                ...(fromMixin ? [
                    {tag: 'dt', text: 'Installed on'},
                    {tag: 'dd', cn: currentClass.id === member.installedOn
                        ? [{tag: 'code', text: member.installedOn}]
                        : [{tag: 'a', href: me.memberHref(member.installedOn, member), text: member.installedOn}]}
                ] : [])
            ]},
            ...(member.hooks?.length ? [{tag: 'h2', text: 'Lifecycle hooks'}, {tag: 'ul', cn: member.hooks.map(hook => ({tag: 'li', cn: [{tag: 'code', text: hook}]}))}] : []),
            ...me.renderDescriptor(member.descriptor),
            ...(member.eventProvenance ? [{tag: 'p', cls: ['event-origin'], text: member.eventProvenance.placement === 'inline'
                ? 'Inline event comment in ' + member.eventProvenance.method
                : 'File-tail event comment'}] : []),
            ...(payload.length ? [
                {tag: 'h2', text: member.kind === 'event' ? 'Event payload' : 'Parameters'},
                {tag: 'dl', cls: ['payload'], cn: payload.flatMap(field => [
                    {tag: 'dt', cn: [{tag: 'code', text: field.name}, ...(field.type ? [{tag: 'small', cn: [me.renderType(field.type, field.typeReferences)]}] : [])]},
                    {tag: 'dd', cn: me.renderProse(field.description || '—')}
                ])}
            ] : []),
            ...(member.returns?.length ? [{tag: 'h2', text: 'Returns'}, {tag: 'ul', cn: member.returns.map(result => ({tag: 'li', cn: [
                me.renderType(result.type, result.typeReferences), ...(result.description ? [{tag: 'span', cn: me.renderProse(' ' + result.description)}] : [])
            ]}))}] : []),
            {tag: 'nav', 'aria-label': 'Related resources', cls: ['member-resources'], cn: [
                ...(sourceNode ? [sourceNode] : []),
                ...(memberExample ? [{tag: 'a', ...me.exampleLink(memberExample)}] : [])
            ]}
        ]
    }

    /**
     * @summary Renders comment links and inline code as text or known reference routes.
     * @param {String} text Authored markdown/JSDoc prose.
     * @returns {Object[]}
     */
    renderProse(text) {
        let me    = this,
            start = 0,
            nodes = [];

        for (let match of text.matchAll(/\{@link\s+([^|\s}]+)(?:\s*\|\s*([^}]+)|\s+([^}]+))?\}|\x60([^\x60\n]+)\x60/g)) {
            let [full, target, pipeLabel, spaceLabel, code] = match;
            if (match.index > start) nodes.push({tag: 'span', text: text.slice(start, match.index)});

            if (code) {
                nodes.push({tag: 'code', text: code})
            } else {
                let [owner, memberId] = target.split('#'),
                    entry             = me.catalogClasses.get(owner || me.currentClass?.id),
                    member            = memberId && me.indexMembers(entry).find(item => item.name === memberId),
                    label             = pipeLabel || spaceLabel || target;

                nodes.push(member
                    ? {tag: 'a', href: me.memberHref(entry.id, member), text: label}
                    : entry && !memberId ? {tag: 'a', href: me.classHref(entry.id), text: label} : {tag: 'code', text: label})
            }

            start = match.index + full.length
        }

        if (start < text.length) nodes.push({tag: 'span', text: text.slice(start)});

        return nodes
    }

    /**
     * @summary Projects the reader's current reference and live search results into semantic HTML.
     */
    renderReference() {
        let me                            = this,
            searchId                      = me.id + '__search',
            hasQuery                      = Boolean(me.query.trim()),
            results                       = hasQuery ? me.matches : [],
            {currentClass, currentMember} = me,
            brandHref                     = me.usesPathname ? '/docs-preview' : '#/reference',
            legacyHref                    = StringUtil.toRouteHref(me.usesPathname ? '/docs' : '/', me.windowId),
            routeStatus                   = !me.error && currentClass ? currentClass.id + ', ' + (currentMember
                ? me.kindLabel(currentMember) + ' ' + currentMember.name
                : 'class reference') : '';

        me.vdom.cn = [{
            tag          : 'p',
            role         : 'status',
            cls          : ['route-status'],
            'aria-live'  : 'polite',
            'aria-atomic': 'true',
            text         : routeStatus
        }, {
            tag: 'header',
            cls: ['top-bar'],
            cn : [
                {tag: 'a', cls: ['brand'], href: brandHref, text: 'Neo API Reference'},
                {
                    tag         : 'nav',
                    'aria-label': 'Reference links',
                    cls         : ['top-links'],
                    cn          : [
                        {tag: 'a', href: legacyHref, text: 'Current API Docs'}
                    ]
                }
            ]
        }, {
            cls: ['search-band'],
            cn : [
                {tag: 'label', cls: ['search-label'], for: searchId, text: 'Search API'},
                {tag: 'input', id: searchId, cls: ['reference-search'], autocomplete: 'off', placeholder: 'Class or member', type: 'search', value: me.query},
                {tag: 'button', 'aria-pressed': String(me.showInherited), cls: ['inherited-toggle'], type: 'button', text: 'Show inherited'},
                {tag: 'button', 'aria-pressed': String(me.showProtected), cls: ['protected-toggle'], type: 'button', text: 'Show protected'}
            ]
        }, {
            cls: ['reader-layout'],
            cn : [{
                tag         : 'nav',
                'aria-label': hasQuery ? 'Search results' : 'API classes',
                cls         : ['reference-nav'],
                cn          : hasQuery ? me.renderSearch(results) : me.renderClasses()
            }, {
                tag: 'main',
                cls: ['reference-content'],
                cn : me.renderMember()
            }]
        }];
        me.update()
    }

    /**
     * @summary Renders search results (capped cleanly at 60 rows for instant UI responsiveness).
     * @param {Object[]} results Ranked search results.
     * @returns {Object[]}
     */
    renderSearch(results) {
        let me      = this,
            visible = results.slice(0, 60);

        return [
            {tag: 'h2', text: 'Search results'},
            {tag: 'p', 'aria-live': 'polite', cls: ['result-count'], text: results.length === 1 ? '1 match' : results.length + ' matches'},
            ...visible.map(result => ({
                tag : 'a',
                cls : ['result-link'],
                href: me.resultHref(result),
                cn  : [
                    {tag: 'span', text: result.name},
                    {tag: 'small', text: result.kind ? result.classId : 'Class'}
                ]
            }))
        ]
    }

    /**
     * @summary Links known classes using producer-supplied spans without parsing type syntax in the reader.
     * @param {String}   text            Authored type expression text.
     * @param {Object[]} [references=[]] Producer-supplied class-reference spans.
     * @returns {Object}
     */
    renderType(text, references=[]) {
        let me    = this,
            start = 0,
            nodes = [];

        for (let {start: offset, end, classId} of references) {
            if (offset < start || end <= offset || end > text.length ||
                !me.catalogClasses.has(classId) || text.slice(offset, end) !== classId) continue;

            if (offset > start) nodes.push({tag: 'span', text: text.slice(start, offset)});
            nodes.push({tag: 'a', href: me.classHref(classId), text: classId});
            start = end
        }

        if (!nodes.length) return {tag: 'code', text};
        if (start < text.length) nodes.push({tag: 'span', text: text.slice(start)});

        return {tag: 'code', cn: nodes}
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
     * @summary Keeps navigation usable on an unknown class or route while preserving the attempted URL.
     */
    showMissing() {
        let me = this;

        me.pendingRoute++;
        me.set({currentClass: null, currentMember: null, error: 'This reference is outside the preview.', focusSelection: null});
        me.renderReference()
    }

    /**
     * @summary Builds a GitHub blob link for verified Engine sources (requiring a 40-char commit SHA
     * and `sha256:` package digest), a local workspace file link for workspace-owned classes, or an
     * explicit unverified source badge whenever Engine provenance fails verification.
     * @param {Object}      data
     * @param {Object|null} [data.member=null] Active member descriptor (carries declaring shard provenance when inherited).
     * @param {Object}      data.record        Active class manifest record.
     * @param {String|null} data.sourcePath    Engine- or workspace-relative POSIX file path.
     * @param {Number|null} [data.line=null]   Optional 1-based declaration line number.
     * @returns {Object|null}
     */
    sourceLinkNode({line=null, member=null, record, sourcePath}) {
        if (!sourcePath) return null;

        let isEngine = member?.declaringIsEngineSource ?? record?.isEngineSource,
            rev      = member?.declaringSourceRevision ?? record?.sourceRevision,
            cleanRel = String(sourcePath).replace(/^node_modules\/neo\.mjs\//, '').replace(/^\/+/, ''),
            linePart = line ? `#L${line}` : '';

        if (isEngine === false) {
            let safeRel = cleanRel && !cleanRel.includes('..') && !/^[a-z][a-z0-9+.-]*:/i.test(cleanRel);

            if (safeRel) {
                let basePath = this.referenceOutputBase?.pathname || '/',
                    rootPath = basePath
                        .replace(/docs\/output\/reference-preview\/$/, '')
                        .replace(/dist\/(?:development|production|esm)\/$/, '');

                return {
                    tag : 'a',
                    href: `${rootPath}${cleanRel}${linePart}`,
                    text: 'Source'
                }
            }
        }

        let commit   = typeof rev?.commit === 'string' && /^[0-9a-f]{40}$/i.test(rev.commit) ? rev.commit : null,
            digestOk = typeof rev?.packageDigest === 'string' && /^sha256:[0-9a-f]{64}$/i.test(rev.packageDigest),
            verified = Boolean(rev && rev.status === 'verified' && commit && digestOk && isEngine !== false),
            repoUrl  = rev?.repoUrl || 'https://github.com/neomjs/neo';

        if (verified && commit) {
            return {
                tag : 'a',
                href: `${repoUrl}/blob/${commit}/${cleanRel}${linePart}`,
                text: 'Source'
            }
        }

        return {
            tag                 : 'span',
            cls                 : ['source-unverified'],
            'data-source-status': 'unverified',
            text                : `Source unverified (${cleanRel}${linePart})`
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
