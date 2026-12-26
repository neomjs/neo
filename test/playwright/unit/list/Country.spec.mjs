import {setup} from '../../setup.mjs';

const appName = 'ListCountryItemContentTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import CountryList    from '../../../../src/list/Country.mjs';
import CountryFlags   from '../../../../src/util/CountryFlags.mjs';

test.describe('Neo.list.Country#createItemContent', () => {
    let list;

    test.afterEach(() => {
        list?.destroy();
        list = null
    });

    test('renders records with null flag URLs without throwing or emitting null children', () => {
        list = Neo.create(CountryList, {
            appName,
            displayField: 'name',
            store       : {
                keyProperty: 'code',
                model      : {
                    fields: [
                        {name: 'code', type: 'String'},
                        {name: 'name', type: 'String'}
                    ]
                },
                data: [
                    {code: 'gb-eng', name: 'England'},
                    {code: 'xx',     name: 'Other'}
                ]
            }
        });

        expect(CountryFlags.getFlagUrl('England')).toBeNull();
        expect(CountryFlags.getFlagUrl('Other')).toBeNull();

        expect(() => list.createItems(true)).not.toThrow();

        expect(list.vdom.cn).toHaveLength(2);
        expect(list.vdom.cn[0].cn).toEqual([{tag: 'span', cls: ['neo-country-text'], html: 'England'}]);
        expect(list.vdom.cn[1].cn).toEqual([{tag: 'span', cls: ['neo-country-text'], html: 'Other'}]);

        list.vdom.cn.forEach(item => {
            expect(item.cn).not.toContain(null);
            expect(item.cn.some(node => node?.tag === 'img')).toBe(false)
        })
    });

    test('keeps the flag image before the text span for valid flag URLs', () => {
        list = Neo.create(CountryList, {
            appName,
            displayField: 'name',
            store       : {
                keyProperty: 'code',
                model      : {
                    fields: [
                        {name: 'code', type: 'String'},
                        {name: 'name', type: 'String'}
                    ]
                },
                data: [{code: 'DE', name: 'Germany'}]
            }
        });

        const content = list.createItemContent({code: 'DE', name: 'Germany'}, 0);

        expect(content).toEqual([
            {tag: 'img', cls: ['neo-country-flag'], src: 'https://hatscripts.github.io/circle-flags/flags/de.svg'},
            {tag: 'span', cls: ['neo-country-text'], html: 'Germany'}
        ]);

        expect(() => list.createItems(true)).not.toThrow();
        expect(list.vdom.cn[0].cn).toEqual(content)
    });

    test('handles nullish display text with an active filter', () => {
        list = Neo.create(CountryList, {
            appName,
            displayField        : 'name',
            highlightFilterValue: true,
            store               : {
                keyProperty: 'code',
                model      : {
                    fields: [
                        {name: 'code', type: 'String'},
                        {name: 'name', type: 'String', nullable: true}
                    ]
                },
                filters: [
                    {property: 'name', operator: 'like', value: 'a'}
                ],
                data: [
                    {code: 'DE', name: 'Germany'}
                ]
            }
        });

        expect(() => list.createItemContent({code: 'DE', name: null}, 0)).not.toThrow();
        expect(list.createItemContent({code: 'DE', name: null}, 0)).toEqual([
            {tag: 'img', cls: ['neo-country-flag'], src: 'https://hatscripts.github.io/circle-flags/flags/de.svg'},
            {tag: 'span', cls: ['neo-country-text'], html: ''}
        ]);
        expect(list.createItemContent({code: 'gb-eng'}, 1)).toEqual([
            {tag: 'span', cls: ['neo-country-text'], html: ''}
        ])
    });

    test('coerces numeric display text with an active filter', () => {
        list = Neo.create(CountryList, {
            appName,
            displayField        : 'year',
            highlightFilterValue: true,
            store               : {
                keyProperty: 'code',
                model      : {
                    fields: [
                        {name: 'code', type: 'String'},
                        {name: 'year', type: 'Integer', nullable: true}
                    ]
                },
                filters: [
                    {property: 'year', operator: 'like', value: '20'}
                ],
                data: [
                    {code: 'DE', year: 2026}
                ]
            }
        });

        expect(() => list.createItemContent({code: 'DE', year: 2026}, 0)).not.toThrow();
        expect(list.createItemContent({code: 'DE', year: 2026}, 0)).toEqual([
            {tag: 'span', cls: ['neo-country-text'], html: '<span class="neo-highlight-search">20</span>26'}
        ])
    })
});
