import {test, expect}  from '@playwright/test';
import fs              from 'node:fs';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';

const
    __dirname = path.dirname(fileURLToPath(import.meta.url)),
    distCss   = path.resolve(__dirname, '../../../../dist/development/css'),
    readBuilt = rel => fs.readFileSync(path.join(distCss, rel), 'utf8'),
    SHEETS    = [
        'src/Global.css',
        'theme-base/Global.css',
        'theme-euclid/Global.css',
        'theme-sophie/Global.css',
        'theme-neo/Global.css',
        'theme-base/apps/portal/Viewport.css',
        'theme-neo/apps/portal/Viewport.css',
        'theme-base/apps/portal/home/FooterContainer.css',
        'theme-euclid/apps/portal/home/FooterContainer.css',
        'theme-sophie/apps/portal/home/FooterContainer.css',
        'theme-neo/apps/portal/home/FooterContainer.css',
        'src/apps/portal/home/FooterContainer.css'
    ];

/**
 * @summary Markup for one Portal footer instance with an optional extra class on the footer element.
 * @param {String} id
 * @param {String} [extraCls='']
 * @returns {String}
 */
function footerMarkup(id, extraCls='') {
    return `<div id="${id}" class="portal-home-footer-container ${extraCls}">
        <div class="portal-home-footer-section">
            <h3 class="neo-h3">Heading</h3>
        </div>
    </div>`
}

/**
 * @summary Mounts the built Portal footer stylesheets in Chromium and returns the resolved footer fill and heading
 * colour of each named footer plus any baseline probes.
 * @param {import('@playwright/test').Page} page
 * @param {String} bodyHtml
 * @returns {Promise<Object>}
 */
async function mountAndRead(page, bodyHtml) {
    const styles = SHEETS.map(sheet => `<style>${readBuilt(sheet)}</style>`).join('\n');

    await page.setContent(`<!doctype html><html><head>${styles}</head><body>${bodyHtml}</body></html>`);

    return page.evaluate(() => {
        const readFooter = id => {
            const footer  = document.getElementById(id),
                  heading = footer.querySelector('h3.neo-h3');

            return {
                background: getComputedStyle(footer).backgroundColor,
                heading   : getComputedStyle(heading).color
            }
        };

        return Object.fromEntries(
            [...document.querySelectorAll('.portal-home-footer-container')].map(el => [el.id, readFooter(el.id)])
        )
    })
}

test.describe('App theme bindings across role-only scopes and nested themes', () => {
    test('in Euclid Dark, a role-only scope keeps the Portal footer fill and heading colour', async ({page}) => {
        const result = await mountAndRead(page, `
            <div class="neo-theme-euclid-dark">
                ${footerMarkup('plain')}
                <div class="neo-theme-scope">${footerMarkup('wrapped')}</div>
                ${footerMarkup('direct', 'neo-theme-scope')}
                <div id="base-probe" style="background-color: var(--neo-color-background-surface); color: var(--neo-portal-muted-color)"></div>
            </div>
        `);

        const baseProbe = await page.evaluate(() => {
            const style = getComputedStyle(document.getElementById('base-probe'));

            return {background: style.backgroundColor, heading: style.color}
        });

        // Non-vacuity: Euclid Dark overrides both theme-base's footer surface fill and fallback heading ink
        expect(result.plain.background).not.toBe(baseProbe.background);
        expect(result.plain.heading).not.toBe(baseProbe.heading);

        expect(result.wrapped).toEqual(result.plain);
        expect(result.direct).toEqual(result.plain)
    });

    test('a named theme nested inside Euclid Dark starts its own Portal footer fill and heading colour', async ({page}) => {
        const result = await mountAndRead(page, `
            <div class="neo-theme-euclid-dark">
                ${footerMarkup('euclid-outer')}
                <div class="neo-theme-sophie-dark">${footerMarkup('sophie-nested')}</div>
                <div class="neo-theme-neo-dark">${footerMarkup('neo-nested')}</div>
            </div>
            <div class="neo-theme-sophie-dark">${footerMarkup('sophie-standalone')}</div>
            <div class="neo-theme-neo-dark">${footerMarkup('neo-standalone')}</div>
        `);

        // Non-vacuity: both nested themes differ from Euclid Dark on fill and heading ink
        expect(result['sophie-standalone'].background).not.toBe(result['euclid-outer'].background);
        expect(result['sophie-standalone'].heading).not.toBe(result['euclid-outer'].heading);
        expect(result['neo-standalone'].background).not.toBe(result['euclid-outer'].background);
        expect(result['neo-standalone'].heading).not.toBe(result['euclid-outer'].heading);

        expect(result['sophie-nested']).toEqual(result['sophie-standalone']);
        expect(result['neo-nested']).toEqual(result['neo-standalone'])
    })
});
