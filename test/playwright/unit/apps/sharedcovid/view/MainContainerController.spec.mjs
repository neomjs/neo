import {setup} from '../../../../setup.mjs';

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import '../../../../../../src/core/_export.mjs';
import '../../../../../../src/manager/Instance.mjs';
import '../../../../../../src/vdom/Helper.mjs';
import '../../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import MainContainer           from '../../../../../../apps/sharedcovid/view/MainContainer.mjs';
import MainContainerController from '../../../../../../apps/sharedcovid/view/MainContainerController.mjs';

const appName = 'SharedCovidSummaryTimeoutTest',
      summary = {active: 1, cases: 2, deaths: 3, recovered: 4, updated: Date.UTC(2026, 11, 7)};

setup({
    appConfig: {name: appName, vnodeInitialising: false},
    neoConfig: {allowVdomUpdatesInTests: true, hash: {mainview: 'table'}, useDomApiRenderer: true, useVdomWorker: false}
});

test.describe('SharedCovid summary timeout notice', () => {
    let expire, finishSummary, originalFetch, originalTimeout, view;

    test.beforeEach(async () => {
        const heldSummary = new Promise(resolve => {finishSummary = resolve});

        originalFetch   = globalThis.fetch;
        originalTimeout = MainContainerController.prototype.timeout;

        globalThis.fetch = async url => String(url).includes('countries') ? Response.json([]) : heldSummary;
        MainContainerController.prototype.timeout = function(ms, ...args) {
            return ms === 2000 ? new Promise(resolve => {expire = resolve}) : originalTimeout.call(this, ms, ...args)
        };

        view = Neo.create(MainContainer, {appName, applyBodyCls: false});
        await view.ready()
    });

    test.afterEach(() => {
        view?.destroy();
        globalThis.fetch = originalFetch;
        MainContainerController.prototype.timeout = originalTimeout
    });

    test('shows the notice with no mounted table and hides it on late success', async () => {
        const notice = view.items.find(item => item.cls.includes('covid-summary-status'));

        expect(notice.hidden).toBe(true);
        expect(view.controller.getReference('table')).toBeFalsy();

        expire();
        await expect.poll(() => notice.hidden).toBe(false);
        expect(notice.flex).toBe('none');
        expect(notice.html).toContain('Summary data did not arrive after 2 seconds');

        finishSummary(Response.json(summary));
        await expect.poll(() => view.controller.summaryData?.cases).toBe(summary.cases);
        expect(notice.hidden).toBe(true)
    });

    test('keeps the notice hidden if summary data arrives before the timeout', async () => {
        const notice = view.items.find(item => item.cls.includes('covid-summary-status'));

        finishSummary(Response.json(summary));
        await expect.poll(() => view.controller.summaryData?.cases).toBe(summary.cases);

        expire();
        await Promise.resolve();
        expect(notice.hidden).toBe(true)
    })
});
