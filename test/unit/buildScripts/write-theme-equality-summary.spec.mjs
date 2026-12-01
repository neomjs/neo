import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {formatThemeEqualitySummary} from '../../../buildScripts/ci/write-theme-equality-summary.mjs';

describe('write-theme-equality-summary', () => {
    const observed = {
        component: 'button',
        theme: 'neo-theme-light',
        scope: 'document',
        state: 'default',
        part: 'root',
        property: 'background-color',
        base: 'rgb(1, 2, 3)',
        head: 'rgb(4, 5, 6)'
    };

    it('includes declared-and-observed differences with paint values', () => {
        const markdown = formatThemeEqualitySummary({
            ok: true,
            unexpectedDiffs: [],
            matchedDiffs: [observed],
            unmetExpected: []
        }, '1234');

        assert.match(markdown, /Runtime: 1234ms/);
        assert.match(markdown, /Result: pass/);
        assert.match(markdown, /Declared differences that occurred: 1/);
        assert.match(markdown, /### Declared differences that occurred/);
        assert.match(markdown, /\| component \| theme \| scope \| state \| part \| property \| base \| head \|/);
        assert.match(markdown, /\| button \| neo-theme-light \| document \| default \| root \| background-color \| rgb\(1, 2, 3\) \| rgb\(4, 5, 6\) \|/);
    });

    it('still lists undeclared and unmet rows', () => {
        const markdown = formatThemeEqualitySummary({
            ok: false,
            unexpectedDiffs: [observed],
            matchedDiffs: [],
            unmetExpected: [{
                component: 'tab',
                theme: 'neo-theme-dark',
                scope: 'document',
                state: 'default',
                part: 'root',
                property: 'color'
            }]
        }, '50');

        assert.match(markdown, /Result: fail/);
        assert.match(markdown, /### Undeclared differences/);
        assert.match(markdown, /### Declared differences that did not occur/);
        assert.match(markdown, /\| tab \| neo-theme-dark \| document \| default \| root \| color \| {2}\|/);
    });
});
