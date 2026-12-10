import {test, expect} from '@playwright/test';

/**
 * The grid header's label takes the face of its grid. `grid/header/Button.css` lets the label inherit its family
 * from the header button, and that button set none: a `<button>` does not take its face from its parent, so the
 * user agent's control font (Arial on macOS) rendered in every theme. The button's root reads
 * `--neo-grid-header-button-font-family`, which `theme-base` binds to `inherit`. The fixture (`apps/grid-focus`)
 * mounts two grids; the short one's first header is compared with its grid, and a second step sets the hook, so a
 * green here is a green on the variable and not on a face that happened to match.
 */
const FIXTURE = 'test/playwright/component/apps/grid-focus/index.html';

/**
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{button: String, grid: String, label: String}>}
 */
const readFaces = page => page.locator('#grid-focus-short .neo-grid-header-button .neo-button-text').first().evaluate(node => ({
    button: getComputedStyle(node.closest('.neo-grid-header-button')).fontFamily,
    grid  : getComputedStyle(node.closest('.neo-grid-container')).fontFamily,
    label : getComputedStyle(node).fontFamily
}));

test.describe('grid header face', () => {
    test('a header label renders in the face of its grid, and a set face reaches it', async ({page}) => {
        await page.setViewportSize({height: 700, width: 1100});
        await page.goto(FIXTURE);
        await page.waitForSelector('#grid-focus-short .neo-grid-header-button .neo-button-text', {state: 'visible'});

        const faces = await readFaces(page);

        expect(faces.button, 'the header button takes the face of its grid, not the user agent\'s control font').toBe(faces.grid);
        expect(faces.label, 'the label inherits the button\'s face').toBe(faces.grid);

        await page.addStyleTag({content: '#grid-focus-short {--neo-grid-header-button-font-family: monospace}'});

        expect((await readFaces(page)).label, 'the hook is live: a face set on the variable reaches the label').toBe('monospace')
    })
});
