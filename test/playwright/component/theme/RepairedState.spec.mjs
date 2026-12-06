import {expect, test} from '@playwright/test';
import fs             from 'node:fs';

const APP      = '/examples/theme/kitchenSink/index.html',
      MAP      = JSON.parse(fs.readFileSync(new URL('../../../../resources/theme-map.json', import.meta.url), 'utf8')),
      THEMES   = Object.keys(MAP.themes).sort(),
      ANCESTOR = 'rgb(1, 2, 3)',
      // The themes that give the repaired role a look of their own; every other theme leaves a repair unmarked
      MARKED   = /^neo-theme-(?:grace|vega)-/;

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
 * and once marked `neo-repaired`. A state's signature is every paint path of an edge in the field's subtree: the
 * four border colours, the outline colour, the border image and the `::after` sweep.
 * @param {import('@playwright/test').Page} page
 * @param {String|null} [ancestorBorder] a rest border each kitchen-sink card sets on itself, as an app would
 * @returns {Promise<Object[]>} one entry per field: `{id, bordered, ownState, plain: {rest, hovered, focus}, repaired: {...}}`
 */
async function readFields(page, ancestorBorder = null) {
    return page.evaluate(ancestor => {
        const states    = {rest: [], hovered: ['neo-hovered'], focus: ['neo-focus']},
              toggled   = ['neo-focus', 'neo-hovered', 'neo-repaired'],
              signature = field => [field, ...field.querySelectorAll('*')].map(node => {
                  const style = getComputedStyle(node);

                  return [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor,
                      style.outlineColor, style.borderImageSource, getComputedStyle(node, '::after').backgroundImage].join(' ')
              }).join(';'),
              read      = (field, extra) => Object.fromEntries(Object.entries(states).map(([state, cls]) => {
                  field.classList.remove(...toggled);
                  field.classList.add(...cls, ...extra);

                  return [state, signature(field)]
              }));

        document.querySelectorAll('.neo-kitchen-sink-card').forEach(card => {
            ancestor ? card.style.setProperty('--neo-textfield-border-color', ancestor) : card.style.removeProperty('--neo-textfield-border-color')
        });

        return [...document.querySelectorAll('.neo-kitchen-sink .neo-textfield')].map(field => {
            const before = toggled.filter(cls => field.classList.contains(cls)),
                  entry  = {
                      bordered: Boolean(field.querySelector(':scope > .neo-input-wrapper')),
                      id      : field.id,
                      ownState: ['neo-disabled', 'neo-invalid', 'neo-readonly'].some(cls => field.classList.contains(cls)),
                      plain   : read(field, []),
                      repaired: read(field, ['neo-repaired'])
                  };

            field.classList.remove(...toggled);
            before.length && field.classList.add(...before);

            return entry
        })
    }, ancestorBorder)
}

test.describe('The repaired state of a text field', () => {
    test.beforeEach(async ({page}) => {
        await page.goto(`${APP}?theme=${THEMES[0]}`);
        await expect(page.locator('.neo-kitchen-sink .neo-kitchen-sink-card')).toHaveCount(48);
        await page.addStyleTag({content: '*, *::before, *::after {animation: none !important; transition: none !important}'})
    });

    test('paints nothing in a theme without a repaired look: a repaired field at rest, hovered and focused looks like one that never broke', async ({page}) => {
        test.setTimeout(180_000);

        for (const theme of THEMES.filter(theme => !MARKED.test(theme))) {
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

    test('in a theme without a repaired look, a rest border an app sets on an ancestor survives a repair', async ({page}) => {
        test.setTimeout(180_000);

        for (const theme of THEMES.filter(theme => !MARKED.test(theme))) {
            await switchTheme(page, theme);

            const fields = await readFields(page, ANCESTOR);

            expect(fields.some(field => field.plain.rest.includes(ANCESTOR)), `${theme}: the ancestor's border reaches a field`).toBe(true);

            for (const field of fields) {
                expect(field.repaired, `${theme} ${field.id}`).toEqual(field.plain)
            }
        }
    });

    test('a theme with a repaired look marks only the rest edge of a repaired field: hover and focus paint as before, in both schemes', async ({page}) => {
        for (const theme of THEMES.filter(theme => MARKED.test(theme))) {
            await switchTheme(page, theme);

            for (const ancestor of [null, ANCESTOR]) {
                const fields = (await readFields(page, ancestor)).filter(field => field.bordered && !field.ownState);

                expect(fields.length, `${theme}: the kitchen sink renders editable bordered text fields`).toBeGreaterThan(0);

                for (const field of fields) {
                    const label = `${theme} ${field.id}${ancestor ? ' below an ancestor border' : ''}`;

                    expect(field.repaired.rest, label).not.toBe(field.plain.rest);
                    expect(field.repaired.hovered, label).toBe(field.plain.hovered);
                    expect(field.repaired.focus, label).toBe(field.plain.focus)
                }
            }
        }
    });
});
