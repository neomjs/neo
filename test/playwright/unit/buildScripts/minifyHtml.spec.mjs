import {test, expect} from '@playwright/test';

/**
 * The property under test is that minification removes formatting without rewriting authored text.
 *
 * `html-minifier-terser` already collapses markup whitespace and minifies CSS and JS. The defect this
 * file pins was two document-wide replaces after minification that deleted a space after every colon
 * and every comma, so `Plan: Free, paid` became `Plan:Free,paid` in visible text, in a description
 * attribute, inside a JavaScript string and inside the Portal's structured data.
 *
 * Every assertion reads the value itself rather than the surrounding markup, so quoting and
 * indentation changes in the minifier's output cannot make an arm pass or fail by accident.
 *
 * @see https://github.com/neomjs/neo/issues/24104
 */
test.describe('minifyHtml — authored punctuation survives minification', () => {
    let minifyHtml;

    test.beforeAll(async () => {
        ({minifyHtml} = await import('../../../../buildScripts/util/minifyHtml.mjs'));
    });

    test('visible text keeps the space after a colon and a comma', async () => {
        const html = await minifyHtml('<p>Plan: Free, paid</p>');

        expect(html).toBe('<p>Plan: Free, paid</p>')
    });

    test('a description attribute keeps its spaces', async () => {
        const html = await minifyHtml('<meta name="description" content="Plan: Free, paid">');

        expect(html).toContain('content="Plan: Free, paid"')
    });

    test('a quoted JavaScript string keeps its spaces', async () => {
        const
            html   = await minifyHtml('<script>const label = "Plan: Free, paid";</script>'),
            source = /<script>([\s\S]*?)<\/script>/i.exec(html)?.[1] ?? '';

        expect(source, 'the script body is findable — otherwise this arm is void').not.toBe('');
        expect(source).toContain('Plan: Free, paid')
    });

    test('a parsed JSON-LD value keeps its spaces', async () => {
        const
            html    = await minifyHtml('<script type="application/ld+json">{"description":"Plan: Free, paid"}</script>'),
            payload = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i.exec(html)?.[1] ?? '';

        expect(payload, 'the structured data is findable — otherwise this arm is void').not.toBe('');
        expect(JSON.parse(payload).description).toBe('Plan: Free, paid')
    });

    test('comments are still removed and the markup is still collapsed', async () => {
        const html = await minifyHtml('<div>\n  <!-- drop me -->\n  <p>hi</p>\n</div>');

        expect(html).not.toContain('drop me');
        expect(html).toBe('<div><p>hi</p></div>')
    });

    test('the relative node_modules path adjustment still applies', async () => {
        const html = await minifyHtml('<script src="node_modules/neo/dist/x.js"></script>');

        expect(html).toContain('../../node_modules/neo/dist/x.js')
    })
});
