import {setup} from '../../setup.mjs';

const appName = 'UtilFormatTest';

setup({appConfig: {name: appName}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Application    from '../../../../src/controller/Application.mjs';
import Format         from '../../../../src/util/Format.mjs';
import LocaleProvider from '../../../../src/localization/Provider.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';
import '../../../../src/manager/Instance.mjs';

class CountingFormat extends Format {
    static config = {className: 'Test.Unit.Util.CountingFormat'}
    static builds = 0
    static cache  = new Map()

    static createFormatter(data) {
        this.builds++;
        return super.createFormatter(data)
    }
}

Neo.setupClass(CountingFormat);

test.describe('Neo.util.Format', () => {
    for (const locale of ['en-US', 'de-DE', 'ar-EG']) {
        test(`matches native Intl output in ${locale}`, () => {
            const format = (name, value, ...args) => Format.format({name, value, args, locale}),
                  date   = new Date('2026-03-04T17:08:09Z'),
                  items  = ['Anna', 'Bela', 'Caro'],
                  price  = 1234.5;

            expect(format('number', price)).toBe(new Intl.NumberFormat(locale).format(price));
            expect(format('percent', 0.125)).toBe(new Intl.NumberFormat(locale, {style: 'percent'}).format(0.125));
            expect(format('currency', price, 'EUR')).toBe(new Intl.NumberFormat(locale, {style: 'currency', currency: 'EUR'}).format(price));
            expect(format('unit', 2, 'meter', {unitDisplay: 'long'})).toBe(
                new Intl.NumberFormat(locale, {style: 'unit', unit: 'meter', unitDisplay: 'long'}).format(2)
            );
            expect(format('date', date)).toBe(new Intl.DateTimeFormat(locale).format(date));
            expect(format('time', date)).toBe(new Intl.DateTimeFormat(locale, {timeStyle: 'medium'}).format(date));
            expect(format('dateTime', date)).toBe(new Intl.DateTimeFormat(locale, {dateStyle: 'short', timeStyle: 'medium'}).format(date));
            expect(format('relativeTime', -1, 'day', {numeric: 'auto'})).toBe(new Intl.RelativeTimeFormat(locale, {numeric: 'auto'}).format(-1, 'day'));
            expect(format('list', items, {type: 'disjunction'})).toBe(new Intl.ListFormat(locale, {type: 'disjunction'}).format(items));
            expect(format('plural', 2)).toBe(new Intl.PluralRules(locale).select(2))
        })
    }

    test('clears missing or invalid values without losing zero or the epoch', () => {
        const locale = 'en-US';

        for (const value of [null, undefined, '', NaN, 'no value', new Date(NaN)]) {
            for (const name of ['number', 'date']) {
                expect(Format.format({name, value, locale}), `${name} of ${String(value)}`).toBe('')
            }
        }

        expect(Format.format({name: 'number', value: 0, locale})).toBe('0');
        expect(Format.format({name: 'number', value: '  ', locale})).toBe('');
        expect(Format.format({name: 'list', value: ['item', 2], locale})).toBe('');
        expect(Format.format({name: 'date', value: 0, locale})).toBe(new Intl.DateTimeFormat(locale).format(0))
    });

    test('date fields replace the default styles and leave the caller’s options intact', () => {
        const locale  = 'en-US',
              value   = '2026-03-04T17:08:09Z',
              options = Object.freeze({hour: 'numeric', minute: '2-digit', timeZone: 'UTC'}),
              args    = Object.freeze([options]);

        expect(Format.format({name: 'dateTime', value, args, locale})).toBe(new Intl.DateTimeFormat(locale, options).format(new Date(value)));
        expect(Format.format({name: 'time', value, args: [Object.freeze({timeZone: 'UTC'})], locale})).toBe(
            new Intl.DateTimeFormat(locale, {timeZone: 'UTC', timeStyle: 'medium'}).format(new Date(value))
        )
    });

    test('an unknown format names the mistake and the available formats', () => {
        const unknown = () => Format.format({name: 'missingFormat', value: 1});

        for (const name of ['missingFormat', 'currency', 'relativeTime', 'plural']) {
            expect(unknown).toThrow(name)
        }
    });

    test('refuses built-in names and names a binding cannot call', () => {
        const register = name => Format.register({app: Neo.appsByName[appName][0], name, formatter: () => ''});

        expect(() => register('currency')).toThrow(/already registered/);
        for (const name of ['', 'two words', '3d', 'true', 'null', 'Neo', 'this', 'constructor', '__proto__']) {
            expect(() => register(name)).toThrow(/format identifier/)
        }
    });

    test('an explicit locale keeps a fixed-language binding independent of the receiver', () => {
        const state = Neo.create(StateProvider, {data: {price: 5}}),
              label = Neo.create(Component, {appName, localeProvider: {locale: 'de-DE'}}),
              price = new Intl.NumberFormat('fr-CA', {style: 'currency', currency: 'CAD'});
        let runs = 0;

        try {
            state.createBinding(label.id, 'text', data => {
                runs++;
                return Format.format({args: ['CAD'], component: label, locale: 'fr_CA', name: 'currency', value: data.price})
            });
            expect(label.text).toBe(price.format(5));
            label.localeProvider.locale = 'en-US';
            expect(runs).toBe(1);
            state.setData({price: 8});
            expect(label.text).toBe(price.format(8));
            expect(runs).toBe(2)
        } finally {
            label.destroy();
            state.destroy()
        }
    });

    test('a built-in and an app format follow their own receiving components over shared state', () => {
        const app  = Neo.appsByName[appName][0],
              name = 'utilFormatQuote';

        Format.register({app, name, formatter: ({value, args, locale}) => `${args[0]} ${locale} ${value}`});
        expect(() => Format.register({app, name, formatter: () => 'replacement'})).toThrow(/already registered/);

        const state  = Neo.create(StateProvider, {data: {price: 1234.5}}),
              parent = Neo.create(LocaleProvider, {locale: 'en-US'}),
              left   = Neo.create(Component, {appName, localeProvider: {parent}}),
              right  = Neo.create(Component, {appName, localeProvider: {locale: 'ja-JP'}}),
              euro   = locale => new Intl.NumberFormat(locale, {style: 'currency', currency: 'EUR'}).format(1234.5),
              runs   = [0, 0];

        try {
            state.createBinding(left.id, 'text', data => {
                runs[0]++;
                return Format.format({name: 'currency', value: data.price, args: ['EUR'], component: left})
            });
            state.createBinding(right.id, 'text', data => {
                runs[1]++;
                return Format.format({name, value: data.price, args: ['Quote'], component: right})
            });

            expect(left.text).toBe(euro('en-US'));
            expect(right.text).toBe('Quote ja-JP 1234.5');
            parent.locale = 'de-DE';
            expect(left.text).toBe(euro('de-DE'));
            expect(Format.format({name: 'currency', value: 1234.5, args: ['EUR'], component: left, locale: 'en-US'})).toBe(euro('en-US'));
            expect(right.text).toBe('Quote ja-JP 1234.5');
            expect(runs).toEqual([2, 1]);

            left.localeProvider.locale = 'fr-FR';
            parent.locale = 'it-IT';
            expect(left.text).toBe(euro('fr-FR'));
            expect(runs).toEqual([3, 1]);
            left.localeProvider.locale = null;
            expect(left.text).toBe(euro('it-IT'));

            left.localeProvider = {locale: 'es-ES'};
            parent.locale = 'en-US';
            expect(left.text).toBe(euro('es-ES'));
            right.localeProvider.locale = 'ar-EG';
            expect(right.text).toBe('Quote ar-EG 1234.5');
            expect(runs).toEqual([5, 2]);

            left.destroy();
            state.setData({price: 0});
            expect(right.text).toBe('Quote ar-EG 0');
            expect(runs).toEqual([5, 3])
        } finally {
            if (!left.isDestroyed) {
                left.destroy()
            }
            right.destroy();
            state.destroy();
            parent.destroy()
        }
    });

    test('two applications with the same name can use independent formats in one worker', () => {
        const start = windowId => {
                  const previous = Neo.bootingWindowId;

                  try {
                      Neo.bootingWindowId = windowId;
                      return Neo.create(Application, {name: appName})
                  } finally {
                      Neo.bootingWindowId = previous
                  }
              },
              name  = 'invoice',
              appA  = start(71),
              appB  = start(72),
              left  = Neo.create(Component, {appName, windowId: 71}),
              right = Neo.create(Component, {appName, windowId: 72}),
              read  = component => Format.format({component, name, value: 3});

        try {
            expect(left.app).toBe(appA);
            expect(right.app).toBe(appB);
            Format.register({app: appA, name, formatter: ({value}) => 'A' + value});
            expect(read(left)).toBe('A3');
            expect(() => read(right)).toThrow(/Unknown format/);
            Format.register({app: appB, name, formatter: ({value}) => 'B' + value});
            expect(read(right)).toBe('B3');
            expect(read(left)).toBe('A3')
        } finally {
            left.destroy();
            right.destroy();
            appA.destroy();
            appB.destroy()
        }
    });

    test('10,000 calls share one Intl constructor result across equivalent options', () => {
        const format = (value, options, locale = 'en-NZ') => CountingFormat.format({name: 'number', value, args: [options], locale});
        let last;

        CountingFormat.cache.clear();
        CountingFormat.builds = 0;
        for (let i = 0; i < 10_000; i++) {
            last = format(i, i % 2 ? {useGrouping: false, minimumFractionDigits: 3} : {minimumFractionDigits: 3, useGrouping: false})
        }
        expect(CountingFormat.builds).toBe(1);
        expect(last).toBe('9999.000');
        expect(format(10, {minimumFractionDigits: 4, useGrouping: false})).toBe('10.0000');
        expect(format(10, {minimumFractionDigits: 3, useGrouping: false}, 'de-AT')).toBe('10,000');
        expect(CountingFormat.builds).toBe(3)
    })
})
