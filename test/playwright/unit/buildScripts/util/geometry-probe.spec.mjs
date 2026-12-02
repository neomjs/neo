import {test, expect}  from '@playwright/test';
import {spawnSync}     from 'node:child_process';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';

import {
    DEFAULT_VIEWPORT,
    HEADER_RATIO_LIMIT,
    HEADER_SELECTORS,
    evaluateReport,
    parseViewport,
    probePage,
    runGeometryProbe
} from '../../../../../buildScripts/util/geometry-probe.mjs';

const __filename = fileURLToPath(import.meta.url),
      __dirname  = path.dirname(__filename),
      repoRoot   = path.resolve(__dirname, '../../../../..');

/**
 * @summary Unit suite for `buildScripts/util/geometry-probe.mjs`: viewport parsing, verdict aggregation,
 * platform certification, and CLI help/validation. Browser DOM checks live in
 * `test/playwright/component/buildScripts/util/GeometryProbe.spec.mjs`.
 */
test.describe('geometry-probe — viewport parsing, report evaluation and CLI', () => {
    test('parses valid <width>x<height> viewports and rejects malformed or non-positive values', () => {
        expect(parseViewport('1440x900')).toEqual({width: 1440, height: 900});
        expect(parseViewport(' 1280X800 ')).toEqual({width: 1280, height: 800});

        for (const bad of ['', 'abc', '0x900', '1440x0', '1440', '-10x800', '1440x900x2']) {
            expect(() => parseViewport(bad), `reject "${bad}"`).toThrow()
        }
    });

    test('sets clippingCertified to true only on linux and passes clean reports with n/a fallbacks', () => {
        const linuxReport = evaluateReport({
            url     : '/examples/grid/filtering/index.html',
            platform: 'linux',
            viewport: DEFAULT_VIEWPORT
        });

        expect(linuxReport).toEqual({
            url              : '/examples/grid/filtering/index.html',
            platform         : 'linux',
            httpStatus       : null,
            clippingCertified: true,
            coverage         : {
                complete: true,
                reasons : []
            },
            viewport         : {width: 1440, height: 900},
            passed           : true,
            failures         : [],
            headerRatio      : 'n/a',
            disclosures      : 'n/a',
            clipped          : {
                status   : 'pass',
                certified: true,
                items    : []
            }
        });

        const darwinReport = evaluateReport({
            url     : '/examples/grid/filtering/index.html',
            platform: 'darwin',
            viewport: DEFAULT_VIEWPORT
        });

        expect(darwinReport.clippingCertified).toBe(false);
        expect(darwinReport.clipped).toEqual({
            status   : 'unverified',
            certified: false,
            items    : []
        });
        expect(darwinReport.passed).toBe(true)
    });

    test('keeps non-Linux clipping observations in the receipt while certifying clipping verdict on Linux only (AC-6)', () => {
        const clip = {
            childSelector   : 'button.neo-button',
            childText       : '>=',
            childRect       : {left: 10, top: 0, width: 48, height: 48},
            childFontFamily : 'system-ui, sans-serif',
            ancestorSelector: 'div.neo-grid-header-button',
            ancestorRect    : {left: 10, top: 3, width: 48, height: 42},
            overflow        : {x: 'hidden', y: 'hidden'},
            clippedSides    : ['top', 'bottom'],
            clipPx          : 3
        };

        const linuxReport = evaluateReport({
            url         : '/examples/grid/filtering/index.html',
            platform    : 'linux',
            viewport    : DEFAULT_VIEWPORT,
            clippedItems: [clip]
        });

        const darwinReport = evaluateReport({
            url         : '/examples/grid/filtering/index.html',
            platform    : 'darwin',
            viewport    : DEFAULT_VIEWPORT,
            clippedItems: [clip]
        });

        expect(linuxReport.clippingCertified).toBe(true);
        expect(linuxReport.clipped).toEqual({
            status   : 'fail',
            certified: true,
            items    : [clip]
        });
        expect(linuxReport.passed).toBe(false);
        expect(linuxReport.failures).toHaveLength(1);
        expect(linuxReport.failures[0]).toContain('button.neo-button');

        expect(darwinReport.clippingCertified).toBe(false);
        expect(darwinReport.clipped).toEqual({
            status   : 'unverified',
            certified: false,
            items    : [clip]
        });
        expect(darwinReport.passed).toBe(true);
        expect(darwinReport.failures).toEqual([])
    });

    test('marks HTTP error status, unmatched explicit selectors, and truncated disclosure scans as incomplete failures', async () => {
        const makeStubPage = ({status = 200, visibleExpand = [], headerResult = 'n/a'} = {}) => ({
            goto           : async () => ({status: () => status}),
            waitForFunction: async () => {},
            waitForTimeout : async () => {},
            locator        : selector => {
                const isMatched = visibleExpand.includes(selector);

                return {
                    first: () => ({
                        waitFor: async () => {
                            if (!isMatched) throw new Error('timeout')
                        }
                    }),
                    count: async () => isMatched ? 1 : 0,
                    nth  : () => ({
                        isVisible: async () => isMatched,
                        click    : async () => {}
                    })
                }
            },
            evaluate: async fn => {
                if (fn.name === 'readHeaderRatio') return headerResult;
                if (fn.name === 'readClippedElements') return [];
                return null
            }
        });

        const httpFail = await probePage(makeStubPage({status: 404}), {
            url     : 'http://127.0.0.1:8080/missing',
            platform: 'linux',
            settleMs: 0
        });

        expect(httpFail.httpStatus).toBe(404);
        expect(httpFail.coverage.complete).toBe(false);
        expect(httpFail.passed).toBe(false);
        expect(httpFail.failures[0]).toContain('HTTP 404');

        const httpPass = await probePage(makeStubPage({
            status       : 200,
            visibleExpand: ['.trigger'],
            headerResult : {
                status        : 'pass',
                selector      : '.app-header',
                height        : 56,
                viewportHeight: 900,
                ratio         : 0.0622,
                limit         : HEADER_RATIO_LIMIT,
                fontFamily    : 'sans-serif'
            }
        }), {
            url     : 'http://127.0.0.1:8080/ok',
            header  : '.app-header',
            expand  : ['.trigger'],
            platform: 'linux',
            settleMs: 0
        });

        expect(httpPass.httpStatus).toBe(200);
        expect(httpPass.coverage).toEqual({complete: true, reasons: []});
        expect(httpPass.passed).toBe(true);

        const missingTargets = await probePage(makeStubPage({status: 200}), {
            url     : 'http://127.0.0.1:8080/ok',
            header  : '.missing-header',
            expand  : ['.missing-expand'],
            platform: 'linux',
            settleMs: 0
        });

        expect(missingTargets.coverage.complete).toBe(false);
        expect(missingTargets.passed).toBe(false);
        expect(missingTargets.failures).toEqual([
            'Explicit --header selector ".missing-header" matched no visible element',
            'Explicit --expand selector ".missing-expand" matched no visible element'
        ]);

        const truncated = evaluateReport({
            url        : '/docs/index.html#/viewClass/Neo.button.Base',
            platform   : 'linux',
            viewport   : DEFAULT_VIEWPORT,
            disclosures: {
                status   : 'incomplete',
                truncated: true,
                limit    : 2,
                remaining: 3,
                items    : []
            }
        });

        expect(truncated.coverage.complete).toBe(false);
        expect(truncated.passed).toBe(false);
        expect(truncated.failures[0]).toContain('limit 2 with 3 eligible disclosure(s) remaining')
    });

    test('fails when headerRatio, disclosures, or clipped items report failures', () => {
        const report = evaluateReport({
            url        : '/docs/index.html#/viewClass/Neo.button.Base',
            platform   : 'linux',
            viewport   : DEFAULT_VIEWPORT,
            headerRatio: {
                status        : 'fail',
                selector      : '.neo-docs-classdetails-headercomponent',
                height        : 558.5,
                viewportHeight: 900,
                ratio         : 0.6206,
                limit         : HEADER_RATIO_LIMIT,
                fontFamily    : 'sans-serif'
            },
            disclosures: {
                status: 'fail',
                items : [{
                    status           : 'fail',
                    summary          : '--neo-button-background-color',
                    summaryFontSize  : 13,
                    summaryFontFamily: 'monospace',
                    detailFontSize   : 16,
                    detailFontFamily : 'sans-serif',
                    scrollTop        : 0,
                    scrollContainer  : null,
                    reasons          : ['summaryFontSize < detailFontSize (13px < 16px)']
                }]
            },
            clippedItems: [{
                childSelector   : 'button.neo-button',
                childText       : '>=',
                childRect       : {left: 10, top: 0, width: 48, height: 48},
                childFontFamily : 'sans-serif',
                ancestorSelector: 'div.neo-grid-header-button',
                ancestorRect    : {left: 10, top: 3, width: 48, height: 42},
                overflow        : {x: 'hidden', y: 'hidden'},
                clippedSides    : ['top', 'bottom'],
                clipPx          : 3
            }]
        });

        expect(report.passed).toBe(false);
        expect(report.failures).toHaveLength(3);
        expect(report.failures[0]).toContain('Header ratio 0.6206');
        expect(report.failures[1]).toContain('--neo-button-background-color');
        expect(report.failures[2]).toContain('button.neo-button')
    });

    test('exposes empirically bounded HEADER_RATIO_LIMIT and canonical HEADER_SELECTORS', () => {
        expect(HEADER_RATIO_LIMIT).toBeGreaterThan(0.5);
        expect(HEADER_RATIO_LIMIT).toBeLessThan(0.62);
        expect(HEADER_SELECTORS).toContain('.neo-docs-classdetails-headercomponent');
        expect(HEADER_SELECTORS).toContain('header')
    });

    test('rejects a relative --url without --tree before launching Chromium', async () => {
        await expect(runGeometryProbe({url: '/docs/index.html#/viewClass/Neo.button.Base'}))
            .rejects.toThrow(/requires --tree/)
    });

    test('CLI --help documents the supported flags and exits 0', () => {
        const result = spawnSync('node', ['./buildScripts/util/geometry-probe.mjs', '--help'], {
            cwd     : repoRoot,
            encoding: 'utf8'
        });

        expect(result.status).toBe(0);
        for (const flag of ['--url', '--tree', '--header', '--viewport', '--expand', '--max-disclosures', '--settle-ms', '--timeout-ms']) {
            expect(result.stdout).toContain(flag)
        }
    })
});
