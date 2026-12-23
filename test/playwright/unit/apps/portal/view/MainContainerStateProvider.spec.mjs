import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        name: 'PortalMainContainerStateProviderTest'
    }
});

import {test, expect}           from '@playwright/test';
import Neo                      from '../../../../../../src/Neo.mjs';
import BlogStateProvider        from '../../../../../../apps/portal/view/news/blog/MainContainerStateProvider.mjs';
import DiscussionsStateProvider from '../../../../../../apps/portal/view/news/discussions/MainContainerStateProvider.mjs';
import LearnStateProvider       from '../../../../../../apps/portal/view/learn/MainContainerStateProvider.mjs';
import PullsStateProvider       from '../../../../../../apps/portal/view/news/pulls/MainContainerStateProvider.mjs';
import ReleaseStateProvider     from '../../../../../../apps/portal/view/news/release/MainContainerStateProvider.mjs';
import TicketsStateProvider     from '../../../../../../apps/portal/view/news/tickets/MainContainerStateProvider.mjs';

/**
 * A route to an unknown content id clears `currentPageRecord`. No page is current then, so neither a previous nor a
 * next page may be offered.
 */
const providers = {
    'learn'           : LearnStateProvider,
    'news/blog'       : BlogStateProvider,
    'news/discussions': DiscussionsStateProvider,
    'news/pulls'      : PullsStateProvider,
    'news/release'    : ReleaseStateProvider,
    'news/tickets'    : TicketsStateProvider
};

test.describe('Portal MainContainerStateProvider previous / next page records (#24493)', () => {
    Object.entries(providers).forEach(([name, module]) => {
        test(`${name}: clearing currentPageRecord clears both neighbors`, () => {
            const toggled  = [],
                  sidenav  = {toggleCls: (cls, value) => toggled.push([cls, value])},
                  provider = Neo.create(module, {
                      component: {getReference: reference => reference === 'sidenav-container' ? sidenav : null}
                  }),
                  {data}   = provider,
                  store    = provider.getStore('tree');

            try {
                store.add(['1', '2', '3'].map(id => ({id, isLeaf: true, parentId: null})));

                data.countPages        = store.getCount();
                data.currentPageRecord = store.get('2');

                expect(data.previousPageRecord?.id).toBe('1');
                expect(data.nextPageRecord?.id).toBe('3');

                toggled.length         = 0;
                data.currentPageRecord = null;

                expect(data.previousPageRecord).toBeNull();
                expect(data.nextPageRecord).toBeNull();
                expect(toggled).toEqual([['neo-expanded', false]]);

                data.currentPageRecord = store.get('1');

                expect(data.previousPageRecord).toBeNull();
                expect(data.nextPageRecord?.id).toBe('2')
            } finally {
                provider.destroy()
            }
        })
    })
});
