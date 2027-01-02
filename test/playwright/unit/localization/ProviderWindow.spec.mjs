import {setup} from '../../setup.mjs';

const appName = 'LocaleProviderWindowTest';

setup({appConfig: {name: appName}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import LocaleProvider from '../../../../src/localization/Provider.mjs';
import '../../../../src/manager/Instance.mjs';

class WindowReader extends Component {
    static config = {
        className: 'Test.Unit.Localization.WindowReader',
        localized: true
    }

    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        if (value) {
            this.text = this.t('test.window.price', {default: 'Price'})
        }
    }
}

Neo.setupClass(WindowReader);

test.describe('A locale provider in a window', () => {
    for (const windowFirst of [true, false]) {
        test(`the first window hook can translate with the ${windowFirst ? 'window' : 'provider'} declared first`, () => {
            const localeProvider = {
                      catalogs: {'de-DE': {'test.window.price': 'Preis'}},
                      dir     : 'auto',
                      locale  : 'de-DE'
                  },
                  windowId = 1,
                  reader   = Neo.create(WindowReader, windowFirst ? {appName, windowId, localeProvider} : {appName, localeProvider, windowId}),
                  owner    = reader.getLocaleProvider();

            try {
                expect(reader.text).toBe('Preis');
                expect([reader.lang, reader.dir]).toEqual(['de-DE', 'ltr']);
                expect(owner.getComponents()).toEqual([reader]);
                expect(owner.windowId).toBe(1);
                owner.locale = 'ar-EG';
                expect([reader.lang, reader.dir]).toEqual(['ar-EG', 'rtl'])
            } finally {
                reader.destroy()
            }
            expect(owner.isDestroyed).toBe(true)
        })
    }

    test('plain components mirror window moves only to providers they own', () => {
        const shared = Neo.create(LocaleProvider, {locale: 'fr', windowId: 7}),
              view   = Neo.create(Component, {appName, windowId: 1, localeProvider: {locale: 'de'}}),
              first  = view.localeProvider;

        try {
            view.windowId = 2;
            expect(first.windowId).toBe(2);
            view.localeProvider = shared;
            expect(first.isDestroyed).toBe(true);
            expect(view.getLocaleProvider()).toBe(shared);
            view.windowId = 3;
            expect(shared.windowId).toBe(7);
            view.localeProvider = {locale: 'en'};
            expect(view.localeProvider.windowId).toBe(3);
            expect(shared.getLocale()).toBe('fr');
            view.localeProvider = shared;
            view.destroy();
            expect(shared.isDestroyed).toBeFalsy();
            shared.locale = 'it';
            expect(shared.getLocale()).toBe('it')
        } finally {
            !view.isDestroyed && view.destroy();
            shared.destroy()
        }
    });

    test('a window without a provider still uses the default text', () => {
        const reader = Neo.create(WindowReader, {appName, windowId: 1});

        try {
            expect(reader.getLocaleProvider()).toBeNull();
            expect(reader.text).toBe('Price')
        } finally {
            reader.destroy()
        }
    })
})
