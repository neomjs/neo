import {readdirSync, readFileSync} from 'node:fs';
import {ensureDocsOutput}          from '../../util/docsOutput.mjs';
import {expect, test}              from '../../fixtures.mjs';

const HOSTS  = {docs: '/docs/index.html#/reference/', portal: '/docs/'},
      report = (...args) => console.log('WALK ' + args.map(arg => typeof arg === 'string' ? arg : JSON.stringify(arg)).join(' | '));

/**
 * @returns {Object[]} The classes with an example, as the pages read them
 */
function getClasses() {
    const folder = 'docs/output/classes/';

    return readdirSync(folder).filter(file => file.endsWith('.json'))
        .map(file => JSON.parse(readFileSync(folder + file)))
        .filter(({examples}) => examples?.length)
        .map(({examples: [{needs, of, path}], id}) => ({id, needs, of, path}))
        .sort((a, b) => a.id < b.id ? -1 : 1)
}

for (const [host, root] of Object.entries(HOSTS)) {
    for (const size of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
        test(`${host} ${size.width}: every class page with an example`, async ({page}) => {
            test.setTimeout(25 * 60 * 1000);
            ensureDocsOutput();

            const classes = getClasses(),
                  errors  = [],
                  sums    = {live: 0, link: 0, broken: 0},
                  open    = id => page.evaluate(([host, id]) => host === 'docs'
                      ? location.hash = '#/reference/' + id
                      : Neo.main.DomEvents.setRoute('/docs/' + id), [host, id]),
                  take    = () => errors.splice(0).map(text => text.slice(0, 160));

            page.on('pageerror', error => errors.push('page: ' + error.message));
            page.on('console', message => message.type() === 'error' && errors.push('console: ' + message.text()));
            await page.setViewportSize(size);
            await page.goto(root + 'Neo.core.Base');
            await expect(page.locator('.class-intro h1').getByText('Neo.core.Base', {exact: true})).toBeVisible();
            await page.waitForTimeout(1500);
            report('start', host, String(size.width), {classes: classes.length, errors: take()});

            for (const {id, of} of classes) {
                await open(id);

                let state = 'live';

                try {
                    await expect(page.locator('.class-intro h1').getByText(id, {exact: true})).toBeVisible({timeout: 8000});
                    await page.waitForFunction(() => {
                        const stage = document.querySelector('.reference-content .class-stage');

                        return stage
                            ? stage.querySelector('.docs-example-stage > *')
                            : document.querySelector('.reference-content .class-examples')
                    }, null, {timeout: 8000})
                } catch (error) {
                    state = 'broken: ' + error.message.split('\n')[0].slice(0, 90)
                }

                await page.waitForTimeout(450);

                const facts = await page.evaluate(() => {
                    const article = document.querySelector('.reference-content'),
                          stage   = article.querySelector('.class-stage'),
                          body    = stage?.querySelector('.docs-example-stage'),
                          rect    = node => {
                              if (!node) return null;
                              const {height, width, x, y} = node.getBoundingClientRect();
                              return [x, y, width, height].map(Math.round)
                          },
                          leaves  = body ? [...body.querySelectorAll('*')].filter(node => !node.children.length) : [],
                          painted = leaves.filter(node => {
                              const {height, width} = node.getBoundingClientRect();
                              return height > 1 && width > 1
                          }),
                          floating = [...document.querySelectorAll('.neo-dialog, .neo-picker-container, .neo-menu-list, .neo-tooltip')]
                              .filter(node => !article.contains(node) && node.getBoundingClientRect().width > 0);

                    return {
                        stage   : rect(stage),
                        body    : rect(body),
                        inner   : rect(body?.firstElementChild?.firstElementChild ?? body?.firstElementChild),
                        painted : painted.length,
                        cut     : body ? Math.max(0, body.scrollWidth - body.clientWidth) + '/' + Math.max(0, body.scrollHeight - body.clientHeight) : '',
                        row     : rect(article.querySelector('.member-card'))?.[1],
                        control : rect(article.querySelector('.member-card-control'))?.[1],
                        fields  : article.querySelectorAll('.member-card-control > *').length,
                        overflow: article.scrollWidth - article.clientWidth,
                        scroll  : article.scrollTop,
                        floating: floating.map(node => node.className.split(' ').slice(0, 3).join('.')),
                        focus   : document.activeElement?.tagName + '.' + (document.activeElement?.className || '').split(' ')[0],
                        inStage : !!stage?.contains(document.activeElement),
                        url     : decodeURIComponent(location.href.split('/').slice(3).join('/'))
                    }
                });

                if (state === 'live' && !facts.stage) state = 'link';

                sums[state] === undefined ? sums.broken++ : sums[state]++;
                report('page', host, String(size.width), id, state, of || '-', facts, take())
            }

            report('sums', host, String(size.width), sums);

            // A visitor who leaves before the component stands there
            for (const {id} of classes) {
                await open(id);
                await page.waitForTimeout(40)
            }

            await open('Neo.core.Base');
            await expect(page.locator('.class-intro h1').getByText('Neo.core.Base', {exact: true})).toBeVisible();
            await page.waitForTimeout(3000);
            report('hurry', host, String(size.width), {
                stage : await page.locator('.class-stage, .docs-example-stage').count(),
                left  : await page.evaluate(() => [...document.body.children].map(node => node.tagName + '.' + node.className).slice(0, 12)),
                errors: take()
            })
        })
    }
}
