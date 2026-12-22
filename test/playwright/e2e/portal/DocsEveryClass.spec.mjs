import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

/**
 * @summary Clicks every subclass which the page of a class links, and goes back to its row each time, up to the first
 * failure. Runs inside the page, where a click takes a fraction of one by mouse.
 * @param {HTMLElement} article The open page, which is also what scrolls.
 * @param {String} id The class it shows.
 * @returns {Promise<{failure: String|undefined, names: String[]}>}
 */
async function walkSubclasses(article, id) {
    const links    = () => [...article.querySelectorAll('.subclass-list a')],
          linkOf   = name => links().find(link => link.textContent === name),
          paint    = () => new Promise(resolve => requestAnimationFrame(resolve)),
          title    = () => article.querySelector('h1')?.textContent,
          isInView = name => {
              const {bottom, top} = linkOf(name)?.getBoundingClientRect() ?? {},
                    view          = article.getBoundingClientRect();

              return top >= view.top && bottom <= view.bottom
          },
          until    = async check => {
              const end = performance.now() + 5000;

              while (!check() && performance.now() < end) await paint();
              return check()
          },
          names    = links().map(link => link.textContent);

    for (const name of names) {
        const link = linkOf(name),
              end  = performance.now() + 5000;

        // Back places the page twice, so the first scroll to the next row may not last. The browser reports a scroll
        // right before the next frame
        while (!isInView(name) && performance.now() < end) {
            link.scrollIntoView({block: 'center'});
            await paint()
        }

        link.click();
        if (!await until(() => title() === name)) return {failure: `${name} opens ${title()}`, names};

        history.back();
        if (!await until(() => title() === id && isInView(name))) {
            return {failure: `Back from ${name} shows ${title()} at ${article.scrollTop}`, names}
        }
    }

    return {names}
}

/**
 * @summary Walks the whole class catalog of the Portal: each class by its address, by its link and by Back.
 */
test.describe('Docs classes under /docs', () => {
    test.beforeAll(ensureDocsOutput);

    test('Portal opens every class by its address, and by a click on the link which names it, with Back to that row', async ({browser, request}, testInfo) => {
        test.setTimeout(240000);

        const {classes} = await (await request.get('/docs/output/index.json')).json(),
              listed    = classes.filter(({isEngineSource, root}) => root === 'src' || !isEngineSource),
              ids       = listed.map(({id}) => id),
              shell     = await (await request.get('/docs')).text(),
              refused   = [];

        testInfo.annotations.push({type: 'classes', description: String(ids.length)});
        expect(ids).toEqual(expect.arrayContaining(['Neo.util.Css', 'Neo.util.Json']));

        for (const id of ids) {
            const response = await request.get('/docs/' + id);

            if (response.status() !== 200 || await response.text() !== shell) refused.push(id)
        }

        expect(refused, `addresses without the Portal, of ${ids.length}`).toEqual([]);

        const parents = new Set(listed.map(({parent}) => parent)),
              pages   = listed.filter(({id, parent}) => parents.has(id) || !ids.includes(parent)).map(({id}) => id),
              visited = new Set(pages),
              failed  = [];

        // A class is a link on the page of its parent. Two readers share those pages, more of them slow each other down on
        // a hosted runner. An animated header and inherited members would more than double the time
        await Promise.all(Array.from({length: 2}, async () => {
            const page      = await browser.newPage({reducedMotion: 'reduce'}),
                  article   = page.locator('.docs-shell .reference-content'),
                  // The running example of a class can have a heading too, below the one of the page
                  heading   = article.locator('h1').first(),
                  documents = [],
                  firstHit  = page.locator('.docs-shell .result-link').first();

            page.on('request', request => request.isNavigationRequest() && documents.push(new URL(request.url()).pathname));

            await page.goto('/docs?inherited=0');

            while (pages.length) {
                const id = pages.shift();

                await expect(heading).toHaveText('Neo.mjs API Reference');
                await page.locator('.docs-shell input.reference-search').fill(id);
                // The class can also be a later hit of the search before, whose row opens something else a moment later
                await expect(firstHit).toHaveAttribute('href', '/docs/' + id);
                await firstHit.click();
                await expect(heading).toHaveText(id);

                const {failure, names} = await article.evaluate(walkSubclasses, id).catch(error => {
                    throw new Error(`${documents.at(-1)} left the Portal: ${error.message}`)
                });

                names.forEach(name => visited.add(name));

                if (failure) {
                    failed.push(failure);
                    break
                }

                await page.goBack()
            }

            expect(documents).toEqual(['/docs']);
            await page.close()
        }));

        expect(failed, `of ${ids.length} classes`).toEqual([]);
        expect([...visited].sort()).toEqual(ids.toSorted())
    });
});
