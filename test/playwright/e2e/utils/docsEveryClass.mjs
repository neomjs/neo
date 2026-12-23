import {expect} from '../../fixtures.mjs';

/**
 * @module e2e/utils/docsEveryClass
 * @summary The catalog reader and the two-reader walk shared by the split Docs class-catalog specs
 * (`DocsEveryClass`, `DocsEveryClassBack`), so their halves stay one walk with the same rules.
 */

/**
 * @summary Clicks every subclass which the page of a class links, and goes back to its row each time, up to the first
 * failure. Runs inside the page, where a click takes a fraction of one by mouse.
 * @param {HTMLElement} article The open page, which is also what scrolls.
 * @param {String} id The class it shows.
 * @returns {Promise<{failure: String|undefined, names: String[]}>}
 */
export async function walkSubclasses(article, id) {
    const links    = () => [...article.querySelectorAll('.subclass-list a')],
          linkOf   = name => links().find(link => link.textContent === name),
          // A frozen frame must not wedge the walk: the dam wakes the wait within 100ms, so the 5s ceiling
          // stays the loop's own clock even while a stalled page stops reporting frames
          paint    = () => new Promise(resolve => Promise.race([requestAnimationFrame(resolve), setTimeout(resolve, 100)])),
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
 * @summary Reads the Portal's class catalog: every listed class, the pages whose links name the rest, and the
 * children the catalog gives each page.
 * @param {Object} request Playwright's API request context, sharing the Portal's origin.
 * @returns {Promise<{children: Object<String, String[]>, ids: String[], pages: String[]}>}
 */
export async function loadCatalog(request) {
    const {classes} = await (await request.get('/docs/output/index.json')).json(),
          listed    = classes.filter(({isEngineSource, root}) => root === 'src' || !isEngineSource),
          ids       = listed.map(({id}) => id),
          parents   = new Set(listed.map(({parent}) => parent)),
          pages     = listed.filter(({id, parent}) => parents.has(id) || !ids.includes(parent)).map(({id}) => id),
          children  = {};

    for (const entry of listed) {
        (children[entry.parent] ??= []).push(entry.id)
    }

    return {children, ids, pages}
}

/**
 * @summary The classes a set of pages must reach: the pages themselves and the subclass links the catalog gives them.
 * The reader renders a page's subclass list from the same catalog the index serves, so a walk of these pages sees
 * exactly this set — the split's per-half restatement of the whole-catalog coverage the single walk asserted.
 * @param {String[]} pages
 * @param {Object<String, String[]>} children
 * @returns {Set<String>}
 */
export function catalogCover(pages, children) {
    const cover = new Set(pages);

    for (const page of pages) {
        for (const id of children[page] ?? []) cover.add(id)
    }

    return cover
}

/**
 * @summary Walks the pages it is handed with two concurrent readers, each opening a page through the search, clicking
 * every subclass link it renders, and going back to its row.
 * @param {Object}  options
 * @param {Object}  options.browser Playwright's browser fixture.
 * @param {String[]} options.pages The class pages to walk, consumed in order.
 * @returns {Promise<{failed: String[], visited: Set<String>}>}
 */
export async function walkCatalogPages({browser, pages}) {
    // The readers consume their queue, so the caller's half stays intact for its coverage assertion
    const queue   = [...pages],
          visited = new Set(queue),
          failed  = [];

    // A class is a link on the page of its parent. Two readers share those pages, more of them slow each other down on
    // a hosted runner. An animated header and inherited members would more than double the time
    await Promise.all(Array.from({length: 2}, async () => {
        const page    = await browser.newPage({reducedMotion: 'reduce'}),
              article = page.locator('.docs-shell .reference-content'),
              // The running example of a class can have a heading too, below the one of the page
              heading   = article.locator('h1').first(),
              documents = [],
              firstHit  = page.locator('.docs-shell .result-link').first();

        page.on('request', request => request.isNavigationRequest() && documents.push(new URL(request.url()).pathname));

        await page.goto('/docs?inherited=0');

        while (queue.length) {
            const id = queue.shift();

            await expect(heading).toHaveText('Neo.mjs API Reference');
            await page.getByRole('combobox', {name: 'Search API'}).fill(id);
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

    return {failed, visited}
}
