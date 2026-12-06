import {setup} from '../../../setup.mjs';

setup({
    appConfig: {
        name: 'CovidUtilTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import Util           from '../../../../../apps/covid/Util.mjs';

test.describe('Covid.Util', () => {
    test('maps N. Korea and S. Korea flags across dev and GitHub Pages paths', () => {
        const {environment, isGitHubPages} = Neo.config;

        try {
            Object.assign(Neo.config, {environment: 'development', isGitHubPages: false});

            expect(Util.getCountryFlagUrl('N. Korea'))
                .toBe('https://raw.githubusercontent.com/neomjs/pages/main/resources_pub/images/flaticon/country_flags/png/north-korea.png');
            expect(Util.getCountryFlagUrl('S. Korea'))
                .toBe('https://raw.githubusercontent.com/neomjs/pages/main/resources_pub/images/flaticon/country_flags/png/south-korea.png');

            Object.assign(Neo.config, {environment: 'development', isGitHubPages: true});

            expect(Util.getCountryFlagUrl('N. Korea'))
                .toBe('../../../../resources_pub/images/flaticon/country_flags/png/north-korea.png');
            expect(Util.getCountryFlagUrl('S. Korea'))
                .toBe('../../../../resources_pub/images/flaticon/country_flags/png/south-korea.png');

            Object.assign(Neo.config, {environment: 'dist/production', isGitHubPages: true});

            expect(Util.getCountryFlagUrl('N. Korea'))
                .toBe('../../../../../../resources_pub/images/flaticon/country_flags/png/north-korea.png');
            expect(Util.getCountryFlagUrl('S. Korea'))
                .toBe('../../../../../../resources_pub/images/flaticon/country_flags/png/south-korea.png');
        } finally {
            Object.assign(Neo.config, {environment, isGitHubPages});
        }
    });

    test('returns null for missing, blank, or non-string country names', () => {
        expect(Util.getCountryFlagUrl('')).toBe(null);
        expect(Util.getCountryFlagUrl('   ')).toBe(null);
        expect(Util.getCountryFlagUrl(null)).toBe(null);
        expect(Util.getCountryFlagUrl(undefined)).toBe(null);
        expect(Util.getCountryFlagUrl(42)).toBe(null);
    });
});
