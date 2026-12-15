import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'CurrencyColumnTest'}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import '../../../../../src/core/_export.mjs';
import '../../../../../src/manager/Instance.mjs';
import Currency       from '../../../../../src/grid/column/Currency.mjs';

function format(value, locale, currency) {
    return new Intl.NumberFormat(locale, {style: 'currency', currency}).format(value)
}

test.describe('Neo.grid.column.Currency', () => {
    let column;

    test.afterEach(() => column?.destroy());

    test('formats numbers and numeric strings with the initial configs', () => {
        column = Neo.create(Currency);
        for (const value of [0, -42, 12.75, '42.5']) {
            expect(column.cellRenderer({value})).toBe(format(value, 'default', 'USD'));
        }
    });

    test('reformats after runtime config changes and serializes current values', () => {
        column = Neo.create(Currency, {currency: 'EUR', locale: 'de-DE'});
        const render = () => column.cellRenderer({value: 1234.5});

        expect(render()).toBe(format(1234.5, 'de-DE', 'EUR'));
        column.currency = 'GBP';
        expect(render()).toBe(format(1234.5, 'de-DE', 'GBP'));
        column.locale = 'en-GB';
        expect(render()).toBe(format(1234.5, 'en-GB', 'GBP'));
        column.set({currency: 'JPY', locale: 'ja-JP'});
        expect(render()).toBe(format(1234.5, 'ja-JP', 'JPY'));
        expect(column.toJSON()).toMatchObject({currency: 'JPY', locale: 'ja-JP'});
    });

    test('leaves empty and non-finite amounts blank', () => {
        column = Neo.create(Currency);
        for (const value of [null, undefined, '', '   ', NaN, Infinity, -Infinity, 'abc', false]) {
            expect(column.cellRenderer({value})).toBeNull();
        }
    });
});
