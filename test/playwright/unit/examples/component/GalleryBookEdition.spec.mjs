import {expect, test}       from '@playwright/test';
import {access, readFile}   from 'node:fs/promises';
import {fileURLToPath}      from 'node:url';
import {readExampleCatalog} from '../../../../../buildScripts/util/exampleCatalog.mjs';

const root    = new URL('../../../../../', import.meta.url),
      edition = new URL('resources/gallery-books/preview-01/edition.json', root);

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
