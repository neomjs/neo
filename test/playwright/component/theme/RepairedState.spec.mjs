import {expect, test} from '@playwright/test';
import fs             from 'node:fs';

const APP    = '/examples/theme/kitchenSink/index.html',
      MAP    = JSON.parse(fs.readFileSync(new URL('../../../../resources/theme-map.json', import.meta.url), 'utf8')),
      THEMES = Object.keys(MAP.themes).sort(),
      VEGA   = /^neo-theme-vega-/;

/**
 * @summary Sets the viewport's theme inside the App worker, the one write the theme switcher makes.
 * @param {import('@playwright/test').Page} page
 * @param {String} theme
 */
async function switchTheme(page, theme) {
    const worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs')),
          view   = page.locator('.neo-kitchen-sink'),
          id     = await view.getAttribute('id');

    await worker.evaluate(([viewportId, value]) => {Neo.getComponent(viewportId).theme = value}, [id, theme]);
    await expect(view).toHaveClass(new RegExp(`\\b${theme}\\b`))
}

/**
 * @summary Reads every text field in the kitchen sink in three states, at rest, hovered and focused, once as it is
 * and once marked `neo-repaired`, as computed border and outline colours of the field's whole subtree.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object[]>} one entry per field: `{id, plain: {rest, hovered, focus}, repaired: {...}}`
 */
async function readFields(page) {
    return page.evaluate(() => {
        const states    = {rest: [], hovered: ['neo-hovered'], focus: ['neo-focus']},
              toggled   = ['neo-focus', 'neo-hovered', 'neo-repaired'],
              signature = field => [field, ...field.querySelectorAll('*')].map(node => {
                  const style = getComputedStyle(node);

                  return [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor,
                      style.outlineColor].join(' ')
              }).join(';'),
              read      = (field, extra) => Object.fromEntries(Object.entries(states).map(([state, cls]) => {
                  field.classList.remove(...toggled);
                  field.classList.add(...cls, ...extra);

                  return [state, signature(field)]
              }));

        return [...document.querySelectorAll('.neo-kitchen-sink .neo-textfield')].map(field => {
            const before = toggled.filter(cls => field.classList.contains(cls)),
                  entry  = {
                      bordered: Boolean(field.querySelector(':scope > .neo-input-wrapper')),
                      id      : field.id,
                      ownState: field.classList.contains('neo-disabled') || field.classList.contains('neo-readonly'),
                      plain   : read(field, []),
                      repaired: read(field, ['neo-repaired'])
                  };

            field.classList.remove(...toggled);
            before.length && field.classList.add(...before);

            return entry
        })
    })
}

test.describe('The repaired state of a text field', () => {
    test.beforeEach(async ({page}) => {
        await page.goto(`${APP}?theme=${THEMES[0]}`);
        await expect(page.locator('.neo-kitchen-sink .neo-kitchen-sink-card')).toHaveCount(23);
        await page.addStyleTag({content: '*, *::before, *::after {animation: none !important; transition: none !important}'})
    });

    test('paints nothing outside theme Vega: a repaired field at rest, hovered and focused looks like one that never broke', async ({page}) => {
        test.setTimeout(120_000);

        for (const theme of THEMES.filter(theme => !VEGA.test(theme))) {
            await switchTheme(page, theme);

            const
                fields = await readFields(page),
                role   = await page.locator('.neo-kitchen-sink').evaluate(view => getComputedStyle(view).getPropertyValue('--neo-color-border-repaired').trim());

            expect(role, `${theme}: the repaired border role resolves`).not.toBe('');

            expect(fields.length, `${theme}: the kitchen sink renders text fields`).toBeGreaterThan(0);

            for (const field of fields) {
                expect(field.repaired, `${theme} ${field.id}`).toEqual(field.plain)
            }
        }
    });

    test('theme Vega marks the rest border of a repaired field, in both schemes', async ({page}) => {
        for (const theme of THEMES.filter(theme => VEGA.test(theme))) {
            await switchTheme(page, theme);

            const fields = (await readFields(page)).filter(field => field.bordered && !field.ownState);

            expect(fields.length, `${theme}: the kitchen sink renders editable bordered text fields`).toBeGreaterThan(0);

            for (const field of fields) {
                expect(field.repaired.rest, `${theme} ${field.id}`).not.toBe(field.plain.rest)
            }
        }
    });
});
