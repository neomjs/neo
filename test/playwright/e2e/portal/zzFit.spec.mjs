import {readdirSync, readFileSync} from 'node:fs';
import {ensureDocsOutput}          from '../../util/docsOutput.mjs';
import {expect, test}              from '../../fixtures.mjs';

/*
 * For the component of each workbench on a class page: does it lose content when it gets at most the height of the
 * stage, or does it scroll inside itself? Prints both states, at the planned heights of the stage.
 */
const report = (...args) => console.log('WALK ' + args.map(arg => typeof arg === 'string' ? arg : JSON.stringify(arg)).join(' | '));

function getClasses() {
    const folder = 'docs/output/classes/',
          seen   = new Set();

    return readdirSync(folder).filter(file => file.endsWith('.json'))
        .map(file => JSON.parse(readFileSync(folder + file)))
        .filter(({examples}) => examples?.length)
        .map(({examples: [{path}], id}) => ({id, path}))
        .sort((a, b) => a.id < b.id ? -1 : 1)
        .filter(({path}) => !seen.has(path) && seen.add(path))
}

for (const [size, stage] of [[{width: 1440, height: 900}, 340], [{width: 390, height: 844}, 176]]) {
    test(`fit at ${size.width}`, async ({page}) => {
        test.setTimeout(12 * 60 * 1000);
        ensureDocsOutput();

        await page.setViewportSize(size);
        await page.goto('/docs-preview/Neo.core.Base');
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.core.Base');
        await page.addStyleTag({content: `.docs-class .stage-body {height: ${stage}px !important}`});

        for (const {id, path} of getClasses()) {
            await page.evaluate(id => Neo.main.DomEvents.setRoute('/docs-preview/' + id), id);

            try {
                await expect(page.locator('.reference-content h1')).toHaveText(id, {timeout: 8000});
                await page.waitForFunction(() => {
                    const stage = document.querySelector('.reference-content .class-stage');

                    return stage
                        ? stage.querySelector('.docs-example-stage > *')
                        : document.querySelector('.reference-content .class-examples')
                }, null, {timeout: 8000})
            } catch {
                report('fit', String(size.width), id, 'broken');
                continue
            }

            await page.waitForTimeout(500);

            const facts = await page.evaluate(async () => {
                const scroller = document.querySelector('.docs-example-stage .neo-example-container');

                if (!scroller) return null;

                const nap     = ms => new Promise(resolve => setTimeout(resolve, ms)),
                      name    = node => [...node.classList].slice(0, 2).join('.') || node.tagName,
                      measure = () => {
                          const hidden = [], inner = [];

                          scroller.querySelectorAll('*').forEach(node => {
                              const {overflowY} = getComputedStyle(node),
                                    more        = node.scrollHeight - node.clientHeight;

                              if (more > 2 && node.clientHeight) {
                                  ['hidden', 'clip'].includes(overflowY) && hidden.push([name(node), more]);
                                  ['auto', 'scroll'].includes(overflowY) && inner.push([name(node), more])
                              }
                          });

                          return {
                              heights: [...scroller.children].map(node => Math.round(node.getBoundingClientRect().height)),
                              stage  : scroller.scrollHeight - scroller.clientHeight,
                              side   : scroller.scrollWidth - scroller.clientWidth,
                              hidden : hidden.slice(0, 4),
                              inner  : inner.slice(0, 3)
                          }
                      },
                      kids    = [...scroller.children],
                      free    = measure();

                kids.forEach(node => node.style.maxHeight = '100%');
                await nap(250);

                const fit = measure();

                return {
                    names  : kids.map(name),
                    room   : scroller.clientHeight - parseFloat(getComputedStyle(scroller).paddingTop) * 2,
                    compact: scroller.parentNode.classList.contains('neo-stage-compact'),
                    free,
                    fit
                }
            });

            facts && report('fit', String(size.width), id, path.replace(/^examples\/|\/index\.html$/g, ''), facts)
        }
    })
}
