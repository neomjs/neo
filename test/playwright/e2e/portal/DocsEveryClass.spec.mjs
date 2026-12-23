import {ensureDocsOutput}                            from '../../util/docsOutput.mjs';
import {expect, test}                                from '../../fixtures.mjs';
import {catalogCover, loadCatalog, walkCatalogPages} from '../utils/docsEveryClass.mjs';

/**
 * @summary Serves every class of the Portal's catalog by its address, and walks the even half of its pages by link and
 * Back. The odd half lives in `DocsEveryClassBack.spec.mjs`, so no single spec carries the whole catalog walk on a
 * hosted runner.
 */
test.describe('Docs classes under /docs', () => {
    test.beforeAll(ensureDocsOutput);

    // The walk runs on the spec's own `{page}`, so Playwright's `workerErrors` auto-fixture covers every
    // class it visits, and a header animation does not ride along on the page the walk measures
    test.use({reducedMotion: 'reduce'});

    test('Portal opens every class by its address, and the even pages by a click on the link which names them, with Back to that row', async ({page, request}, testInfo) => {
        test.setTimeout(240000);

        const {children, ids, pages} = await loadCatalog(request),
              mine                   = pages.filter((_, index) => index % 2 === 0);

        testInfo.annotations.push({type: 'classes', description: String(ids.length)});
        expect(ids).toEqual(expect.arrayContaining(['Neo.util.Css', 'Neo.util.Json']));

        const shell   = await (await request.get('/docs')).text(),
              refused = [];

        for (const id of ids) {
            const response = await request.get('/docs/' + id);

            if (response.status() !== 200 || await response.text() !== shell) refused.push(id)
        }

        expect(refused, `addresses without the Portal, of ${ids.length}`).toEqual([]);

        const {failed, visited} = await walkCatalogPages({page, pages: mine});

        expect(failed, `of ${ids.length} classes`).toEqual([]);
        expect([...visited].sort()).toEqual([...catalogCover(mine, children)].toSorted())
    });
});
