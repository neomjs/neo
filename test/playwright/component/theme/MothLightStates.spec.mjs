import {test, expect}  from '@playwright/test';
import fs              from 'node:fs';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';

const
    __dirname = path.dirname(fileURLToPath(import.meta.url)),
    distCss   = path.resolve(__dirname, '../../../../dist/development/css'),
    // A sheet a theme does not ship declares nothing; a mark that needed it then fails its own assertion.
    readBuilt = rel => {
        const file = path.join(distCss, rel);
        return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
    },
    SCHEMES   = ['light', 'dark'],
    SHEETS    = [
        'src/Global.css',
        'theme-base/Global.css',
        'theme-grace/Global.css',
        'src/button/Base.css',
        'theme-base/button/Base.css',
        'src/form/field/Text.css',
        'theme-base/form/field/Text.css',
        'theme-grace/form/field/Text.css',
        'src/grid/View.css',
        'src/grid/Body.css',
        'theme-base/grid/Body.css',
        'theme-grace/grid/Body.css',
        'src/list/Base.css',
        'theme-base/list/Base.css',
        'src/tree/List.css',
        'theme-base/tree/List.css',
        'theme-grace/tree/List.css'
    ],
    MARKUP    = `
        <div class="neo-textfield neo-focus" id="focused"><input class="neo-textfield-input" value="S-27"></div>
        <div class="neo-textfield neo-invalid" id="invalid"><input class="neo-textfield-input" value="S-2"></div>
        <div class="neo-textfield neo-invalid neo-focus" id="invalid-focused"><input class="neo-textfield-input" value="S-2"></div>
        <div class="neo-grid-view" id="view" tabindex="0">
            <div class="neo-grid-body">
                <div class="neo-grid-row neo-selected">
                    <div class="neo-grid-cell neo-selected" aria-selected="true" id="cell">70</div>
                </div>
            </div>
        </div>
        <input id="outside">
        <div class="neo-tree-list">
            <ul class="neo-list-container neo-list">
                <li class="neo-list-item" aria-selected="true" id="selected"><span class="neo-list-item-content">Panel F</span></li>
                <li class="neo-list-item" id="unselected"><span class="neo-list-item-content">Panel G</span></li>
            </ul>
        </div>
        <div id="plate" style="background-color: var(--neo-color-background-surface-raised); padding: 8px">
            <button class="neo-button neo-button-primary neo-disabled" disabled id="log"><span class="neo-button-text">Log the repair</span></button>
        </div>
        <div id="probe-selected" style="background-color: var(--neo-color-background-selected)"></div>
        <div id="probe-disabled" style="background-color: var(--neo-color-background-disabled)"></div>`;

/**
 * @summary Loads the built sheets the four marks read, in cascade order, into a page whose body carries one scheme
 * of theme Grace.
 * @param {import('@playwright/test').Page} page
 * @param {String} scheme `light` or `dark`
 * @returns {Promise<void>}
 */
async function mount(page, scheme) {
    const styles = SHEETS.map(sheet => `<style>${readBuilt(sheet)}</style>`).join('\n');

    await page.setContent(`<!doctype html><html><head>${styles}</head><body class="neo-theme-grace-${scheme}">${MARKUP}</body></html>`)
}

/**
 * @summary Reads the resolved paint of every mark: layer count and geometry of the background layers, the tree
 * items' leading edge, and the grayscale contrast of the bar and the disabled fill. Colours pass through a canvas, so
 * an OKLCH value compares as the sRGB a grayscale capture keeps.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
function readMarks(page) {
    return page.evaluate(() => {
        const
            ctx   = document.createElement('canvas').getContext('2d', {willReadFrequently: true}),
            style = id => getComputedStyle(document.getElementById(id)),
            rgba  = color => {
                ctx.clearRect(0, 0, 1, 1);
                ctx.fillStyle = color;
                ctx.fillRect(0, 0, 1, 1);
                const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
                return {r, g, b, a: a / 255}
            },
            channel   = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
            luminance = ({r, g, b}) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b),
            contrast  = (a, b) => {
                const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
                return (hi + 0.05) / (lo + 0.05)
            },
            layers    = cs => ({
                count   : (cs.backgroundImage.match(/linear-gradient\(/g) || []).length,
                geometry: `${cs.backgroundSize} | ${cs.backgroundPosition}`
            }),
            edge      = id => {
                const cs = style(id);
                return {
                    background : cs.backgroundColor,
                    barAlpha   : rgba(cs.borderInlineStartColor).a,
                    barContrast: contrast(rgba(cs.borderInlineStartColor), rgba(cs.backgroundColor)),
                    barWidth   : cs.borderInlineStartWidth
                }
            },
            log       = style('log'),
            logFill   = rgba(log.backgroundColor),
            plateFill = rgba(style('plate').backgroundColor),
            opacity   = Number(log.opacity),
            // The fill a viewer sees: the button's colour at its opacity over the plate.
            seen      = ['r', 'g', 'b'].reduce((out, k) => ({...out, [k]: opacity * logFill[k] + (1 - opacity) * plateFill[k]}), {});

        return {
            colorScheme  : getComputedStyle(document.body).colorScheme,
            focused      : layers(getComputedStyle(document.querySelector('#focused > .neo-textfield-input'))),
            invalid      : layers(getComputedStyle(document.querySelector('#invalid > .neo-textfield-input'))),
            invalidFocus : layers(getComputedStyle(document.querySelector('#invalid-focused > .neo-textfield-input'))),
            cell         : layers(style('cell')),
            selected     : edge('selected'),
            unselected   : edge('unselected'),
            probeSelected: style('probe-selected').backgroundColor,
            probeDisabled: style('probe-disabled').backgroundColor,
            log          : {background: log.backgroundColor, plateContrast: contrast(seen, plateFill)}
        }
    })
}

for (const scheme of SCHEMES) {
    test.describe(`Moth Light ${scheme}: the state marks stay distinct in grayscale (#23420)`, () => {
        test('an invalid field differs from a focused one in shape, and claims the focus only while it holds it', async ({page}) => {
            await mount(page, scheme);
            const marks = await readMarks(page);

            expect(marks.colorScheme).toBe(scheme);
            // The catch: four brackets of two arms each, so the sheets reached the field.
            expect(marks.focused.count).toBe(8);
            // Focus and danger share a lightness grade, so only the layers' shape survives a grayscale capture. At
            // rest an invalid field keeps its floor and the lower brackets' uprights, never the corners focus wears.
            expect(marks.invalid.count).toBe(3);
            expect(marks.invalid.geometry).not.toBe(marks.focused.geometry);
            // Holding the focus, it closes its upper brackets too, and its floor still tells it from a valid one.
            expect(marks.invalidFocus.count).toBe(7);
            expect(marks.invalidFocus.geometry).not.toBe(marks.focused.geometry)
        });

        test('a grid without focus keeps its selected cell found but drops the catch', async ({page}) => {
            await mount(page, scheme);

            await page.focus('#view');
            const focused = (await readMarks(page)).cell;

            await page.focus('#outside');
            const blurred = (await readMarks(page)).cell;

            // Eight bracket arms and the clear while the grid holds focus.
            expect(focused.count).toBe(9);
            // Only the clear once focus is elsewhere: the cell is still found, and it no longer reads as focus.
            expect(blurred.count).toBe(1);
            expect(blurred.geometry).not.toBe(focused.geometry)
        });

        test('a selected tree item carries the breakpoint bar, and selecting moves no text', async ({page}) => {
            await mount(page, scheme);
            const {probeSelected, selected, unselected} = await readMarks(page);

            // The list's selected tint reached the item, so the selectors matched.
            expect(selected.background).toBe(probeSelected);
            expect(selected.barWidth).toBe('4px');
            // 3:1 against the item's own tint, the floor for a non-text mark.
            expect(selected.barContrast).toBeGreaterThanOrEqual(3);
            // Every item reserves the edge, transparent, so a selection shifts nothing.
            expect(unselected.barWidth).toBe(selected.barWidth);
            expect(unselected.barAlpha).toBe(0)
        });

        test('a disabled primary button keeps its shape on a raised plate', async ({page}) => {
            await mount(page, scheme);
            const {log, probeDisabled} = await readMarks(page);

            // The disabled role reached the button.
            expect(log.background).toBe(probeDisabled);
            // At least the step a disabled control takes off the plate by day (1.45:1).
            expect(log.plateContrast).toBeGreaterThanOrEqual(1.4)
        })
    })
}
