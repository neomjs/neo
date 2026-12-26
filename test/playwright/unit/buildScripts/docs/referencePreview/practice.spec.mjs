import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'DocsPracticeTest'}});

import {expect, test}                                 from '@playwright/test';
import {createHash}                                   from 'node:crypto';
import {readFileSync}                                 from 'node:fs';
import path                                           from 'node:path';
import Neo                                            from '../../../../../../src/Neo.mjs';
import * as core                                      from '../../../../../../src/core/_export.mjs';
import Example                                        from '../../../../../../apps/portal/model/Example.mjs';
import {EXAMPLES_DIR, readExampleCatalog}             from '../../../../../../buildScripts/util/exampleCatalog.mjs';
import {extractFileClasses}                           from '../../../../../../buildScripts/docs/referencePreview/extractor.mjs';
import {resolveClassCatalog}                          from '../../../../../../buildScripts/docs/referencePreview/catalogResolver.mjs';
import {buildPractice, compilePractice, readPassages} from '../../../../../../buildScripts/docs/referencePreview/practice.mjs';

const root    = path.resolve(import.meta.dirname, '../../../../../..'),
      api     = 'Neo.grid.Container/config/columns',
      paging  = 'Neo.data.Store/config/pageSize',
      marker  = '<!-- neo-api: ' + api + ' -->',
      id      = 'guides/datahandling/Grids',
      catalog = resolveClassCatalog([
          'src/data/Store.mjs', 'src/grid/Container.mjs', 'src/util/Rectangle.mjs', 'src/button/Base.mjs',
          'src/dashboard/dock/Workspace.mjs', 'src/util/HashHistory.mjs'
      ].flatMap(srcPath => {
          const absPath = path.join(root, srcPath);
          return extractFileClasses({absPath, srcPath, source: readFileSync(absPath, 'utf8')})
      })),
      cards = (await readExampleCatalog(path.join(root, EXAMPLES_DIR))).records,
      card  = (key, target) => ({...cards.find(row => row.id === key), teaches: [target]}),
      build = (options = {}) => compilePractice({
          cards: [], guides: [], catalog, packageVersion: '1.0.0', ...options
      });

test('only a declaration attached to a unique real heading supplies the lesson', () => {
    const read = markdown => readPassages({id, markdown}),
          text = '### Groups\n\n' + marker;

    expect(read(text)).toEqual([{api, anchor: 'groups', title: 'Groups'}]);
    expect(read(text.replace('Groups', 'Quarters'))[0].anchor).toBe('quarters');
    expect(read('## Group `children` &amp; **labels** ![skip](icon.png)\n\n' + marker)[0].anchor).toBe('group-children--labels');
    expect(read('~~~html\n' + text + '\n~~~')).toEqual([]);
    expect(read('### Groups')).toEqual([]);
    expect(() => read(text + '\n\n## Groups!')).toThrow(/ambiguous heading/);
    expect(() => read('## Groups\n\nUnrelated text.\n\n' + marker)).toThrow(/immediately below/);
    expect(() => read(text + '\n\n' + marker)).toThrow()
});

test('lessons and redirects must own their unsuffixed route in the article', () => {
    const groups = '## Groups\n',
          fence  = '~~~md\n' + groups + '~~~\n',
          alias  = (markdown, anchor) => readPassages({id, markdown, aliases: [{from: 'old', anchor}]});

    for (const [markdown, anchor] of [
        [groups + groups + '## Groups 1\n', 'groups-1'],
        [fence + groups, 'groups']
    ]) {
        expect(() => readPassages({id, markdown: markdown + marker})).toThrow(/ambiguous heading/);
        expect(() => alias(markdown, anchor)).toThrow(/old.*ambiguous section/)
    }

    expect(() => alias(fence, 'groups')).toThrow(/ambiguous section/);
    expect(readPassages({id, markdown: '## Groups 1\n' + marker + '\n' + groups + groups})[0].anchor).toBe('groups-1');
    expect(alias(groups + fence, 'groups')).toEqual([])
});

test('the real catalog supplies four working cards without pulling in unrelated examples or code', () => {
    const pilot = {
              cards: [
                  card('grid-server-side', paging), card('grid-header-groups', api),
                  card('dock-layouts', 'Neo.dashboard.dock.Workspace'), card('button-base', 'Neo.button.Base')
              ],
              guides: [{id, passages: [{api, title: 'Grouped Column Headers', anchor: 'grouped-column-headers'}]}]
          },
          result = build(pilot),
          {entries, packageVersion} = JSON.parse(result.data);

    expect(build()).toBeNull();
    expect(build(pilot)).toEqual(result);
    expect(result.binding.digest).toBe(createHash('sha256').update(result.data).digest('hex'));
    expect(packageVersion).toBe('1.0.0');
    expect(result.bytes).toBeLessThan(100_000);
    expect(result.omitted).toEqual([]);
    expect(entries[api].guides).toEqual([{id, title: 'Grouped Column Headers', anchor: 'grouped-column-headers'}]);
    expect(entries[paging].examples[0].urls.dist_prod).toBe('dist/production/examples/grid/serverSide/index.html');
    expect(Example.matchesEnvironment(entries['Neo.dashboard.dock.Workspace'].examples[0], 'phone')).toBe(false);
    expect(entries['Neo.util.HashHistory']).toBeUndefined();
    expect(entries['Neo.button.Base'].examples).toHaveLength(1);
    expect(entries[api].examples[0]).not.toHaveProperty('image');
    expect(entries[api].examples[0]).not.toHaveProperty('sourceUrl')
});

test('the published guide tree and catalog contain the selected passages and demonstrations', async () => {
    const result    = await buildPractice(root, catalog),
          {entries} = JSON.parse(result.data);

    for (const [key, guide, anchor, example] of [
        [paging, 'guides/datahandling/Tables', 'loading-changes-what-all-rows-means', 'grid-server-side'],
        [api, id, 'grouped-column-headers', 'grid-header-groups'],
        ['Neo.dashboard.dock.Workspace', 'guides/uibuildingblocks/DockLayouts', 'adopting-docking-in-your-application', 'dock-layouts']
    ]) {
        expect(entries[key].guides, key).toContainEqual(expect.objectContaining({id: guide, anchor}));
        expect(entries[key].examples.map(row => row.id), key).toContain(example)
    }

    expect(entries['Neo.button.Base'].examples.map(row => row.id)).toEqual(['button-base']);
    expect(entries['Neo.util.HashHistory']).toBeUndefined()
});

test('a hidden target retains its declaration and does not erase another available action', () => {
    const demo = card('grid-header-groups', api);
    demo.hiddenIn = ['devmode'];
    demo.urls = {...demo.urls, dist_prod: demo.urls.dist_prod + '?edition=one#demo'};
    const result = build({
              cards : [demo],
              guides: [{id, hidden: true, passages: [{api, title: 'Groups', anchor: 'groups'}]}]
          }),
          entry = JSON.parse(result.data).entries[api];

    expect(entry.guides).toEqual([]);
    expect(entry.examples[0].urls).not.toHaveProperty('devmode');
    expect(Example.href(entry.examples[0], 'dist_prod', {theme: 'dark'})).toContain('?edition=one&theme=dark#demo');
    expect(result.omitted).toEqual([id + '#groups', 'grid-header-groups/devmode']);
    demo.hidden = true;
    expect(JSON.parse(build({cards: [demo]}).data).entries[api]).toEqual({guides: [], examples: []})
});

test('real mode exclusions keep the three published HTTPS links and query-bearing examples keep their edition', () => {
    const glass     = card('liquid-glass', api),
          book      = card('gallery-book', paging),
          result    = build({cards: [glass, book]}),
          {entries} = JSON.parse(result.data);

    expect(result.omitted).toEqual(['liquid-glass/devmode']);
    for (const [source, key] of [[glass, api], [book, paging]]) {
        const record = entries[key].examples[0];

        for (const mode of ['devmode', 'dist_dev', 'dist_esm', 'dist_prod']) {
            const options = {theme: 'neo-theme-neo-dark'};

            expect(Example.href(record, mode, options)).toBe(
                Example.publishes(source, mode) ? Example.href(source, mode, options) : null
            )
        }
    }
});

test('a malformed or ambiguous declaration cannot silently produce a plausible link', () => {
    const example = card('grid-server-side', paging),
          compile = target => build({cards: [{...example, teaches: [target]}]});

    expect(() => compile('Neo.Missing')).toThrow(/grid-server-side.*unknown Engine API/);
    expect(() => compile('Neo.data.Store/config/renamed')).toThrow(/grid-server-side.*renamed/);
    expect(() => compile('Neo.util.Rectangle/method/clone')).toThrow(/ambiguous.*instance.*static/);
    expect(() => build({cards: [example, example]})).toThrow(/duplicate lesson/);
    for (const devmode of ['//external.invalid', 'examples/../index.html', 'https://name@external.invalid/', 'javascript:void(0)']) {
        expect(() => build({cards: [{...example, urls: {devmode}}]})).toThrow(/invalid devmode/)
    }
    expect(() => build({cards: [{...example, name: '漢'.repeat(34000)}]})).toThrow(/100 KB/)
});
