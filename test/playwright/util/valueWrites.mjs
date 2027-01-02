/**
 * @summary Collects every programmatic write into the page's inputs or text areas. Typing isn't one.
 *
 * A render that writes a value back while somebody types is harmless only as long as it's faster than the next key.
 * So a spec asserts the writes, and not just the text which survived them on a fast machine.
 * @param {import('@playwright/test').Page} page
 * @param {String}                          [tag='textarea'] The element to watch, `input` or `textarea`
 * @returns {Promise<Function>} Resolves to a function which reads the values written so far
 */
export async function recordValueWrites(page, tag='textarea') {
    await page.evaluate(tag => {
        const prototype  = Object.getPrototypeOf(document.createElement(tag)),
              descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');

        window.__valueWrites = [];

        Object.defineProperty(prototype, 'value', {
            ...descriptor,
            set(value) {
                window.__valueWrites.push(value);
                descriptor.set.call(this, value)
            }
        })
    }, tag);

    return () => page.evaluate(() => window.__valueWrites)
}
