import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'DocsPracticeLinksTest'}});

import {expect, test}                                        from '@playwright/test';
import {createHash}                                          from 'node:crypto';
import Neo                                                   from '../../../../../../src/Neo.mjs';
import * as core                                             from '../../../../../../src/core/_export.mjs';
import MainContainer                                         from '../../../../../../docs/app/view/MainContainer.mjs';
import {foldClassMembers}                                    from '../../../../../../src/util/MemberFold.mjs';
import {fetchPractice, practiceDeclarations, renderPractice} from '../../../../../../docs/app/view/practiceLinks.mjs';

const key      = 'Neo.data.Store/config/pageSize',
      base     = new URL('https://host.test/docs/output/'),
      metadata = {practiceSchemaVersion: 1, packageVersion: '1.0.0'},
      data     = JSON.stringify({...metadata, entries: {[key]: {examples: [], guides: []}}}),
      binding  = {...metadata, keys: [key], digest: createHash('sha256').update(data).digest('hex')};

test('a nearer declaration shadows the base across three overrides and nested mixins', () => {
    const record = (id, directMixins = []) => ({
              id, isEngineSource: true, directMixins, members: [{name: 'layout', kind: 'config', access: 'public'}]
          }),
          mixins = new Map([['Mixin', record('Mixin', ['Nested'])], ['Nested', record('Nested')]]),
          resolve = (keys, install = []) => {
              const lookup = practiceDeclarations({...metadata, keys});
              return foldClassMembers({
                  chain       : [record('Base'), record('Middle'), record('End', install)],
                  resolveClass: id => mixins.get(id),
                  stampExtra  : (member, cls) => ({practiceKey: lookup(member, cls)})
              }).configs[0]
          };

    expect(resolve(['Base/config/layout']).practiceKey).toBe('Base/config/layout');
    expect(resolve(['Base/config/layout', 'Middle/config/layout']).practiceKey).toBe('Middle/config/layout');
    expect(resolve(['Base/config/layout', 'Nested/config/layout'], ['Mixin'])).toMatchObject({
        declaringClass: 'Nested', practiceKey: 'Nested/config/layout'
    });
    expect(resolve(['Other/config/layout', 'Base/method/layout']).practiceKey).toBeUndefined()
});

test('missing, corrupt and stale output cannot supply a link', async () => {
    const saved = globalThis.fetch;
    try {
        for (const [body, status] of [[data + ' ', 200], ['', 404], ['not JSON', 200]]) {
            globalThis.fetch = async () => new Response(body, {status});
            expect(await fetchPractice(base, binding)).toBeNull()
        }
        globalThis.fetch = async () => new Response(data);
        expect(await fetchPractice(base, {...binding, packageVersion: '2.0.0'})).toBeNull();
        expect(await fetchPractice(base, {...binding, practiceSchemaVersion: 3})).toBeNull();
        expect(await fetchPractice(base, binding)).toEqual(JSON.parse(data).entries)
    } finally {
        globalThis.fetch = saved
    }
});

test('a late lesson can be reused by its next visit but cannot repaint a superseding page', async () => {
    const saved    = globalThis.fetch,
          deferred = Promise.withResolvers(),
          requests = [],
          reader   = {
              catalog: {practice: binding}, loaded: new Map(), pendingRoute: 1, referenceOutputBase: base,
              paints : 0, renderReference() {this.paints++}
          },
          load = (id, request) => MainContainer.prototype.loadPractice.call(reader, id, request);

    try {
        globalThis.fetch = url => {
            requests.push(url);
            return deferred.promise
        };
        await load('Neo.util.HashHistory', 1);
        expect(requests).toEqual([]);
        const first = load(key, 1);
        reader.pendingRoute = 2;
        deferred.resolve(new Response(data));
        await first;
        expect(reader.paints).toBe(0);
        reader.isDestroyed = true;
        await load(key, 2);
        expect(reader.paints).toBe(0);
        expect(reader.practiceEntries).toBeUndefined();
        reader.isDestroyed = false;
        const other = {practice: {...binding}};
        const stale = load(key, 2);
        reader.catalog = other;
        await stale;
        expect(reader.paints).toBe(0);
        expect(reader.practiceEntries).toBeUndefined();
        reader.catalog = {practice: binding};
        await load(key, 2);
        expect(reader.paints).toBe(1);
        expect(requests).toEqual([base.href + 'practice.json?v=' + binding.digest])
    } finally {
        globalThis.fetch = saved
    }
});

test('Portal preserves the selected build and consumer workspaces offer the live site separately', () => {
    const saved   = Neo.windowConfigs,
          example = {
              name: 'Paging', environments: ['Mobile'], urls: {
                  devmode  : 'examples/grid/serverSide/index.html',
                  dist_dev : 'dist/development/examples/grid/serverSide/index.html',
                  dist_esm : 'dist/esm/examples/grid/serverSide/index.html',
                  dist_prod: 'dist/production/examples/grid/serverSide/index.html?edition=old#chapter'
              }
          },
          entry = {guides: [{id: 'guides/datahandling/Tables', anchor: 'loading', title: 'Loading'}], examples: [example]},
          reader = {
              id             : 'api', windowId: 'lesson', usesPathname: true,
              docsRoot       : new URL('https://host.test/project/docs/'),
              practiceEntries: {[key]: entry},
              getTheme       : () => 'neo-theme-neo-dark'
          },
          nodes = () => renderPractice(reader, {id: 'Neo.data.TreeStore'}, {practiceKey: key})[0].cn;

    try {
        for (const [environment, path] of [['development', ''], ['dist/development', 'dist/development/'], ['dist/esm', 'dist/esm/'], ['dist/production', 'dist/production/']]) {
            Neo.windowConfigs = {lesson: {environment}};
            expect(nodes().at(-1).href).toContain('https://host.test/project/' + path + 'examples/grid/serverSide/');
            expect(nodes().at(-2)).not.toHaveProperty('target')
        }
        reader.usesPathname = false;
        reader.docsRoot = new URL('https://host.test/node_modules/neo.mjs/docs/');
        expect(nodes().some(node => node.text === 'Live site')).toBe(true);
        expect(nodes().at(-2)).toMatchObject({href: 'https://neomjs.com/learn/guides/datahandling/Tables#loading', target: '_blank'});
        expect(nodes().at(-1)).toMatchObject({
            href  : 'https://neomjs.com/dist/production/examples/grid/serverSide/index.html?edition=old&theme=neo-theme-neo-dark#chapter',
            target: '_blank', rel: 'noopener noreferrer'
        });
        example.sharedWorkers = true;
        expect(nodes().some(node => node.cls?.includes('practice-demo'))).toBe(false)
    } finally {
        if (saved === undefined) delete Neo.windowConfigs;
        else Neo.windowConfigs = saved
    }
});
