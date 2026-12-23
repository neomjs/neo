import {ensureDocsOutput}                            from '../../util/docsOutput.mjs';
import {expect, test}                                from '../../fixtures.mjs';
import {catalogCover, loadCatalog, walkCatalogPages} from '../utils/docsEveryClass.mjs';

/**
 * @summary Walks the odd half of the Portal's catalog pages by link and Back, the counterpart of
 * `DocsEveryClass.spec.mjs`'s even half, so no single spec carries the whole catalog walk on a hosted runner.
 */
test.describe('Docs classes under /docs', () => {
    test.beforeAll(ensureDocsOutput);

    test('Portal opens the odd pages by a click on the link which names them, with Back to that row', async ({browser, request}, testInfo) => {
        test.setTimeout(240000);

        const {children, ids, pages} = await loadCatalog(request),
              mine                   = pages.filter((_, index) => index % 2 === 1);

        testInfo.annotations.push({type: 'classes', description: String(ids.length)});

        const {failed, visited} = await walkCatalogPages({browser, pages: mine});

        expect(failed, `of ${ids.length} classes`).toEqual([]);
        expect([...visited].sort()).toEqual([...catalogCover(mine, children)].toSorted())
    });
});
