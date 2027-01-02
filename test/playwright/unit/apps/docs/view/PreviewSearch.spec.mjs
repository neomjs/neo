import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {name: 'DocsPreviewSearchTest'}
});

import fs              from 'node:fs';
import os              from 'node:os';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';
import {test, expect}  from '@playwright/test';
import Neo             from '../../../../../../src/Neo.mjs';
import * as core       from '../../../../../../src/core/_export.mjs';
import MainContainer   from '../../../../../../docs/app/view/MainContainer.mjs';
import {
    renderInlineProse,
    renderMarkdown
}                              from '../../../../../../docs/app/view/referenceMarkdown.mjs';
import {referenceLandingTopics} from '../../../../../../docs/app/view/referenceLandingTopics.mjs';
import {renderLanding,
        renderSearch,
        searchFieldAttributes}      from '../../../../../../docs/app/view/referenceRenderer.mjs';
import {findReferenceMatches,
        getDirectSubclasses,
        isListedClass,
        isSearchFocusKey,
        moveSearchIndex,
        orderOwnMembersFirst,
        routeKind}             from '../../../../../../docs/app/view/referenceSearch.mjs';
import {buildReferencePreview} from '../../../../../../buildScripts/docs/referencePreview/build.mjs';
import {extractFileClasses,
        resolveClassCatalog}   from '../../../../../../buildScripts/docs/referencePreview/extractor.mjs';

const repoRoot = fileURLToPath(new URL('../../../../../../', import.meta.url));

test('finds a class without declared members and keeps inherited member search intact', () => {
    const classes = [
        {id: 'Neo.core.Base',      parent: null},
        {id: 'Neo.component.Base', parent: 'Neo.core.Base'},
        {id: 'Neo.button.Split',   parent: 'Neo.component.Base'}
    ];
    const view = Object.assign(Object.create(MainContainer.prototype), {
        catalog       : {classes},
        catalogClasses: new Map(classes.map(entry => [entry.id, entry])),
        currentMember : null,
        query         : 'Neo.core.Base',
        routePrefix   : '#/reference/',
        searchEntries : null,
        showProtected : false
    });

    expect(view.matches).toEqual([{classId: 'Neo.core.Base', name: 'Neo.core.Base', kind: null}]);
    expect(view.resultHref(view.matches[0])).toBe('#/reference/Neo.core.Base');

    // Inherited and mixed in members are found once the lazy search.json tuples are loaded
    const tupleClasses = [
        {id: 'Neo.mixin.DomEvents', parent: null, mixins: []},
        {id: 'Neo.button.Base', parent: null, mixins: ['Neo.mixin.DomEvents']},
        {id: 'Neo.button.Split', parent: 'Neo.button.Base', mixins: []}
    ];
    const tupleView = Object.assign(Object.create(MainContainer.prototype), {
        catalog       : {classes: tupleClasses},
        catalogClasses: new Map(tupleClasses.map(entry => [entry.id, entry])),
        currentMember : null,
        query         : 'Split iconPosition',
        routePrefix   : '#/reference/',
        searchEntries : [
            [0, 'm', 'addDomListeners', null, 'p', 0],
            [1, 'c', 'iconPosition', 'iconPosition_', 'p', 1]
        ],
        showProtected : false
    });

    expect(tupleView.matches.map(match => tupleView.resultHref(match))).toEqual(['#/reference/Neo.button.Split/config/iconPosition']);
    tupleView.query = 'Split addDomListeners';
    expect(tupleView.matches.map(match => tupleView.resultHref(match))).toEqual(['#/reference/Neo.button.Split/method/addDomListeners'])
});

test('a static and an instance method of one name are two results, and each opens its own member by click and by keyboard', async () => {
    const id      = 'Neo.util.Rectangle',
          members = [
              {kind: 'method', name: 'clone', static: false},
              {kind: 'method', name: 'clone', static: true},
              {kind: 'method', name: '<=',    static: true}
          ],
          classes  = [{id, isEngineSource: true, mixins: [], parent: null, root: 'src'}],
          tuples   = members.map(member => [0, 'm', member.name, null, 'p', member.static ? 2 : 0]),
          focused  = [],
          setRoute = Neo.Main?.setRoute,
          view     = Object.assign(Object.create(MainContainer.prototype), {
              catalogClasses : new Map([[id, classes[0]]]),
              pendingRoute   : 0,
              routePrefix    : '#/reference/',
              focus          : options => focused.push(options.id),
              loadClassRecord: async () => ({id, members}),
              loadJson       : async () => ({classes}),
              promiseUpdate  : async () => {},
              renderReference() {},
              set           : values => Object.assign(view, values),
              waitForDomRect: async () => ({width: 100, height: 24})
          });

    Object.defineProperties(view, {
        id                 : {value: 'reader'},
        mounted            : {value: true},
        referenceOutputBase: {value: new URL('https://example.invalid/docs/output/')},
        windowId           : {value: 'win-1'}
    });

    Neo.ns('Neo.Main', true);

    try {
        for (const searchEntries of [tuples, tuples.toReversed()]) {
            for (const {name, static: isStatic} of members) {
                Object.assign(view, {catalog: {classes}, currentClass: null, currentMember: null, query: name, searchEntries});

                const {matches} = view,
                      index     = matches.findIndex(match => match.static === isStatic),
                      row       = renderSearch(view, matches).find(node => node.role === 'listbox').cn[index],
                      href      = `#/reference/${id}/${isStatic ? 'static' : 'method'}/${encodeURIComponent(name)}`,
                      open      = value => {
                          const [, , classId, kind, memberId] = value.split('/');
                          return view.openMember({classId, kind, memberId})
                      };

                expect(matches).toHaveLength(name === 'clone' ? 2 : 1);
                expect(row).toMatchObject({href, cn: [{text: name}, {text: isStatic ? `${id} · static` : id}]});

                await open(row.href);
                expect(view.currentMember).toMatchObject({name, static: isStatic});

                // Enter on the open member focuses its heading, and from another page it opens the member first
                Object.assign(view, {activeSearchIndex: index, browsing: false});
                Neo.Main.setRoute = ({value}) => {view.opening = open(value)};
                focused.length = 0;

                view.onSearchKey({key: 'Enter'});
                expect(view.opening).toBeUndefined();
                view.currentMember = members.find(member => member.name === 'clone' && member.static !== isStatic);
                view.onSearchKey({key: 'Enter'});
                await view.opening;
                delete view.opening;

                expect(view.currentMember).toMatchObject({name, static: isStatic});
                expect(focused).toEqual(['reader__main-heading', 'reader__main-heading'])
            }
        }

        view.query = 'static clone';
        expect(view.matches.map(match => match.static)).toEqual([true])
    } finally {
        setRoute ? Neo.Main.setRoute = setRoute : delete Neo.Main.setRoute
    }
});

test('covers the Engine and a workspace, and finds a class of the apps that come with the Engine by its complete id only', () => {
    // The app's class stands before the workspace's, so a shortened list would shift the positions that search.json uses
    const classes = [
              {id: 'Neo.grid.Container', isEngineSource: true,  mixins: [], parent: null,                 root: 'src'},
              {id: 'Portal.view.Grid',   isEngineSource: true,  mixins: [], parent: 'Neo.grid.Container', root: 'apps'},
              {id: 'Shop.view.Grid',     isEngineSource: false, mixins: [], parent: 'Neo.grid.Container', root: 'apps'}
          ],
          catalogClasses = new Map(classes.map(entry => [entry.id, entry])),
          find           = (query, searchEntries) => findReferenceMatches({
              catalog      : {classes},
              query,
              searchEntries,
              showProtected: false
          }).map(({classId, name}) => name === classId ? classId : `${classId}#${name}`),
          tuples         = [
              [0, 'c', 'columns',  null, 'p', 0],
              [1, 'm', 'openHero', null, 'p', 0],
              [2, 'm', 'openCart', null, 'p', 0]
          ];

    expect(find('grid').sort()).toEqual(['Neo.grid.Container', 'Shop.view.Grid']);
    expect(find('grid', tuples).sort()).toEqual([
        'Neo.grid.Container', 'Neo.grid.Container#columns', 'Shop.view.Grid', 'Shop.view.Grid#openCart'
    ]);
    expect(find('view columns', tuples)).toEqual(['Shop.view.Grid#columns']);
    expect(find('openHero', tuples)).toEqual([]);
    expect(find('portal.view.grid', tuples)).toEqual(['Portal.view.Grid', 'Portal.view.Grid#openHero']);

    expect(getDirectSubclasses(catalogClasses, 'Neo.grid.Container').map(entry => entry.id)).toEqual(['Shop.view.Grid'])
});

test('the landing page counts the Engine and says how many classes a workspace adds', () => {
    const src   = {classes: 584, configs: 4058, events: 164, methods: 8079},
          apps  = {classes: 286, configs: 1300, events: 4, methods: 1000},
          texts = counts => {
              const hero  = renderLanding({catalog: {counts}, catalogClasses: new Map(), headingId: 'heading'})[0].cn,
                    intro = hero[2],
                    stats = hero.find(node => node.cls?.includes('landing-stats'));

              return [intro.text, ...(stats?.cn || []).map(card => card.cn.map(node => node.text).join(' '))]
          },
          intro = 'Explore classes, trace inheritance and find the members you need.';

    expect(texts({apps, src})).toEqual([intro, '584 Engine classes', '4,058 Configs', '8,079 Methods', '164 Events']);
    expect(texts({src, workspace: {...apps, classes: 1}})[0]).toBe(intro + ' Your workspace adds 1 class.');
    expect(texts({src, workspace: {...apps, classes: 1240}}).slice(0, 2)).toEqual([intro + ' Your workspace adds 1,240 classes.', '584 Engine classes']);
    expect(texts()).toEqual([intro])
});

test('resolves docs/output/ across all Engine, Pages, and neo-app deployment cells', () => {
    const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'location');
    const resolveFor     = href => {
        Object.defineProperty(globalThis, 'location', {configurable: true, writable: true, value: {href}});
        return Object.getOwnPropertyDescriptor(MainContainer.prototype, 'referenceOutputBase').get.call({}).href
    };

    try {
        expect(resolveFor('http://127.0.0.1:8080/src/worker/App.mjs')).toBe('http://127.0.0.1:8080/docs/output/');
        expect(resolveFor('http://127.0.0.1:8080/dist/esm/src/worker/App.mjs')).toBe('http://127.0.0.1:8080/dist/esm/docs/output/');
        expect(resolveFor('http://127.0.0.1:8080/dist/development/appworker.js')).toBe('http://127.0.0.1:8080/dist/development/docs/output/');
        expect(resolveFor('http://127.0.0.1:8080/dist/production/appworker.js')).toBe('http://127.0.0.1:8080/dist/production/docs/output/');
        expect(resolveFor('https://neomjs.com/dist/production/appworker.js')).toBe('https://neomjs.com/dist/production/docs/output/');
        expect(resolveFor('http://127.0.0.1:8080/node_modules/neo.mjs/src/worker/App.mjs')).toBe('http://127.0.0.1:8080/docs/output/');
        expect(resolveFor('http://127.0.0.1:8080/dist/esm/node_modules/neo.mjs/src/worker/App.mjs')).toBe('http://127.0.0.1:8080/dist/esm/docs/output/')
    } finally {
        if (prevDescriptor) {
            Object.defineProperty(globalThis, 'location', prevDescriptor)
        } else {
            delete globalThis.location
        }
    }
});

test('names npm run generate-docs-json on 404 missing data and outdated/unsupported schemaVersion (1 and 999)', async () => {
    const prevFetch = globalThis.fetch;

    try {
        // Control A: fresh parsedocs=no (HTTP 404)
        globalThis.fetch = async () => ({ok: false, status: 404, json: async () => ({})});

        const view404 = Object.assign(Object.create(MainContainer.prototype), {
            loaded            : new Map(),
            pendingRoute      : 0,
            set               : values => Object.assign(view404, values),
            renderReference() {}
        });
        Object.defineProperty(view404, 'referenceOutputBase', {value: new URL('http://127.0.0.1:8080/docs/output/')});

        await MainContainer.prototype.openMember.call(view404, {classId: 'Neo.button.Base', kind: 'config', memberId: 'iconPosition'});
        expect(view404.error).toBe('API reference data is missing. Run npm run generate-docs-json to build it.');
        expect(MainContainer.prototype.renderMember.call(view404)).toEqual([
            {tag: 'p', role: 'alert', text: 'API reference data is missing. Run npm run generate-docs-json to build it.'}
        ]);

        // Control B: outdated schemaVersion: 1 and unsupported schemaVersion: 999
        for (const badVersion of [1, 999]) {
            globalThis.fetch = async () => ({
                ok    : true,
                status: 200,
                json  : async () => ({schemaVersion: badVersion, classes: []})
            });

            const viewBad = Object.assign(Object.create(MainContainer.prototype), {
                loaded            : new Map(),
                pendingRoute      : 0,
                set               : values => Object.assign(viewBad, values),
                renderReference() {}
            });
            Object.defineProperty(viewBad, 'referenceOutputBase', {value: new URL('http://127.0.0.1:8080/docs/output/')});

            await MainContainer.prototype.openMember.call(viewBad, {classId: 'Neo.button.Base'});
            expect(viewBad.error).toBe('API reference data is outdated. Run npm run generate-docs-json to rebuild it.');
            expect(MainContainer.prototype.renderMember.call(viewBad)).toEqual([
                {tag: 'p', role: 'alert', text: 'API reference data is outdated. Run npm run generate-docs-json to rebuild it.'}
            ])
        }
    } finally {
        globalThis.fetch = prevFetch
    }
});

test('links to an example that can run in either the Engine or generated workspace', () => {
    const example   = 'examples/button/split/index.html';
    const local     = MainContainer.prototype.exampleLink.call({docsRoot: new URL('http://engine.local/docs/')}, example);
    const workspace = MainContainer.prototype.exampleLink.call({
        docsRoot: new URL('http://workspace.local/node_modules/neo.mjs/docs/')
    }, example);

    expect(local).toEqual({href: '/examples/button/split/index.html', text: 'Example'});
    expect(workspace).toEqual({href: 'https://neomjs.com/examples/button/split/index.html', text: 'Live example'})
});

test('uses the owning window example mode in compiled Docs', () => {
    const example               = 'examples/button/split/index.html';
    const docsRoot              = new URL('http://workspace.local/docs/');
    const previousWindowConfigs = Neo.windowConfigs;

    try {
        Neo.windowConfigs = {
            ...previousWindowConfigs,
            'compiled-docs-preview': {docsUseLiveExamples: true, environment: 'dist/production'},
            'engine-production'    : {docsUseLiveExamples: false, environment: 'dist/production'},
            'engine-development'   : {environment: 'dist/development'},
            'engine-esm'           : {environment: 'dist/esm'}
        };

        expect(MainContainer.prototype.exampleLink.call({docsRoot, windowId: 'compiled-docs-preview'}, example))
            .toEqual({href: 'https://neomjs.com/examples/button/split/index.html', text: 'Live example'});
        expect(MainContainer.prototype.exampleLink.call({docsRoot, windowId: 'engine-production'}, example))
            .toEqual({href: '/dist/production/examples/button/split/index.html', text: 'Example'});
        expect(MainContainer.prototype.exampleLink.call({docsRoot, windowId: 'engine-development'}, example))
            .toEqual({href: '/dist/development/examples/button/split/index.html', text: 'Example'});
        expect(MainContainer.prototype.exampleLink.call({
            docsRoot: new URL('http://engine.local/dist/esm/docs/'), windowId: 'engine-esm'
        }, example)).toEqual({href: '/dist/esm/examples/button/split/index.html', text: 'Example'})
    } finally {
        if (previousWindowConfigs === undefined) {
            delete Neo.windowConfigs
        } else {
            Neo.windowConfigs = previousWindowConfigs
        }
    }
});

test('links only producer-identified class references while preserving authored type text', () => {
    const view = Object.assign(Object.create(MainContainer.prototype), {
        catalogClasses: new Map([['Neo.button.Base', {}]]),
        routePrefix   : '#/reference/'
    });
    const text         = '{"Neo.button.Base": Neo.button.Base, layout: Neo.layout.Base, unknown: Neo.Unknown.Widget}';
    const nameStart    = text.indexOf('Neo.button.Base', 20);
    const layoutStart  = text.indexOf('Neo.layout.Base');
    const unknownStart = text.indexOf('Neo.Unknown.Widget');
    const node         = view.renderType(text, [
        {start: nameStart, end: nameStart + 'Neo.button.Base'.length, classId: 'Neo.button.Base', status: 'preview'},
        {start: layoutStart, end: layoutStart + 'Neo.layout.Base'.length, classId: 'Neo.layout.Base', status: 'catalog'},
        {start: unknownStart, end: unknownStart + 'Neo.Unknown.Widget'.length, classId: 'Neo.Unknown.Widget', status: 'unresolved'}
    ]);

    expect(node.tag).toBe('code');
    expect(node.cn.map(part => part.text).join('')).toBe(text);
    expect(node.cn.filter(part => part.tag === 'a')).toEqual([
        {tag: 'a', text: 'Neo.button.Base', href: '#/reference/Neo.button.Base'}
    ]);
    expect(view.renderType(text, [{start: -1, end: 14, classId: 'Neo.button.Base', status: 'preview'}])).toEqual({tag: 'code', text})
});

test('passes keyboard modality for the current result and a newly rendered result', async () => {
    const member       = {kind: 'config', name: 'handler'};
    const record       = {id: 'Neo.button.Base', members: [member], schemaVersion: 2};
    const focusOptions = [];
    const requests     = [];
    const view         = Object.assign(Object.create(MainContainer.prototype), {
        currentClass  : record,
        currentMember : member,
        pendingRoute  : 0,
        focusSelection: '#/reference/Neo.button.Base/config/handler',
        routePrefix   : '#/reference/',
        set           : values => Object.assign(view, values),
        focus         : options => focusOptions.push(options),
        waitForDomRect: async () => ({width: 100, height: 24}),
        loadJson      : async url => {
            requests.push(new URL(url).pathname);
            return url.endsWith('/index.json') ? {schemaVersion: 2, classes: [record]} : record
        },
        promiseUpdate     : async () => {},
        renderReference() {}
    });
    Object.defineProperty(view, 'headingId', {value: 'test-reader__main-heading'});
    Object.defineProperty(view, 'matches', {value: [{classId: record.id, ...member}]});
    Object.defineProperty(view, 'mounted', {value: true});
    Object.defineProperty(view, 'referenceOutputBase', {value: new URL('https://example.invalid/docs/output/')});

    MainContainer.prototype.onSearchKey.call(view, {key: 'Enter'});
    await MainContainer.prototype.openMember.call(view, {classId: record.id, kind: 'config', memberId: 'handler'});

    expect(requests).toEqual([
        '/docs/output/index.json',
        '/docs/output/classes/Neo.button.Base.json'
    ]);
    expect(focusOptions).toEqual([
        {id: 'test-reader__main-heading', modality: 'keyboard'},
        {id: 'test-reader__main-heading', modality: 'keyboard'}
    ])
});

test('focuses a measurable heading only while the same route owns the reader', async () => {
    const focusOptions = [];
    let finishMeasure;
    const view = {
        headingId     : 'test-reader__main-heading',
        mounted       : true,
        pendingRoute  : 1,
        focus         : options => focusOptions.push(options),
        waitForDomRect: () => new Promise(resolve => {finishMeasure = resolve})
    };

    const stale = MainContainer.prototype.focusRenderedHeading.call(view, 1);
    view.pendingRoute = 2;
    finishMeasure({width: 100, height: 24});
    await stale;

    const current = MainContainer.prototype.focusRenderedHeading.call(view, 2);
    expect(focusOptions).toEqual([]);
    finishMeasure({width: 100, height: 24});
    await current;

    expect(focusOptions).toEqual([{id: view.headingId, modality: 'keyboard'}])
});

test('distinguishes mixin provenance and renders verified vs unverified source links honestly', () => {
    const member = {
        kind          : 'method',
        name          : 'addDomListeners',
        declaringClass: 'Neo.mixin.DomEvents',
        installedOn   : 'Neo.component.Abstract',
        source        : {path: 'src/mixin/DomEvents.mjs', line: 65}
    };
    const validSha     = '5174f7c02e57fe46e573c08a6780e0fa0020acf8';
    const validDigest  = 'sha256:' + 'a'.repeat(64);
    const verifiedView = Object.assign(Object.create(MainContainer.prototype), {
        catalog       : {classes: []},
        catalogClasses: new Map(),
        currentClass  : {
            id            : 'Neo.component.Base',
            isEngineSource: true,
            sourceRevision: {
                commit       : validSha,
                packageDigest: validDigest,
                repoUrl      : 'https://github.com/neomjs/neo',
                status       : 'verified'
            },
            examples      : []
        },
        currentMember: member,
        routePrefix  : '#/reference/'
    });
    Object.defineProperty(verifiedView, 'headingId', {value: 'test-reader__main-heading'});

    const nodes = verifiedView.renderMember();
    const facts = nodes.find(node => node.tag === 'dl').cn;

    expect(facts.slice(-4)).toEqual([
        {tag: 'dt', text: 'From mixin'},
        {tag: 'dd', cn: [{tag: 'a', href: '#/reference/Neo.mixin.DomEvents/method/addDomListeners', text: 'Neo.mixin.DomEvents'}]},
        {tag: 'dt', text: 'Installed on'},
        {tag: 'dd', cn: [{tag: 'a', href: '#/reference/Neo.component.Abstract/method/addDomListeners', text: 'Neo.component.Abstract'}]}
    ]);
    expect(nodes.find(node => node.tag === 'nav').cn).toContainEqual({
        tag : 'a',
        href: `https://github.com/neomjs/neo/blob/${validSha}/src/mixin/DomEvents.mjs#L65`,
        text: 'Source'
    });

    // Incomplete or unverified bindings (explicit unverified, missing sourceRevision, revision-only, or absent digest)
    // must NEVER emit a guessed GitHub blob link.
    const incompleteRecords = [
        {id: 'Neo.component.Base', isEngineSource: true, sourceRevision: {commit: null, packageDigest: validDigest, repoUrl: 'https://github.com/neomjs/neo', status: 'unverified'}, examples: []},
        {id: 'Neo.component.Base', isEngineSource: true, examples: []},
        {id: 'Neo.component.Base', isEngineSource: true, revision: validSha, examples: []},
        {id: 'Neo.component.Base', isEngineSource: true, sourceRevision: {commit: validSha, repoUrl: 'https://github.com/neomjs/neo', status: 'verified'}, examples: []}
    ];

    for (const badRecord of incompleteRecords) {
        const unverifiedView = Object.assign(Object.create(MainContainer.prototype), {
            catalog       : {classes: []},
            catalogClasses: new Map(),
            currentClass  : badRecord,
            currentMember : member,
            routePrefix   : '#/reference/'
        });
        Object.defineProperty(unverifiedView, 'headingId', {value: 'test-reader__main-heading'});

        const unverifiedNav = unverifiedView.renderMember().find(node => node.tag === 'nav').cn;
        expect(unverifiedNav).toContainEqual({
            tag                 : 'span',
            cls                 : ['source-unverified'],
            'data-source-status': 'unverified',
            text                : 'Source unverified (src/mixin/DomEvents.mjs#L65)'
        });
        expect(unverifiedNav.some(item => {
            if (item.tag !== 'a' || !item.href) return false;
            try {
                return new URL(item.href).hostname === 'github.com'
            } catch {
                return false
            }
        })).toBe(false)
    }
});

test('assembles own-only ancestor and mixin shards on demand and links workspace vs verified Engine sources accurately', async () => {
    const validSha    = '5174f7c02e57fe46e573c08a6780e0fa0020acf8',
          validDigest = 'sha256:' + 'b'.repeat(64),
          engineRev   = {
              commit       : validSha,
              packageDigest: validDigest,
              repoUrl      : 'https://github.com/neomjs/neo',
              status       : 'verified'
          },
          shards      = {
              'index.json': {
                  schemaVersion: 2,
                  classes      : [
                      {id: 'Neo.core.Base',          file: 'classes/Neo.core.Base.json',          parent: null,                     mixins: []},
                      {id: 'Neo.mixin.DomEvents',    file: 'classes/Neo.mixin.DomEvents.json',    parent: 'Neo.core.Base',          mixins: []},
                      {id: 'Neo.component.Abstract', file: 'classes/Neo.component.Abstract.json', parent: 'Neo.core.Base',          mixins: ['Neo.mixin.DomEvents']},
                      {id: 'Neo.button.Base',        file: 'classes/Neo.button.Base.json',        parent: 'Neo.component.Abstract', mixins: []},
                      {id: 'MyApp.view.Submit',      file: 'classes/MyApp.view.Submit.json',      parent: 'Neo.button.Base',        mixins: []}
                  ]
              },
              'classes/Neo.core.Base.json': {
                  schemaVersion : 2,
                  id            : 'Neo.core.Base',
                  isEngineSource: true,
                  sourceRevision: engineRev,
                  members       : [
                      {kind: 'method', name: 'set', access: 'public', source: {path: 'src/core/Base.mjs', line: 1103}}
                  ]
              },
              'classes/Neo.mixin.DomEvents.json': {
                  schemaVersion : 2,
                  id            : 'Neo.mixin.DomEvents',
                  isEngineSource: true,
                  parent        : 'Neo.core.Base',
                  sourceRevision: engineRev,
                  members       : [
                      {kind: 'method', name: 'addDomListeners', access: 'public', source: {path: 'src/mixin/DomEvents.mjs', line: 65}}
                  ]
              },
              'classes/Neo.component.Abstract.json': {
                  schemaVersion : 2,
                  id            : 'Neo.component.Abstract',
                  isEngineSource: true,
                  parent        : 'Neo.core.Base',
                  sourceRevision: engineRev,
                  directMixins  : ['Neo.mixin.DomEvents'],
                  members       : []
              },
              'classes/Neo.button.Base.json': {
                  schemaVersion : 2,
                  id            : 'Neo.button.Base',
                  isEngineSource: true,
                  sourceRevision: engineRev,
                  parent        : 'Neo.component.Abstract',
                  members       : [
                      {kind: 'config', name: 'iconPosition', access: 'public', reactive: true, declaresReactivity: true, source: {path: 'src/button/Base.mjs', line: 120}}
                  ]
              },
              'classes/MyApp.view.Submit.json': {
                  schemaVersion : 2,
                  id            : 'MyApp.view.Submit',
                  isEngineSource: false,
                  line          : 12,
                  parent        : 'Neo.button.Base',
                  source        : 'apps/myApp/view/Submit.mjs',
                  sourceRevision: {commit: null, packageDigest: validDigest, repoUrl: 'https://github.com/neomjs/neo', status: 'unverified'},
                  members       : [
                      {kind: 'method', name: 'afterSetIconPosition', access: 'public', source: {path: 'apps/myApp/view/Submit.mjs', line: 30}},
                      {kind: 'method', name: 'submit',               access: 'public', source: {path: 'apps/myApp/view/Submit.mjs', line: 42}}
                  ]
              }
          };

    const prevFetch = globalThis.fetch;
    const fetched   = [];
    try {
        globalThis.fetch = async url => {
            const rel = new URL(url).pathname.replace(/^.*docs\/output\//, '');
            fetched.push(rel);
            const payload = shards[rel];
            return payload
                ? {ok: true, status: 200, json: async () => payload}
                : {ok: false, status: 404, json: async () => ({})}
        };

        const view = Object.assign(Object.create(MainContainer.prototype), {
            loaded            : new Map(),
            pendingRoute      : 0,
            routePrefix       : '#/reference/',
            showInherited     : true,
            showProtected     : false,
            set               : values => Object.assign(view, values),
            renderReference() {}
        });
        Object.defineProperty(view, 'headingId', {value: 'test-reader__main-heading'});
        Object.defineProperty(view, 'referenceOutputBase', {value: new URL('http://127.0.0.1:8080/dist/production/docs/output/')});

        await MainContainer.prototype.openMember.call(view, {classId: 'MyApp.view.Submit'});

        // Ancestor & mixin shards assembled cleanly
        expect(fetched).toEqual(expect.arrayContaining([
            'index.json',
            'classes/MyApp.view.Submit.json',
            'classes/Neo.button.Base.json',
            'classes/Neo.component.Abstract.json',
            'classes/Neo.mixin.DomEvents.json'
        ]));

        const members = view.allClassMembers(view.currentClass);
        expect(members.find(m => m.name === 'set')).toMatchObject({
            declaringClass: 'Neo.core.Base',
            provenance    : {declaringClass: 'Neo.core.Base', via: 'extends'}
        });
        expect(members.find(m => m.name === 'set').installedOn).toBeUndefined();
        expect(members.find(m => m.name === 'addDomListeners')).toMatchObject({
            declaringClass: 'Neo.mixin.DomEvents',
            installedOn   : 'Neo.component.Abstract'
        });
        expect(members.find(m => m.name === 'iconPosition')).toMatchObject({
            declaringClass: 'Neo.button.Base',
            hooks         : ['afterSetIconPosition']
        });

        // Workspace class links to its local file (stripping dist/production/)
        const classSourceLink = view.sourceLinkNode({line: view.currentClass.line, record: view.currentClass, sourcePath: view.currentClass.source});
        expect(classSourceLink).toEqual({
            tag : 'a',
            href: '/apps/myApp/view/Submit.mjs#L12',
            text: 'Source'
        });

        // Inherited Engine member on a workspace class STILL renders its verified GitHub blob link
        const inheritedIconPos = members.find(m => m.name === 'iconPosition');
        expect(view.sourceLinkNode({line: inheritedIconPos.source.line, member: inheritedIconPos, record: view.currentClass, sourcePath: inheritedIconPos.source.path})).toEqual({
            tag : 'a',
            href: `https://github.com/neomjs/neo/blob/${validSha}/src/button/Base.mjs#L120`,
            text: 'Source'
        });

        // Own workspace member renders local workspace file link
        const ownSubmit = members.find(m => m.name === 'submit');
        expect(view.sourceLinkNode({line: ownSubmit.source.line, member: ownSubmit, record: view.currentClass, sourcePath: ownSubmit.source.path})).toEqual({
            tag : 'a',
            href: '/apps/myApp/view/Submit.mjs#L42',
            text: 'Source'
        })
    } finally {
        globalThis.fetch = prevFetch
    }
});

test('retires enableDocsPreviewCta and legacy HighlightJS addon from Portal and Docs configs', () => {
    const portalCfg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'apps/portal/neo-config.json'), 'utf8'));
    const docsCfg   = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/neo-config.json'), 'utf8'));

    expect('enableDocsPreviewCta' in portalCfg).toBe(false);
    expect('enableDocsPreviewCta' in docsCfg).toBe(false);
    expect(docsCfg.mainThreadAddons).not.toContain('HighlightJS')
});

test('generator-to-reader replay preserves installation-specific mixin overrides, inherited prose, toggles, and member links', async () => {
    const files = [
        'src/core/Base.mjs',
        'src/core/Observable.mjs',
        'src/mixin/DomEvents.mjs',
        'src/mixin/VdomLifecycle.mjs',
        'src/component/Abstract.mjs',
        'src/component/Base.mjs',
        'src/container/Base.mjs',
        'src/app/content/Container.mjs',
        'src/button/Base.mjs',
        'src/collection/Base.mjs',
        'src/data/Store.mjs',
        'src/util/Rectangle.mjs'
    ];
    const tmpOut    = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-preview-parity-'));
    const prevFetch = globalThis.fetch;

    try {
        await buildReferencePreview({
            cwd      : repoRoot,
            files,
            insideNeo: true,
            outputDir: tmpOut
        });

        const rawClasses = files.flatMap(rel => extractFileClasses({
            absPath       : path.join(repoRoot, rel),
            isEngineSource: true,
            repoPath      : rel,
            source        : fs.readFileSync(path.join(repoRoot, rel), 'utf8'),
            srcPath       : rel
        }));
        const catalog = resolveClassCatalog(rawClasses);

        globalThis.fetch = async url => {
            const rel      = new URL(url).pathname.replace(/^.*docs\/output\//, '');
            const diskPath = path.join(tmpOut, rel);
            if (!fs.existsSync(diskPath)) {
                return {ok: false, status: 404, json: async () => ({})}
            }
            const data = JSON.parse(fs.readFileSync(diskPath, 'utf8'));
            return {ok: true, status: 200, json: async () => data}
        };

        const view = Object.assign(Object.create(MainContainer.prototype), {
            loaded            : new Map(),
            pendingRoute      : 0,
            routePrefix       : '#/reference/',
            showInherited     : true,
            showProtected     : true,
            set               : values => Object.assign(view, values),
            renderReference() {}
        });
        view.article    = {items: []};
        view.codeBlocks = [];
        Object.defineProperty(view, 'docsRoot', {value: new URL('http://127.0.0.1:8080/docs/')});
        Object.defineProperty(view, 'headingId', {value: 'test-reader__main-heading'});
        Object.defineProperty(view, 'id', {value: 'test-reader'});
        Object.defineProperty(view, 'referenceOutputBase', {value: new URL('http://127.0.0.1:8080/docs/output/')});
        Object.defineProperty(view, 'windowId', {value: 'test-win'});

        // 1. Compare every generated class rehydrated via loadJson + loadClassRecord against resolveClassCatalog
        for (const [classId, expectedCls] of catalog.entries()) {
            await MainContainer.prototype.openMember.call(view, {classId});
            const gotMembers = view.allClassMembers(view.currentClass);

            expect(gotMembers.length).toBe(expectedCls.members.length);

            for (let i = 0; i < expectedCls.members.length; i++) {
                const exp = expectedCls.members[i],
                      got = gotMembers[i];

                expect({
                    access        : got.access,
                    declaringClass: got.declaringClass,
                    description   : got.description,
                    descriptor    : got.descriptor,
                    hooks         : got.hooks,
                    id            : got.id,
                    installedOn   : got.installedOn,
                    kind          : got.kind,
                    name          : got.name,
                    overrides     : got.overrides,
                    provenance    : got.provenance,
                    reactive      : got.reactive,
                    summary       : got.summary
                }).toEqual({
                    access        : exp.access,
                    declaringClass: exp.declaringClass,
                    description   : exp.description,
                    descriptor    : exp.descriptor,
                    hooks         : exp.hooks,
                    id            : exp.id,
                    installedOn   : exp.installedOn,
                    kind          : exp.kind,
                    name          : exp.name,
                    overrides     : exp.overrides,
                    provenance    : exp.provenance,
                    reactive      : exp.reactive,
                    summary       : exp.summary
                })
            }
        }

        // 2. Real same-class mixin collision: Neo.button.Base#config/mounted preserves Overrides: Neo.component.Abstract link
        await MainContainer.prototype.openMember.call(view, {classId: 'Neo.button.Base', kind: 'config', memberId: 'mounted'});
        expect(view.currentMember).toMatchObject({
            declaringClass: 'Neo.mixin.VdomLifecycle',
            hooks         : ['afterSetMounted'],
            installedOn   : 'Neo.component.Abstract',
            overrides     : 'Neo.component.Abstract',
            reactive      : true
        });
        const mountedFacts = view.renderMember().find(node => node.tag === 'dl').cn;
        expect(mountedFacts).toContainEqual({tag: 'dt', text: 'Overrides'});
        expect(mountedFacts).toContainEqual({
            tag: 'dd',
            cn : [{tag: 'a', href: '#/reference/Neo.component.Abstract/config/mounted', text: 'Neo.component.Abstract'}]
        });

        // Toggle check on rendered Neo.button.Base class overview: inherited (mounted) and protected (iconPositions)
        const renderedHrefs = ({showInherited, showProtected}) => {
            view.currentMember = null;
            view.showInherited = showInherited;
            view.showProtected = showProtected;
            const hrefs = new Set(),
                  walk  = node => {
                      if (!node || typeof node !== 'object') return;
                      if (typeof node.href === 'string') hrefs.add(node.href);
                      if (Array.isArray(node.cn)) node.cn.forEach(walk)
                  };
            view.renderClass(view.currentClass).forEach(walk);
            return hrefs
        };
        const ownPublic = renderedHrefs({showInherited: false, showProtected: false});
        expect(ownPublic.has('#/reference/Neo.button.Base/config/iconPosition')).toBe(true);
        expect(ownPublic.has('#/reference/Neo.button.Base/config/cls')).toBe(false);
        expect(ownPublic.has('#/reference/Neo.button.Base/config/mounted')).toBe(false);
        expect(ownPublic.has('#/reference/Neo.button.Base/static/iconPositions')).toBe(false);

        const ownWithProtected = renderedHrefs({showInherited: false, showProtected: true});
        expect(ownWithProtected.has('#/reference/Neo.button.Base/static/iconPositions')).toBe(true);
        expect(ownWithProtected.has('#/reference/Neo.button.Base/config/cls')).toBe(false);
        expect(ownWithProtected.has('#/reference/Neo.button.Base/config/mounted')).toBe(false);

        const withInherited = renderedHrefs({showInherited: true, showProtected: false});
        expect(withInherited.has('#/reference/Neo.button.Base/config/cls')).toBe(true);
        expect(withInherited.has('#/reference/Neo.button.Base/config/mounted')).toBe(false);
        expect(withInherited.has('#/reference/Neo.button.Base/static/iconPositions')).toBe(false);

        const withAll = renderedHrefs({showInherited: true, showProtected: true});
        expect(withAll.has('#/reference/Neo.button.Base/config/mounted')).toBe(true);
        expect(withAll.has('#/reference/Neo.button.Base/static/iconPositions')).toBe(true);

        // 3. Installation-specific mixin override: Neo.data.Store#config/ntype overrides Neo.data.Store (NOT Neo.core.Base)
        await MainContainer.prototype.openMember.call(view, {classId: 'Neo.data.Store', kind: 'config', memberId: 'ntype'});
        expect(view.currentMember).toMatchObject({
            declaringClass: 'Neo.core.Observable',
            installedOn   : 'Neo.data.Store',
            overrides     : 'Neo.data.Store'
        });
        const ntypeFacts = view.renderMember().find(node => node.tag === 'dl').cn;
        expect(ntypeFacts).toContainEqual({
            tag: 'dd',
            cn : [{tag: 'a', href: '#/reference/Neo.data.Store/config/ntype', text: 'Neo.data.Store'}]
        });

        // 4. Mixin method without standalone ancestor bleed: Neo.data.Store#method/toJSON invents NO Overrides row
        await MainContainer.prototype.openMember.call(view, {classId: 'Neo.data.Store', kind: 'method', memberId: 'toJSON'});
        expect(view.currentMember).toMatchObject({
            declaringClass: 'Neo.core.Observable',
            installedOn   : 'Neo.data.Store'
        });
        expect(view.currentMember.overrides).toBeUndefined();
        const toJsonFacts = view.renderMember().find(node => node.tag === 'dl').cn;
        expect(toJsonFacts.some(node => node.tag === 'dt' && node.text === 'Overrides')).toBe(false);

        // 5. A JSDoc link names no kind: `member` opens a member of any kind, `static` the static one of two with one name
        await MainContainer.prototype.openMember.call(view, {classId: 'Neo.core.Base', kind: 'member', memberId: 'set'});
        expect(view.currentMember).toMatchObject({kind: 'method', name: 'set'});
        await MainContainer.prototype.openMember.call(view, {classId: 'Neo.data.Store', kind: 'member', memberId: 'ntype'});
        expect(view.currentMember).toMatchObject({kind: 'config', name: 'ntype'});
        await MainContainer.prototype.openMember.call(view, {classId: 'Neo.util.Rectangle', kind: 'member', memberId: 'clone'});
        expect(view.currentMember).toMatchObject({kind: 'method', name: 'clone', static: false});
        await MainContainer.prototype.openMember.call(view, {classId: 'Neo.util.Rectangle', kind: 'static', memberId: 'clone'});
        expect(view.currentMember).toMatchObject({kind: 'method', name: 'clone', static: true})
    } finally {
        globalThis.fetch = prevFetch;
        fs.rmSync(tmpOut, {force: true, recursive: true})
    }
});

test.describe('Docs reader ranking, Markdown, own-first ordering, and keyboard navigation', () => {
    let docsOutputDir;

    test.beforeAll(async () => {
        docsOutputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-preview-leaf2-'));

        await buildReferencePreview({
            cwd  : repoRoot,
            files: [
                'src/collection/Base.mjs',
                'src/component/Abstract.mjs',
                'src/component/Base.mjs',
                'src/container/Base.mjs',
                'src/core/Base.mjs',
                'src/core/Observable.mjs',
                'src/data/Store.mjs',
                'src/grid/Body.mjs',
                'src/grid/Container.mjs',
                'src/grid/View.mjs',
                'src/grid/header/Toolbar.mjs',
                'src/main/addon/Base.mjs',
                'src/main/addon/Mermaid.mjs',
                'src/mixin/DomEvents.mjs',
                'src/mixin/VdomLifecycle.mjs',
                'src/toolbar/Base.mjs'
            ],
            insideNeo: true,
            outputDir: docsOutputDir
        })
    });

    test.afterAll(() => {
        if (docsOutputDir) {
            fs.rmSync(docsOutputDir, {force: true, recursive: true})
        }
    });

    test('ranks exact class-ID and short-name matches first ahead of prose hits and fetches search.json at most once', async () => {
        const catalog    = JSON.parse(fs.readFileSync(path.join(docsOutputDir, 'index.json'), 'utf8'));
        const searchData = JSON.parse(fs.readFileSync(path.join(docsOutputDir, 'search.json'), 'utf8'));

    const gridHits = findReferenceMatches({
        catalog,
        query        : 'Neo.grid.Container',
        searchEntries: searchData.entries,
        showProtected: false
    });
    expect(gridHits[0]).toEqual({classId: 'Neo.grid.Container', kind: null, name: 'Neo.grid.Container'});

    const storeHits = findReferenceMatches({
        catalog,
        query        : 'Store',
        searchEntries: searchData.entries,
        showProtected: false
    });
    expect(storeHits[0]).toEqual({classId: 'Neo.data.Store', kind: null, name: 'Neo.data.Store'});

    // Verify lazy search.json loads 0 times on landing/member filtering and at most once on search
    const fetched   = [];
    const prevFetch = globalThis.fetch;
    try {
        globalThis.fetch = async url => {
            const rel = new URL(url).pathname.replace(/^.*docs\/output\//, '');
            fetched.push(rel);
            const data = JSON.parse(fs.readFileSync(path.join(docsOutputDir, rel), 'utf8'));
            return {ok: true, status: 200, json: async () => data}
        };

        const view = Object.assign(Object.create(MainContainer.prototype), {
            activeMemberKinds: new Set(),
            activeSearchIndex: 0,
            codeBlocks       : [],
            loaded           : new Map(),
            memberFilter     : '',
            pendingRoute     : 0,
            query            : '',
            routePrefix      : '#/reference/',
            searchEntries    : null,
            showInherited    : true,
            showProtected    : false,
            set              : values => Object.assign(view, values),
            syncMemberFilterInput() {},
            renderReference() {}
        });
        Object.defineProperty(view, 'headingId', {value: 'test-reader__main-heading'});
        Object.defineProperty(view, 'id', {value: 'test-reader'});
        Object.defineProperty(view, 'referenceOutputBase', {value: new URL('http://127.0.0.1:8080/docs/output/')});

        await MainContainer.prototype.openMember.call(view, {});
        expect(fetched).toEqual(['index.json']);

        view.onMemberFilterInput({value: 'columns'});
        expect(fetched.filter(item => item === 'search.json')).toHaveLength(0);

        await view.ensureSearchIndex();
        await view.ensureSearchIndex();
        expect(fetched.filter(item => item === 'search.json')).toHaveLength(1)
    } finally {
        globalThis.fetch = prevFetch
    }
});

    test('renders zero-dep Markdown blocks, nested lists, inline emphasis, dedented fenced code, and clipboard copy', async () => {
        const catalog    = JSON.parse(fs.readFileSync(path.join(docsOutputDir, 'index.json'), 'utf8'));
        const catalogMap = new Map(catalog.classes.map(entry => [entry.id, entry]));
    const codeBlocks = [];
    const stubReader = {
        catalogClasses   : catalogMap,
        classHref        : id => '#/reference/' + encodeURIComponent(id),
        copiedCodeIndex  : null,
        currentClass     : {id: 'Neo.grid.Container'},
        memberHref       : (id, member) => `#/reference/${id}/${routeKind(member)}/${member.name}`,
        registerCodeBlock: code => {
            codeBlocks.push(code);
            return codeBlocks.length - 1
        }
    };

    const collect = (nodes, pred, out=[]) => {
        for (const node of nodes || []) {
            if (!node || typeof node !== 'object') continue;
            if (pred(node)) out.push(node);
            if (Array.isArray(node.cn)) collect(node.cn, pred, out)
        }
        return out
    };
    const textOf = node => typeof node === 'string'
        ? node
        : (node?.text || '') + (Array.isArray(node?.cn) ? node.cn.map(textOf).join('') : '');

    // 1. Live Neo.grid.Container shard: paragraphs, ordered list, bullet list, bold, {@link}
    const gridShard = JSON.parse(fs.readFileSync(path.join(docsOutputDir, 'classes/Neo.grid.Container.json'), 'utf8'));
    const gridNodes = renderMarkdown(stubReader, gridShard.description);

    expect(collect(gridNodes, n => n.tag === 'ol')).toHaveLength(1);
    expect(collect(gridNodes, n => n.tag === 'ul')).toHaveLength(1);
    expect(collect(gridNodes, n => n.tag === 'strong').map(textOf)).toEqual([
        'Virtual Scrolling:',
        'Store Integration:',
        'Column Management:',
        'Multi-Threaded:'
    ]);
    expect(collect(gridNodes, n => n.tag === 'a').map(n => n.href)).toContain('#/reference/Neo.data.Store');
    expect(gridNodes.map(textOf).join(' ')).not.toContain('**');

    // 2. Live Neo.data.Store shard: ### subheadings, nested lists, inline code inside **bold**, dedented fenced code block
    const storeShard = JSON.parse(fs.readFileSync(path.join(docsOutputDir, 'classes/Neo.data.Store.json'), 'utf8'));
    stubReader.currentClass = {id: 'Neo.data.Store'};
    codeBlocks.length = 0;
    const storeNodes = renderMarkdown(stubReader, storeShard.description);

    expect(collect(storeNodes, n => n.tag === 'h3').map(textOf)).toEqual(expect.arrayContaining([
        'Record Instantiation Strategies: Eager vs. Lazy ("Turbo Mode")',
        'Soft Hydration & Field Dependencies',
        'Progressive Loading (Streaming)'
    ]));
    const storeCodeBlocks = collect(storeNodes, n => n.cls?.includes('md-code-block'));
    expect(storeCodeBlocks).toHaveLength(1);
    expect(collect(storeCodeBlocks, n => n.cls?.includes('md-code-copy'))[0]).toMatchObject({
        data: {codeIndex: '0'},
        text: 'Copy',
        type: 'button'
    });
    expect(codeBlocks[0].startsWith('// Global setting')).toBe(true);
    expect(collect(storeNodes, n => n.tag === 'strong').some(n => collect([n], c => c.tag === 'code').length > 0)).toBe(true);
    expect(collect(storeNodes, n => n.tag === 'li' && n.cn?.some(c => c.tag === 'ul')).length).toBeGreaterThan(0);

    // 3. Inline triple-backtick mentions (Mermaid, Util.Json) stay inline <code> and never open a fenced block
    const mermaidShard = JSON.parse(fs.readFileSync(path.join(docsOutputDir, 'classes/Neo.main.addon.Mermaid.json'), 'utf8'));
    const mermaidNodes = renderMarkdown(stubReader, mermaidShard.description);
    expect(collect(mermaidNodes, n => n.cls?.includes('md-code-block'))).toHaveLength(0);
    expect(collect(mermaidNodes, n => n.tag === 'code' && n.text === 'mermaid')).toHaveLength(1);

    // 4. Inline *italic* renders cleanly without breaking multiplication or globs, and same-class {@link #member} resolves from active members
    const italicNodes = renderInlineProse({
        ...stubReader,
        allClassMembers: () => [{kind: 'config', name: 'view'}],
        currentClass   : {id: 'Neo.grid.Container'}
    }, 'Use *fast* mode for 2*3*4 and a * b * c with {@link #view}.');
    expect(collect(italicNodes, n => n.tag === 'em').map(textOf)).toEqual(['fast']);
    expect(collect(italicNodes, n => n.tag === 'a')).toEqual([
        {href: '#/reference/Neo.grid.Container/config/view', tag: 'a', text: 'view'}
    ]);

    // 4b. A member of another known class gets the `member` address, or `static` after a dot, `mounted_` names `mounted`.
    // An unknown class stays code, a misspelled one right below the class `Neo` included
    const linkNodes = renderInlineProse({
        ...stubReader,
        allClassMembers: () => [{kind: 'config', name: 'view'}, {kind: 'method', name: 'pack'}, {kind: 'method', name: 'pack', static: true}],
        catalogClasses : new Map([...catalogMap, ['Neo', {id: 'Neo'}]]),
        currentClass   : {id: 'Neo.grid.Container'}
    }, '{@link Neo.core.Base#set} {@link Neo.component.Abstract#mounted_} {@link Neo.core.Base.isClass} {@link #view_} ' +
       '{@link Neo.grid.Container#pack} {@link Neo.grid.Container.pack} {@link .pack} {@link Neo.grid.Container.view} {@link Neo.not.Known#set} {@link Neo.Mian}');
    expect(collect(linkNodes, n => n.tag === 'a').map(n => n.href)).toEqual([
        '#/reference/Neo.core.Base/member/set',
        '#/reference/Neo.component.Abstract/member/mounted',
        '#/reference/Neo.core.Base/static/isClass',
        '#/reference/Neo.grid.Container/config/view',
        '#/reference/Neo.grid.Container/method/pack',
        '#/reference/Neo.grid.Container/static/pack',
        '#/reference/Neo.grid.Container/static/pack'
    ]);
    expect(collect(linkNodes, n => n.tag === 'a').map(n => n.text)).toEqual([
        'Neo.core.Base#set', 'Neo.component.Abstract#mounted', 'Neo.core.Base.isClass', 'view', 'Neo.grid.Container#pack',
        'Neo.grid.Container.pack', 'pack'
    ]);
    expect(collect(linkNodes, n => n.tag === 'code').map(n => n.text)).toEqual(['Neo.grid.Container.view', 'Neo.not.Known#set', 'Neo.Mian']);

    // 5. MainContainer#onCopyCodeBlock scopes clipboard completion to the originating route and code block
    const prevDomAccess  = Neo.main?.DomAccess;
    const clipboardCalls = [];
    let   renderCount    = 0;
    let   resolveStale;
    let holdNextCopy = false;
    try {
        Neo.ns('Neo.main', true);
        Neo.main.DomAccess = {
            writeClipboardText: payload => {
                clipboardCalls.push(payload);
                if (holdNextCopy) {
                    holdNextCopy = false;
                    return new Promise(resolve => {
                        resolveStale = resolve
                    })
                }
                return Promise.resolve(true)
            }
        };

        const view = Object.assign(Object.create(MainContainer.prototype), {
            codeBlocks       : ['const x = 1;'],
            copiedCodeIndex  : null,
            copyFeedbackTimer: null,
            copyRequestId    : 0,
            currentClass     : {id: 'Neo.data.Store'},
            currentMember    : null,
            isDestroyed      : false,
            pendingRoute     : 1,
            renderReference() {
                renderCount++
            }
        });
        Object.defineProperty(view, 'windowId', {value: 'docs-win'});

        // Same-route control updates Copied feedback cleanly
        await view.onCopyCodeBlock({target: {data: {codeIndex: '0'}}});
        expect(clipboardCalls).toEqual([{text: 'const x = 1;', windowId: 'docs-win'}]);
        expect(view.copiedCodeIndex).toBe(0);
        expect(renderCount).toBe(1);
        view.resetCopyFeedback();

        // Deferred clipboard completion after navigating to another class must NOT flip the destination block
        holdNextCopy = true;
        const staleCopy = view.onCopyCodeBlock({target: {data: {codeIndex: '0'}}});
        view.pendingRoute++;
        view.resetCopyFeedback();
        view.currentClass = {id: 'Neo.form.field.FileUpload'};
        view.codeBlocks   = ['const upload = 2;'];
        resolveStale(true);
        await staleCopy;

        expect(view.copiedCodeIndex).toBeNull();
        expect(renderCount).toBe(1);

        // Fresh copy on the new route succeeds independently
        await view.onCopyCodeBlock({target: {data: {codeIndex: '0'}}});
        expect(view.copiedCodeIndex).toBe(0);
        expect(renderCount).toBe(2);
        view.resetCopyFeedback()
    } finally {
        if (prevDomAccess === undefined) {
            delete Neo.main.DomAccess
        } else {
            Neo.main.DomAccess = prevDomAccess
        }
    }
});

    test('orders own members ahead of inherited/mixin members, hides class-only filters on landing, and scales to 300+ members', async () => {
        const prevFetch = globalThis.fetch;

    try {
        globalThis.fetch = async url => {
            const rel  = new URL(url).pathname.replace(/^.*docs\/output\//, '');
            const data = JSON.parse(fs.readFileSync(path.join(docsOutputDir, rel), 'utf8'));
            return {ok: true, status: 200, json: async () => data}
        };

        const view = Object.assign(Object.create(MainContainer.prototype), {
            activeMemberKinds: new Set(),
            activeSearchIndex: 0,
            codeBlocks       : [],
            loaded           : new Map(),
            memberFilter     : '',
            pendingRoute     : 0,
            query            : '',
            routePrefix      : '#/reference/',
            searchEntries    : null,
            showInherited    : true,
            showProtected    : false,
            set              : values => Object.assign(view, values),
            renderReference() {}
        });
        Object.defineProperty(view, 'headingId', {value: 'test-reader__main-heading'});
        Object.defineProperty(view, 'id', {value: 'test-reader'});
        Object.defineProperty(view, 'referenceOutputBase', {value: new URL('http://127.0.0.1:8080/docs/output/')});

        view.article = {items: []};
        Object.defineProperty(view, 'docsRoot', {value: new URL('http://127.0.0.1:8080/docs/')});
        Object.defineProperty(view, 'windowId', {value: 'test-win'});

        // 1. Landing page omits class-only filters
        await MainContainer.prototype.openMember.call(view, {});
        const containsControl = (nodes, cls) => nodes.some(n => n.cls?.includes(cls) || containsControl(n.cn || [], cls));
        const landing         = view.renderMember();
        expect(containsControl(landing, 'inherited-toggle')).toBe(false);
        expect(containsControl(landing, 'protected-toggle')).toBe(false);

        // 2. Class filters live alongside the members they affect.
        await MainContainer.prototype.openMember.call(view, {classId: 'Neo.grid.Container'});
        const rendered = view.renderClass(view.currentClass).find(n => n.cls.includes('class-items')).cn;

        expect(containsControl(rendered, 'inherited-toggle')).toBe(true);
        expect(containsControl(rendered, 'protected-toggle')).toBe(true);

        const configsHeadingIdx = rendered.findIndex(n => n.tag === 'h2' && n.id === 'test-reader__sec-configs');
        const configsList       = rendered[configsHeadingIdx + 1].cn;
        const cardNames         = configsList
            .filter(n => n.cls?.includes('member-card'))
            .map(n => n.cn[0].cn[0].text);
        const dividerIdx = configsList.findIndex(n => n.cls?.includes('member-group-divider'));
        const clsIdx     = cardNames.indexOf('cls');

        expect(dividerIdx).toBeGreaterThan(0);
        expect(clsIdx).toBeGreaterThan(0);
        expect(cardNames).not.toContain('_vdom');
        for (const ownName of ['body', 'columns', 'headerToolbar', 'store']) {
            expect(cardNames.indexOf(ownName)).toBeGreaterThanOrEqual(0);
            expect(cardNames.indexOf(ownName)).toBeLessThan(clsIdx)
        }

        // Pure helper preserves own-first order without mutating input
        const sample = [
            {declaringClass: 'Neo.core.Base', name: 'a'},
            {declaringClass: 'Neo.grid.Container', name: 'z'}
        ];
        expect(orderOwnMembersFirst(sample, 'Neo.grid.Container').map(m => m.name)).toEqual(['z', 'a']);

        // 3. 300+-member classes render cleanly
        for (const bigClass of ['Neo.component.Base', 'Neo.grid.View']) {
            await MainContainer.prototype.openMember.call(view, {classId: bigClass});
            const titleLine = view.renderClass(view.currentClass)[0].cn.find(n => n.cls.includes('title-line')).cn;
            expect(titleLine.find(n => n.tag === 'h1')?.text).toBe(bigClass);
            expect(view.allClassMembers(view.currentClass).length).toBeGreaterThan(200)
        }
        } finally {
            globalThis.fetch = prevFetch
        }
    })
});

test('supports keyboard search navigation, ARIA 1.2 combobox/listbox, slash focus, and guarded Escape', () => {
    expect(moveSearchIndex({current: 0, count: 3, key: 'ArrowDown'})).toBe(1);
    expect(moveSearchIndex({current: 2, count: 3, key: 'ArrowDown'})).toBe(0);
    expect(moveSearchIndex({current: 0, count: 3, key: 'ArrowUp'})).toBe(2);
    expect(moveSearchIndex({current: 59, count: 90, key: 'ArrowDown'})).toBe(0);
    expect(moveSearchIndex({current: 0, count: 0, key: 'ArrowDown'})).toBe(0);

    expect(isSearchFocusKey({key: '/', target: {tagName: 'main'}})).toBe(true);
    expect(isSearchFocusKey({key: '/', target: {tagName: 'input'}})).toBe(false);
    expect(isSearchFocusKey({key: '/', target: {tagName: 'textarea'}})).toBe(false);
    expect(isSearchFocusKey({key: '/', target: {tagName: 'select'}})).toBe(false);
    expect(isSearchFocusKey({key: '/', target: {isContentEditable: true, tagName: 'div'}})).toBe(false);
    expect(isSearchFocusKey({ctrlKey: true, key: '/', target: {tagName: 'main'}})).toBe(false);
    expect(isSearchFocusKey({altKey: true, key: '/', target: {tagName: 'main'}})).toBe(false);
    expect(isSearchFocusKey({key: '/', metaKey: true, target: {tagName: 'main'}})).toBe(false);

    const results = [
        {classId: 'Neo.core.Base', kind: null, name: 'Neo.core.Base'},
        {classId: 'Neo.component.Base', kind: 'method', name: 'focus'}
    ];
    const focusCalls  = [];
    const routeCalls  = [];
    const scrollCalls = [];
    let   renderCalls = 0;

    const prevSetRoute  = Neo.Main?.setRoute;
    const prevDomAccess = Neo.main?.DomAccess;
    try {
        Neo.ns('Neo.Main', true);
        Neo.ns('Neo.main', true);
        Neo.Main.setRoute  = payload => routeCalls.push(payload);
        Neo.main.DomAccess = {scrollIntoView: payload => scrollCalls.push(payload)};

        // The toolbar's search field: `clear()` fires `change` when it held a text
        const field = {
            clear: () => reader.query && reader.onSearchChange({value: null}),
            focus: options => focusCalls.push(options)
        };

        const reader = Object.assign(Object.create(MainContainer.prototype), {
            activeSearchIndex: 0,
            catalog          : null,
            currentClass     : null,
            currentMember    : null,
            error            : '',
            query            : '',
            routePrefix      : '#/reference/',
            showInherited    : true,
            showProtected    : false,
            getReference     : name => name === 'search' ? field : null,
            set              : values => Object.assign(reader, values),
            setBrowserOpen   : () => {},
            renderNavigation() {
                renderCalls++
            }
        });
        Object.defineProperty(reader, 'id', {value: 'reader'});
        Object.defineProperty(reader, 'mounted', {value: false, writable: true});
        Object.defineProperty(reader, 'windowId', {value: 'win-1'});
        Object.defineProperty(reader, 'matches', {get() { return this.query ? results : [] }});

        // '/' comes from the whole page: a reader that is off the page leaves it alone
        reader.onContainerKey({key: '/', target: {tagName: 'main'}});
        expect(focusCalls).toEqual([]);

        // On the page it focuses the search input with keyboard modality
        reader.mounted = true;
        reader.onContainerKey({key: '/', target: {tagName: 'body'}});
        expect(focusCalls).toEqual([{modality: 'keyboard'}]);
        reader.mounted = false;

        // Empty Escape is a clean no-op
        reader.onSearchKey({key: 'Escape'});
        expect(renderCalls).toBe(0);

        // ArrowDown moves selection to row 1 and reveals the active option without stealing input focus
        reader.query = 'base';
        reader.onSearchKey({key: 'ArrowDown'});
        expect(reader.activeSearchIndex).toBe(1);
        expect(renderCalls).toBe(1);
        expect(scrollCalls).toEqual([{
            behavior: 'auto',
            block   : 'nearest',
            id      : 'reader__result-1',
            inline  : 'nearest',
            windowId: 'win-1'
        }]);

        // Wrapping ArrowDown → 0 and ArrowUp → 1 each reveal the wrapped option
        reader.onSearchKey({key: 'ArrowDown'});
        expect(reader.activeSearchIndex).toBe(0);
        reader.onSearchKey({key: 'ArrowUp'});
        expect(reader.activeSearchIndex).toBe(1);
        expect(scrollCalls.map(c => c.id)).toEqual(['reader__result-1', 'reader__result-0', 'reader__result-1']);
        expect(focusCalls).toEqual([{modality: 'keyboard'}]);

        const searchNodes = renderSearch(reader, results);
        const listbox     = searchNodes.find(n => n.role === 'listbox');
        expect(listbox.id).toBe('reader__results');
        expect(listbox.cn[0]).toMatchObject({id: 'reader__result-0', role: 'option', 'aria-selected': 'false'});
        expect(listbox.cn[1]).toMatchObject({id: 'reader__result-1', role: 'option', 'aria-selected': 'true'});
        expect(listbox.cn[1].cls).toContain('result-active');

        expect(searchFieldAttributes(reader, reader.matches)).toMatchObject({
            role                   : 'combobox',
            'aria-activedescendant': 'reader__result-1',
            'aria-controls'        : 'reader__results',
            'aria-expanded'        : 'true'
        });

        // Enter navigates to highlighted row 1 (not row 0)
        reader.onSearchKey({key: 'Enter'});
        expect(routeCalls).toEqual([{value: '/reference/Neo.component.Base/method/focus', windowId: 'win-1'}]);
        expect(reader.focusSelection).toBe('#/reference/Neo.component.Base/method/focus');

        // Non-empty Escape clears query and resets activeSearchIndex
        reader.onSearchKey({key: 'Escape'});
        expect(reader.query).toBe('');
        expect(reader.activeSearchIndex).toBe(0);
        expect(renderCalls).toBe(4);

        expect(searchFieldAttributes(reader, reader.matches)).toMatchObject({
            'aria-activedescendant': null,
            'aria-controls'        : null,
            'aria-expanded'        : 'false'
        })
    } finally {
        if (prevSetRoute === undefined) {
            delete Neo.Main.setRoute
        } else {
            Neo.Main.setRoute = prevSetRoute
        }
        if (prevDomAccess === undefined) {
            delete Neo.main.DomAccess
        } else {
            Neo.main.DomAccess = prevDomAccess
        }
    }
});

test('ranks Engine entry classes first in reference search', () => {
    const classes = [
        {id: 'Portal.view.home.parts.Grid', isEngineSource: true,  root: 'apps'},
        {id: 'Shop.view.Grid',              isEngineSource: false, root: 'apps'},
        {id: 'Neo.layout.Grid',             root: 'src'},
        {id: 'Neo.grid.Row',                root: 'src'},
        {id: 'Neo.grid.Body',               root: 'src'},
        {id: 'Neo.grid.View',               ntype: 'grid-view',      root: 'src'},
        {id: 'Neo.grid.Columns',            root: 'src'},
        {id: 'Neo.grid.Container',          ntype: 'grid-container', root: 'src'},
        {id: 'Neo.component.mwc.Button',    root: 'src'},
        {id: 'Neo.grid.header.Button',      root: 'src'},
        {id: 'Neo.tab.header.Button',       root: 'src'},
        {id: 'Neo.table.header.Button',     root: 'src'},
        {id: 'Neo.button.Split',            ntype: 'split-button', root: 'src'},
        {id: 'Neo.button.Base',             ntype: 'button',       root: 'src'},
        {id: 'Neo.data.Store',              ntype: 'store',        root: 'src'},
        {id: 'Neo.worker.Data',             root: 'src'}
    ];
    const searchEntries = [
        [7,  'c', 'columns', null, 'p', 0],
        [12, 'c', 'menu',    null, 'p', 0],
        [13, 'c', 'text',    null, 'p', 0],
        [14, 'm', 'load',    null, 'p', 0]
    ];

    for (const entries of [null, searchEntries]) {
        const search = query => findReferenceMatches({
            catalog      : {classes},
            query,
            searchEntries: entries,
            showProtected: false
        }).filter(match => match.kind === null).map(match => match.classId);

        const gridHits = search('grid');
        expect(gridHits.slice(0, 3)).toEqual(['Neo.grid.Container', 'Neo.grid.View', 'Neo.layout.Grid']);
        expect(gridHits).not.toContain('Portal.view.home.parts.Grid');
        expect(gridHits[3]).toBe('Shop.view.Grid');

        expect(search('button').slice(0, 2)).toEqual(['Neo.button.Base', 'Neo.button.Split']);
        expect(search('split')[0]).toBe('Neo.button.Split');
        expect(search('store')[0]).toBe('Neo.data.Store');
        expect(search('data')[0]).toBe('Neo.data.Store');

        expect(search('Neo.grid.header.Button')[0]).toBe('Neo.grid.header.Button');
        expect(search('Neo.layout.Grid')[0]).toBe('Neo.layout.Grid');
        expect(search('Portal.view.home.parts.Grid')[0]).toBe('Portal.view.home.parts.Grid');
        expect(search('Shop.view.Grid')[0]).toBe('Shop.view.Grid')
    }

    const landingCatalog = new Map(referenceLandingTopics.map(([id]) => [id, {id}])),
          landingNodes   = renderLanding({
              catalog       : {counts: {}},
              catalogClasses: landingCatalog,
              classHref     : id => '#/reference/' + id,
              headingId     : 'heading'
          }),
          landingCardIds = landingNodes.find(node => node.cls?.includes('landing-grid')).cn
              .map(card => card.cn[0].cn.find(child => child.tag === 'code').text);

    expect(landingCardIds).toEqual(referenceLandingTopics.map(([id]) => id))
});

test('explains foundational primitives, reusable Engine building blocks and example app scope on landing', () => {
    const scopeIds = [
              'Neo.component.Markdown',
              'Neo.tree.List',
              'Neo.app.content.Component',
              'Neo.app.content.TreeList'
          ],
          textOf   = node => typeof node === 'string'
              ? node
              : (node?.text || '') + (Array.isArray(node?.cn) ? node.cn.map(textOf).join('') : ''),
          findAll  = (nodes, pred, out=[]) => {
              for (const node of nodes || []) {
                  if (!node || typeof node !== 'object') continue;
                  if (pred(node)) out.push(node);
                  if (Array.isArray(node.cn)) findAll(node.cn, pred, out)
              }
              return out
          };

    const fullCatalog = new Map(scopeIds.map(id => [id, {id}])),
          fullHero    = renderLanding({
              catalog       : {counts: {src: {classes: 591, configs: 4102, events: 290, methods: 8323}}},
              catalogClasses: fullCatalog,
              classHref     : id => '#/reference/' + id,
              headingId     : 'heading'
          })[0],
          note        = findAll(fullHero.cn, node => node.tag === 'p' && node.cls?.includes('landing-scope-note'))[0];

    expect(note).toBeTruthy();

    const noteText = textOf(note);
    expect(noteText).toContain('foundational primitives');
    expect(noteText).toContain('reusable application building blocks');
    expect(noteText).toContain('Neo.app.content');
    expect(noteText).toContain('Bundled example apps live outside these counts.');
    expect(noteText).not.toMatch(/\d/);
    expect(findAll(note.cn, node => node.tag === 'a').map(node => node.href))
        .toEqual(scopeIds.map(id => '#/reference/' + id));

    const emptyHero = renderLanding({
              catalog       : {counts: {}},
              catalogClasses: new Map(),
              headingId     : 'heading'
          })[0],
          emptyNote = findAll(emptyHero.cn, node => node.tag === 'p' && node.cls?.includes('landing-scope-note'))[0];

    expect(emptyNote).toBeTruthy();
    expect(findAll(emptyNote.cn, node => node.tag === 'a')).toEqual([]);
    expect(findAll(emptyNote.cn, node => node.tag === 'code').map(node => node.text)).toContain('Neo.app.content');

    expect(isListedClass({id: 'Neo.app.content.Component', isEngineSource: true, root: 'src'})).toBe(true);
    expect(isListedClass({id: 'Portal.view.learn.Component', isEngineSource: true, root: 'apps'})).toBe(false)
});

test('derives reusable app content summaries and base-class links from source JSDoc', async () => {
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-app-content-docs-')),
          files  = [
              'src/component/Markdown.mjs',
              'src/tree/List.mjs',
              'src/app/content/Component.mjs',
              'src/app/content/Container.mjs',
              'src/app/content/TreeList.mjs'
          ],
          textOf = node => typeof node === 'string'
              ? node
              : (node?.text || '') + (Array.isArray(node?.cn) ? node.cn.map(textOf).join('') : ''),
          linksOf = nodes => {
              const hrefs = [],
                    walk  = node => {
                        if (!node || typeof node !== 'object') return;
                        if (node.tag === 'a' && node.href) hrefs.push(node.href);
                        if (Array.isArray(node.cn)) node.cn.forEach(walk)
                    };
              (nodes || []).forEach(walk);
              return hrefs
          };

    try {
        await buildReferencePreview({
            cwd      : repoRoot,
            files,
            insideNeo: true,
            outputDir: tmpOut
        });

        const catalog    = JSON.parse(fs.readFileSync(path.join(tmpOut, 'index.json'), 'utf8')),
              catalogMap = new Map(catalog.classes.map(entry => [entry.id, entry])),
              stubReader = {
                  catalogClasses   : catalogMap,
                  classHref        : id => '#/reference/' + id,
                  copiedCodeIndex  : null,
                  memberHref       : (id, member) => `#/reference/${id}/${routeKind(member)}/${member.name}`,
                  registerCodeBlock: () => 0
              };

        const componentEntry = catalogMap.get('Neo.app.content.Component'),
              componentShard = JSON.parse(fs.readFileSync(path.join(tmpOut, componentEntry.file), 'utf8')),
              componentLead  = componentEntry.summary.split(/\n\s*\n/)[0],
              componentNodes = renderMarkdown({...stubReader, currentClass: componentEntry}, componentShard.description),
              componentProse = componentNodes.map(textOf).join(' ');

        expect(componentLead.startsWith('Reusable ')).toBe(true);
        expect(componentLead).not.toContain('Portal');
        expect(linksOf(componentNodes)).toContain('#/reference/Neo.component.Markdown');
        expect(componentProse).toMatch(/Portal.*example/i);

        const treeEntry = catalogMap.get('Neo.app.content.TreeList'),
              treeShard = JSON.parse(fs.readFileSync(path.join(tmpOut, treeEntry.file), 'utf8')),
              treeLead  = treeEntry.summary.split(/\n\s*\n/)[0],
              treeNodes = renderMarkdown({...stubReader, currentClass: treeEntry}, treeShard.description),
              treeProse = treeNodes.map(textOf).join(' ');

        expect(treeLead.startsWith('Reusable ')).toBe(true);
        expect(treeLead).not.toContain('Learn, Blog, and Release');
        expect(linksOf(treeNodes)).toContain('#/reference/Neo.tree.List');
        expect(treeProse).toMatch(/Used by Portal/i)
    } finally {
        fs.rmSync(tmpOut, {force: true, recursive: true})
    }
});
