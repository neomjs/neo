import {expect, test}       from '@playwright/test';
import {readFile}           from 'node:fs/promises';
import {fileURLToPath}      from 'node:url';
import {readExampleCatalog} from '../../../../../buildScripts/util/exampleCatalog.mjs';

const root    = new URL('../../../../../', import.meta.url),
      edition = new URL('resources/gallery-books/preview-01/edition.json', root);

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
