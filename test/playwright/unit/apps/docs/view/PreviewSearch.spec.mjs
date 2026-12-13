import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {name: 'DocsPreviewSearchTest'}
});

import fs                      from 'node:fs';
import os                      from 'node:os';
import path                    from 'node:path';
import {fileURLToPath}         from 'node:url';
import {test, expect}          from '@playwright/test';
import Neo                     from '../../../../../../src/Neo.mjs';
import * as core               from '../../../../../../src/core/_export.mjs';
import MainContainer           from '../../../../../../docs/app/preview/MainContainer.mjs';
import {buildReferencePreview} from '../../../../../../buildScripts/docs/referencePreview/build.mjs';
import {extractFileClasses,
        resolveClassCatalog}   from '../../../../../../buildScripts/docs/referencePreview/extractor.mjs';

const repoRoot = fileURLToPath(new URL('../../../../../../', import.meta.url));

test('finds a class without declared members and keeps inherited member search intact', () => {
    const classes = [
        {id: 'Neo.core.Base', parent: null, members: []},
        {id: 'Neo.component.Base', parent: 'Neo.core.Base', members: [
            {id: 'Neo.component.Base#method/focus', kind: 'method', name: 'focus'}
        ]},
        {id: 'Neo.button.Split', parent: 'Neo.component.Base', members: []}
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

    view.query = 'Split focus';

    expect(view.matches.map(match => view.resultHref(match))).toEqual(['#/reference/Neo.button.Split/method/focus']);

    // Also verify inherited and mixin search when lazy search.json tuples are loaded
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

test('resolves docs/output/reference-preview/ across all Engine, Pages, and neo-app deployment cells', () => {
    const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'location');
    const resolveFor     = href => {
        Object.defineProperty(globalThis, 'location', {configurable: true, writable: true, value: {href}});
        return Object.getOwnPropertyDescriptor(MainContainer.prototype, 'referenceOutputBase').get.call({}).href
    };

    try {
        expect(resolveFor('http://127.0.0.1:8080/src/worker/App.mjs')).toBe('http://127.0.0.1:8080/docs/output/reference-preview/');
        expect(resolveFor('http://127.0.0.1:8080/dist/esm/src/worker/App.mjs')).toBe('http://127.0.0.1:8080/dist/esm/docs/output/reference-preview/');
        expect(resolveFor('http://127.0.0.1:8080/dist/development/appworker.js')).toBe('http://127.0.0.1:8080/dist/development/docs/output/reference-preview/');
        expect(resolveFor('http://127.0.0.1:8080/dist/production/appworker.js')).toBe('http://127.0.0.1:8080/dist/production/docs/output/reference-preview/');
        expect(resolveFor('https://neomjs.com/dist/production/appworker.js')).toBe('https://neomjs.com/dist/production/docs/output/reference-preview/');
        expect(resolveFor('http://127.0.0.1:8080/node_modules/neo.mjs/src/worker/App.mjs')).toBe('http://127.0.0.1:8080/docs/output/reference-preview/');
        expect(resolveFor('http://127.0.0.1:8080/dist/esm/node_modules/neo.mjs/src/worker/App.mjs')).toBe('http://127.0.0.1:8080/dist/esm/docs/output/reference-preview/')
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
            expandedNamespaces: new Set(),
            loaded            : new Map(),
            pendingRoute      : 0,
            set               : values => Object.assign(view404, values),
            renderReference() {}
        });
        Object.defineProperty(view404, 'referenceOutputBase', {value: new URL('http://127.0.0.1:8080/docs/output/reference-preview/')});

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
                expandedNamespaces: new Set(),
                loaded            : new Map(),
                pendingRoute      : 0,
                set               : values => Object.assign(viewBad, values),
                renderReference() {}
            });
            Object.defineProperty(viewBad, 'referenceOutputBase', {value: new URL('http://127.0.0.1:8080/docs/output/reference-preview/')});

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
    const selection    = {classId: record.id, kind: member.kind, memberId: member.name};
    const focusOptions = [];
    const requests     = [];
    const view         = Object.assign(Object.create(MainContainer.prototype), {
        currentClass      : record,
        currentMember     : member,
        expandedNamespaces: new Set(),
        pendingRoute      : 0,
        focusSelection    : selection,
        set               : values => Object.assign(view, values),
        focus             : options => focusOptions.push(options),
        waitForDomRect    : async () => ({width: 100, height: 24}),
        loadJson          : async url => {
            requests.push(new URL(url).pathname);
            return url.endsWith('/index.json') ? {schemaVersion: 2, classes: [record]} : record
        },
        promiseUpdate     : async () => {},
        renderReference() {}
    });
    Object.defineProperty(view, 'headingId', {value: 'test-reader__main-heading'});
    Object.defineProperty(view, 'matches', {value: [{classId: record.id, ...member}]});
    Object.defineProperty(view, 'mounted', {value: true});
    Object.defineProperty(view, 'referenceOutputBase', {value: new URL('https://example.invalid/docs/output/reference-preview/')});

    MainContainer.prototype.onSearchKey.call(view, {key: 'Enter'});
    await MainContainer.prototype.openMember.call(view, {...selection});

    expect(requests).toEqual([
        '/docs/output/reference-preview/index.json',
        '/docs/output/reference-preview/classes/Neo.button.Base.json'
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
            const rel = new URL(url).pathname.replace(/^.*docs\/output\/reference-preview\//, '');
            fetched.push(rel);
            const payload = shards[rel];
            return payload
                ? {ok: true, status: 200, json: async () => payload}
                : {ok: false, status: 404, json: async () => ({})}
        };

        const view = Object.assign(Object.create(MainContainer.prototype), {
            expandedNamespaces: new Set(),
            loaded            : new Map(),
            pendingRoute      : 0,
            routePrefix       : '#/reference/',
            showInherited     : true,
            showProtected     : false,
            set               : values => Object.assign(view, values),
            renderReference() {}
        });
        Object.defineProperty(view, 'headingId', {value: 'test-reader__main-heading'});
        Object.defineProperty(view, 'referenceOutputBase', {value: new URL('http://127.0.0.1:8080/dist/production/docs/output/reference-preview/')});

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

test('dark-launches with enableDocsPreviewCta: false in Portal and Docs configs', () => {
    const portalCfg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'apps/portal/neo-config.json'), 'utf8'));
    const docsCfg   = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/neo-config.json'), 'utf8'));

    expect(portalCfg.enableDocsPreviewCta).toBe(false);
    expect(docsCfg.enableDocsPreviewCta).toBe(false)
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
        'src/data/Store.mjs'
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
            const rel      = new URL(url).pathname.replace(/^.*docs\/output\/reference-preview\//, '');
            const diskPath = path.join(tmpOut, rel);
            if (!fs.existsSync(diskPath)) {
                return {ok: false, status: 404, json: async () => ({})}
            }
            const data = JSON.parse(fs.readFileSync(diskPath, 'utf8'));
            return {ok: true, status: 200, json: async () => data}
        };

        const view = Object.assign(Object.create(MainContainer.prototype), {
            expandedNamespaces: new Set(),
            loaded            : new Map(),
            pendingRoute      : 0,
            routePrefix       : '#/reference/',
            showInherited     : true,
            showProtected     : true,
            set               : values => Object.assign(view, values),
            renderReference() {}
        });
        Object.defineProperty(view, 'docsRoot', {value: new URL('http://127.0.0.1:8080/docs/')});
        Object.defineProperty(view, 'headingId', {value: 'test-reader__main-heading'});
        Object.defineProperty(view, 'id', {value: 'test-reader'});
        Object.defineProperty(view, 'referenceOutputBase', {value: new URL('http://127.0.0.1:8080/docs/output/reference-preview/')});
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
        expect(ownPublic.has('#/reference/Neo.button.Base/static-field/iconPositions')).toBe(false);

        const ownWithProtected = renderedHrefs({showInherited: false, showProtected: true});
        expect(ownWithProtected.has('#/reference/Neo.button.Base/static-field/iconPositions')).toBe(true);
        expect(ownWithProtected.has('#/reference/Neo.button.Base/config/cls')).toBe(false);
        expect(ownWithProtected.has('#/reference/Neo.button.Base/config/mounted')).toBe(false);

        const withInherited = renderedHrefs({showInherited: true, showProtected: false});
        expect(withInherited.has('#/reference/Neo.button.Base/config/cls')).toBe(true);
        expect(withInherited.has('#/reference/Neo.button.Base/config/mounted')).toBe(false);
        expect(withInherited.has('#/reference/Neo.button.Base/static-field/iconPositions')).toBe(false);

        const withAll = renderedHrefs({showInherited: true, showProtected: true});
        expect(withAll.has('#/reference/Neo.button.Base/config/mounted')).toBe(true);
        expect(withAll.has('#/reference/Neo.button.Base/static-field/iconPositions')).toBe(true);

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
        expect(toJsonFacts.some(node => node.tag === 'dt' && node.text === 'Overrides')).toBe(false)
    } finally {
        globalThis.fetch = prevFetch;
        fs.rmSync(tmpOut, {force: true, recursive: true})
    }
});
