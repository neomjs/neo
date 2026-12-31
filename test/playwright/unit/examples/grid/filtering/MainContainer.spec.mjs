import {setup} from '../../../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : 'GridFilteringTest',
        vnodeInitialising: false
    }
});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import MainContainer  from '../../../../../../examples/grid/filtering/MainContainer.mjs';

test('the page leaves no Store behind: its grid built the Store from the class and destroys it with itself', () => {
    const page  = Neo.create(MainContainer, {appName: 'GridFilteringTest', applyBodyCls: false, autoMount: false}),
          store = page.getReference('grid').store;

    expect(Neo.get(store.id)).toBe(store);

    page.destroy();

    expect(Neo.get(store.id), 'the Store went with the grid').toBeFalsy()
});
