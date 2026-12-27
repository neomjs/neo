import {expect, test}                            from '@playwright/test';
import {access, readFile}                        from 'node:fs/promises';
import {fileURLToPath}                           from 'node:url';
import {readExampleCatalog}                      from '../../../../../buildScripts/util/exampleCatalog.mjs';
import {decodeExperiment, decodeExperimentRoute} from '../../../../../docs/app/view/experimentRecipe.mjs';

const root            = new URL('../../../../../', import.meta.url),
      edition         = new URL('resources/gallery-books/preview-01/edition.json', root),
      releaseEditions = [{
          chapterCount  : 9,
          pageCount     : 32,
          releaseVersion: '14.3.0',
          slug          : 'engine-14-3',

          paths: [
              'docs/index.html',
              'examples/tidewatch/index.html',
              'examples/tidewatchWatchroom/index.html',
              'examples/worker/gravityDesk/index.html',
              'examples/worker/aetherTunnel/index.html',
              'examples/worker/resonanceTable/index.html',
              'examples/component/juliaAtlas/index.html',
              'examples/component/poincareDisk/index.html',
              'examples/component/hyperbolicPants/index.html',
              'examples/component/modularTorus/index.html',
              'examples/component/billiardSurface/index.html',
              'examples/component/kleinianPearls/index.html',
              'examples/worker/northStar/index.html',
              'examples/worker/mendedYear/index.html',
              'examples/gantt/taskEditor/index.html',
              'examples/gantt/taskColumns/index.html',
              'examples/theme/variables/index.html',
              'examples/theme/overprint/index.html',
              'examples/button/segmented/index.html',
              'examples/list/valuePicker/index.html',
              'apps/finance/index.html',
              'examples/dashboard/glassHouse/index.html'
          ]
      }, {
          chapterCount  : 4,
          pageCount     : 8,
          releaseVersion: '14.3.1',
          slug          : 'engine-14-3-1',

          paths: [
              'docs/index.html',
              'examples/grid/serverSide/index.html',
              'examples/component/hopfFibration/index.html',
              'apps/portal/index.html'
          ]
      }];

for (const {chapterCount, pageCount, paths, releaseVersion, slug} of releaseEditions) {
    test(`the Engine ${releaseVersion} release edition opens complete spreads and launches the pictured examples`, async () => {
        const url                                  = new URL(`resources/gallery-books/${slug}/edition.json`, root),
              book                                 = JSON.parse(await readFile(url, 'utf8')),
              {chapters, cover, exampleIds, pages} = book,
              {records}                            = await readExampleCatalog(fileURLToPath(new URL('apps/portal/resources/data/examples/', root)));

        expect(book.id).toBe(slug);
        expect(book.releaseVersion).toBe(releaseVersion);
        expect(pages).toHaveLength(pageCount);
        expect(chapters).toHaveLength(chapterCount);
        expect(new Set(pages.map(page => page.id)).size).toBe(pages.length);
        expect(new Set(chapters.map(chapter => chapter.id)).size).toBe(chapters.length);

        const starts = chapters.map(chapter => pages.findIndex(page => page.id === chapter.pageId));
        expect(starts[0]).toBe(0);
        expect(starts).toEqual([...new Set(starts)].sort((a, b) => a - b));
        expect(starts.every(i => i >= 0 && i % 2 === 0)).toBe(true);

        for (const plate of [cover, ...pages]) {
            expect(plate.image, plate.id).toMatch(/^images\/[a-z0-9-]+\.jpg$/);
            const bytes = await readFile(new URL(plate.image, url));
            expect(bytes.readUInt16BE(0), plate.id).toBe(0xffd8);
            expect(bytes.readUInt16BE(bytes.length - 2), plate.id).toBe(0xffd9);
            expect(plate.alt.trim(), plate.id).toBeTruthy()
        }

        const coveredPaths = new Set();

        for (const page of pages) {
            const target  = new URL(page.targetPath, 'https://neomjs.com/'),
                  fileUrl = new URL(page.targetPath, root),
                  config  = JSON.parse(await readFile(new URL('neo-config.json', fileUrl), 'utf8'));

            await access(fileUrl);
            expect(config.themes, page.id).toContain(page.theme);
            target.searchParams.set('theme', page.theme);
            expect(page.href, page.id).toBe(target.href);
            expect(page.caption.trim(), page.id).toBeTruthy();
            coveredPaths.add(target.pathname.slice(1));

            // A pictured page that has a record in the catalogue names it, so the Portal can lend it to the edition
            const record = records.find(item => new URL(item.urls.devmode, target.origin).pathname === target.pathname);
            expect(page.exampleId, page.id).toBe(record?.id);

            // A page that opens a shared configuration needs a recipe the reference still accepts
            const [, classId, token] = /^#\/reference\/([^/]+)\/experiment\/(.+)$/.exec(target.hash) || [];

            if (token) {
                const recipe            = decodeExperimentRoute(token),
                      [, , examplePath] = JSON.parse(recipe);

                await access(new URL(examplePath, root));
                expect(decodeExperiment(recipe, classId, examplePath), page.id).not.toBeNull()
            }
        }

        expect(coveredPaths).toEqual(new Set(paths));
        expect(exampleIds).toEqual([...new Set(pages.map(page => page.exampleId).filter(Boolean))])
    })
}

test('the Engine 14.2 release edition opens complete spreads and launches the pictured examples', async () => {
    const url                                  = new URL('resources/gallery-books/engine-14-2/edition.json', root),
          {cover, chapters, pages, exampleIds} = JSON.parse(await readFile(url, 'utf8')),
          {records}                            = await readExampleCatalog(fileURLToPath(new URL('apps/portal/resources/data/examples/', root))),
          pairEdition                          = new URL('../working-light/edition.json', url),
          flagships                            = JSON.parse(await readFile(pairEdition, 'utf8')).pages;

    expect(new Set(pages.map(page => page.id)).size).toBe(pages.length);
    expect(new Set(chapters.map(chapter => chapter.id)).size).toBe(chapters.length);
    const starts = chapters.map(chapter => pages.findIndex(page => page.id === chapter.pageId));
    expect(starts[0]).toBe(0);
    expect(starts).toEqual([...new Set(starts)].sort((a, b) => a - b));
    expect(starts.every(i => i >= 0 && i % 2 === 0)).toBe(true);

    for (const flagship of flagships) {
        expect(pages).toContainEqual(expect.objectContaining({targetPath: flagship.targetPath, theme: flagship.theme}))
    }

    for (const plate of [cover, ...pages]) {
        const bytes = await readFile(new URL(plate.image, url));
        expect(bytes.readUInt16BE(0), plate.id).toBe(0xffd8);
        expect(plate.alt.trim()).toBeTruthy()
    }

    for (const page of pages) {
        const target = new URL(page.targetPath, 'https://neomjs.com/');
        await access(new URL(page.targetPath, root));
        target.searchParams.set('theme', page.theme);
        expect(page.href).toBe(target.href);
        expect(page.caption.trim(), page.id).toBeTruthy();
        if (page.exampleId) {
            const record = records.find(item => item.id === page.exampleId);
            expect(new URL(record.urls.devmode, target.origin).pathname).toBe(target.pathname)
        }
    }
    expect(exampleIds).toEqual([...new Set(pages.map(page => page.exampleId).filter(Boolean))])
});

test('Working Light pairs each chapter with two real launches in the pictured schemes', async () => {
    const url                      = new URL('resources/gallery-books/working-light/edition.json', root),
          {cover, chapters, pages} = JSON.parse(await readFile(url, 'utf8'));

    const chapterIds = chapters.map(chapter => chapter.id);
    expect(chapterIds).toEqual(expect.arrayContaining([
        'shoreline', 'north-jetty', 'campanile', 'floor-sheet', 'note-g', 'first-actual-case',
        'seed-library', 'daybook', 'last-connection', 'middle-watch'
    ]));
    expect(chapterIds.slice(-2)).toEqual(['last-connection', 'middle-watch']);
    expect(pages).toHaveLength(chapters.length * 2);
    expect(new Set(pages.map(page => page.id)).size).toBe(pages.length);
    expect(chapters.map(chapter => chapter.pageId)).toEqual(pages.filter((_, i) => i % 2 === 0).map(page => page.id));

    for (const plate of [cover, ...pages]) {
        expect(plate.alt).toBeTruthy();
        const bytes = await readFile(new URL(plate.image, url));
        expect(bytes.readUInt16BE(0)).toBe(0xffd8);
        expect(bytes.readUInt16BE(bytes.length - 2)).toBe(0xffd9)
    }

    for (let i = 0; i < pages.length; i += 2) {
        const pair   = pages.slice(i, i + 2),
              target = new URL(pair[0].targetPath, root),
              config = JSON.parse(await readFile(new URL('neo-config.json', target), 'utf8'));

        await access(target);
        expect(pair[1].targetPath).toBe(pair[0].targetPath);
        const themes = pair.map(page => page.theme).sort();
        expect(themes[0]).toMatch(/-dark$/);
        expect(themes[1]).toBe(themes[0].replace(/-dark$/, '-light'));
        for (const page of pair) {
            expect(config.themes).toContain(page.theme);
            expect(page.href).toBe('https://neomjs.com/' + page.targetPath + '?theme=' + page.theme)
        }
    }
});

test('Preview 01 pairs six actual plates with the canonical examples in the pictured themes', async () => {
    const {id, cover, chapters, pages, exampleIds} = JSON.parse(await readFile(edition, 'utf8')),
          {records}                                = await readExampleCatalog(fileURLToPath(new URL('apps/portal/resources/data/examples/', root)));

    expect(id).toBe('preview-01');
    expect(pages).toHaveLength(6);
    expect(new Set(pages.map(page => page.id)).size).toBe(pages.length);
    expect([...new Set(pages.map(page => page.exampleId))]).toEqual(exampleIds);

    expect(chapters).toHaveLength(3);
    expect(new Set(chapters.map(chapter => chapter.id)).size).toBe(chapters.length);
    for (const chapter of chapters) {
        expect(chapter.title).toBeTruthy();
        expect(pages.some(page => page.id === chapter.pageId), chapter.id).toBe(true)
    }
    expect(chapters.map(chapter => chapter.pageId)).toEqual(['finance-light', 'copper-signal-desk-light', 'pattern-room-light']);
    for (const plate of [cover, ...pages]) {
        expect(plate.title).toBeTruthy();
        expect(plate.alt).toBeTruthy();
        const bytes = await readFile(new URL(plate.image, edition));
        expect(bytes.readUInt16BE(0)).toBe(0xffd8);
        expect(bytes.readUInt16BE(bytes.length - 2)).toBe(0xffd9)
    }

    for (const [index, page] of pages.entries()) {
        const record = records.find(item => item.id === page.exampleId),
              target = new URL(page.href),
              config = JSON.parse(await readFile(new URL('neo-config.json', new URL(page.targetPath, root)), 'utf8'));

        expect(record?.urls.devmode).toBe(page.targetPath);
        expect(target.pathname).toBe('/' + page.targetPath);
        expect(target.searchParams.get('theme')).toBe(page.theme);
        expect(config.themes).toContain(page.theme);
        expect(page.exampleId).toBe(exampleIds[Math.floor(index / 2)]);
        expect(page.theme.endsWith(index % 2 ? '-dark' : '-light')).toBe(true)
    }
});
