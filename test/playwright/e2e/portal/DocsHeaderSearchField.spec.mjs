import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

/**
 * @summary How far the navigation search input reaches past the padding box of its `.neo-input-wrapper`, which
 * clips with `overflow: hidden`. Positive values are clipped pixels.
 * @param {Object} page
 * @returns {Promise<Object>} `{bottom, top}` overflow in px, plus the wrapper and input heights
 */
const measureSearchField = page => page.locator('.neo-docs-header-container .neo-searchfield').evaluate(field => {
    const wrapper     = field.querySelector('.neo-input-wrapper'),
          input       = field.querySelector('.neo-textfield-input'),
          style       = getComputedStyle(wrapper),
          wrapperRect = wrapper.getBoundingClientRect(),
          inputRect   = input.getBoundingClientRect();

    return {
        bottom       : inputRect.bottom - (wrapperRect.bottom - parseFloat(style.borderBottomWidth)),
        inputHeight  : inputRect.height,
        top          : (wrapperRect.top + parseFloat(style.borderTopWidth)) - inputRect.top,
        wrapperHeight: wrapperRect.height
    }
});

/**
 * The Docs header's navigation `SearchField` keeps its full themed height. Its `.neo-textfield` host has a fixed
 * border-box height, so spacing on the host itself (padding) would squeeze `.neo-input-wrapper` to its `min-height`
 * and the wrapper's `overflow: hidden` would clip the input. The Portal shows the same header at `#/docs`.
 */
test.describe('Docs header navigation search field', () => {
    test.beforeAll(ensureDocsOutput);

    for (const url of ['/docs/index.html#/viewClass/Neo.button.Base', '/apps/portal/index.html#/docs']) {
        test(`the input is not clipped by its wrapper on ${url}`, async ({page}) => {
            await page.setViewportSize({width: 1440, height: 900});
            await page.goto(url);

            const header = page.locator('.neo-docs-header-container'),
                  input  = header.locator('input[placeholder="Filter Navigation"]');

            await expect(input).toBeVisible();

            const {bottom, inputHeight, top, wrapperHeight} = await measureSearchField(page);

            expect(bottom, `input bottom overflows the wrapper by ${bottom}px`).toBeLessThanOrEqual(0);
            expect(top,    `input top overflows the wrapper by ${top}px`).toBeLessThanOrEqual(0);

            // The field keeps its themed size: the input fills the wrapper inside its 1px borders.
            expect(wrapperHeight - inputHeight, 'the wrapper is only its borders taller than the input').toBe(2);

            // The field stays vertically centred in the header, as it was before.
            const [fieldBox, headerBox] = await Promise.all([
                header.locator('.neo-searchfield .neo-input-wrapper').boundingBox(),
                header.boundingBox()
            ]);

            expect(
                Math.abs((fieldBox.y + fieldBox.height / 2) - (headerBox.y + headerBox.height / 2)),
                'the field is centred in the header'
            ).toBeLessThanOrEqual(0.5);
        });
    }
});
