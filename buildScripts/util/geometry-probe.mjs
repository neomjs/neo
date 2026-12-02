/**
 * @module buildScripts/util/geometry-probe
 * @summary Headless Chromium geometry probe checking header viewport ratio, disclosure invariants, and overflow clipping.
 *
 * Loads a URL (or a local built tree served via `serveTree()`), optionally expands disclosures, and prints a
 * JSON receipt to stdout with exit code `0` when all invariants pass and `1` when any check fails.
 *
 *     npm run geometry-probe -- --tree <built-export> --url /docs/index.html#/viewClass/Neo.button.Base
 *     npm run geometry-probe -- --url http://127.0.0.1:8080/examples/grid/filtering/index.html
 */
import {chromium}                       from '@playwright/test';
import {Command}                        from 'commander';
import path                             from 'node:path';
import process                          from 'node:process';
import isEntryModule                    from './isEntryModule.mjs';
import {RELEASED_USER_AGENT, serveTree} from './theme-release-compare.mjs';

/**
 * Default probe viewport dimensions (`1440x900`).
 * @type {{width: Number, height: Number}}
 */
export const DEFAULT_VIEWPORT = Object.freeze({width: 1440, height: 900});

/**
 * Overflow tolerance in pixels before an extending child is classified as clipped.
 * @type {Number}
 */
export const CLIP_EPSILON_PX = 1;

/**
 * Floating-point epsilon in pixels for `summaryFontSize >= detailFontSize`.
 * @type {Number}
 */
export const FONT_EPSILON_PX = 0.01;

/**
 * Maximum `<details>` disclosures probed per page run to keep large class pages bounded.
 * @type {Number}
 */
export const MAX_DISCLOSURES = 20;

/**
 * Canonical visible page-header selectors checked in priority order when `--header` is omitted.
 * @type {String[]}
 */
export const HEADER_SELECTORS = Object.freeze([
    '.neo-docs-classdetails-headercomponent',
    '.neo-docs-classdetails-headercontainer',
    '.neo-portal-header-toolbar',
    '.portal-header-toolbar',
    '.neo-header-toolbar',
    'header',
    '[role="banner"]',
    '.neo-grid-header-toolbar'
]);

/**
 * Maximum fraction of viewport height a page header may occupy.
 *
 * Empirically derived at the default `1440x900` viewport from live Neo witnesses:
 * - `dev` Docs (`origin/dev` at `f0027036be`, `/docs/index.html#/viewClass/Neo.button.Base`,
 *   `.neo-docs-classdetails-headercomponent`): `473.5px / 900px = 0.5261`
 *   (parent `.neo-docs-classdetails-headercontainer` with docked toolbar: `538.5px / 900px = 0.5983`).
 * - `dev` Filtering (`origin/dev` at `f0027036be`, `/examples/grid/filtering/index.html`,
 *   `.neo-grid-header-toolbar`): `43px / 900px = 0.0478`.
 * - `1cfcaf5f25` expanded Docs (`/docs/index.html#/viewClass/Neo.button.Base` with
 *   `Theme hooks` expanded, `.neo-docs-classdetails-headercomponent`): `558.5px / 900px = 0.6206`
 *   (parent `.neo-docs-classdetails-headercontainer`: `595.5px / 900px = 0.6617`).
 *
 * The limit `0.57` sits at the empirical midpoint between `dev` Docs (`0.5261`) and the expanded
 * `1cfcaf5f25` regression (`0.6206`).
 *
 * @type {Number}
 */
export const HEADER_RATIO_LIMIT = 0.57;

/**
 * @summary Parses a `<width>x<height>` viewport string into positive integer dimensions.
 * @param {String} value
 * @returns {{width: Number, height: Number}}
 */
export function parseViewport(value) {
    const match = String(value || '').trim().match(/^(\d+)x(\d+)$/i);

    if (!match) {
        throw new Error(`Invalid viewport "${value}"; expected <width>x<height>, e.g. 1440x900`)
    }

    const width  = Number(match[1]),
          height = Number(match[2]);

    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
        throw new Error(`Viewport dimensions must be positive integers: "${value}"`)
    }

    return {width, height}
}

/**
 * @summary Evaluates raw probe measurements into the canonical JSON receipt and pass/fail verdict.
 *
 * Non-Linux runs retain all clipping observations in `clipped.items` with `clipped.status = 'unverified'`
 * and exclude them from `failures` / `passed`, because clipping verdicts are certified on Linux only.
 * Any HTTP error, unmatched explicit `--header` / `--expand` selector, or truncated disclosure scan
 * marks `coverage.complete = false` and fails the run so an incomplete measurement never reports a clean pass.
 *
 * @param {Object} input
 * @param {String} input.url Probed URL or path.
 * @param {String} [input.platform=process.platform] Host OS platform (`'linux'`, `'darwin'`, etc.).
 * @param {{width: Number, height: Number}} [input.viewport=DEFAULT_VIEWPORT] Viewport dimensions.
 * @param {Number|null} [input.httpStatus=null] Navigation HTTP status when available.
 * @param {String|null} [input.headerSelector=null] Explicit `--header` selector requested by caller.
 * @param {Object|'n/a'} [input.headerRatio='n/a'] Result of `readHeaderRatio()`.
 * @param {Object|'n/a'} [input.disclosures='n/a'] Result of `probeDisclosures()`.
 * @param {Object[]} [input.clippedItems=[]] Items returned by `readClippedElements()`.
 * @param {String[]} [input.unmatchedExpand=[]] Explicit `--expand` selectors that matched no visible element.
 * @param {String[]} [input.incompleteReasons=[]] Additional coverage-gap reasons from navigation/probe execution.
 * @returns {Object} `{url, platform, httpStatus, clippingCertified, coverage, viewport, passed, failures, headerRatio, disclosures, clipped}`
 */
export function evaluateReport({
    url,
    platform          = process.platform,
    viewport          = DEFAULT_VIEWPORT,
    httpStatus        = null,
    headerSelector    = null,
    headerRatio       = 'n/a',
    disclosures       = 'n/a',
    clippedItems      = [],
    unmatchedExpand   = [],
    incompleteReasons = []
}) {
    const clippingCertified = platform === 'linux',
          clipped           = {
              status   : !clippingCertified ? 'unverified' : clippedItems.length ? 'fail' : 'pass',
              certified: clippingCertified,
              items    : clippedItems
          },
          coverageReasons   = [...incompleteReasons],
          failures          = [];

    if (typeof httpStatus === 'number' && httpStatus >= 400) {
        coverageReasons.push(`Navigation to "${url}" returned HTTP ${httpStatus}`)
    }

    if (headerSelector && headerRatio === 'n/a') {
        coverageReasons.push(`Explicit --header selector "${headerSelector}" matched no visible element`)
    }

    const allUnmatchedExpand = new Set([
        ...unmatchedExpand,
        ...(disclosures !== 'n/a' && Array.isArray(disclosures.unmatchedExpand) ? disclosures.unmatchedExpand : [])
    ]);

    for (const selector of allUnmatchedExpand) {
        coverageReasons.push(`Explicit --expand selector "${selector}" matched no visible element`)
    }

    if (disclosures !== 'n/a' && disclosures.truncated) {
        coverageReasons.push(
            `Disclosure scan stopped at limit ${disclosures.limit} with ${disclosures.remaining} eligible disclosure(s) remaining`
        )
    }

    const coverage = {
        complete: coverageReasons.length === 0,
        reasons : coverageReasons
    };

    failures.push(...coverageReasons);

    if (headerRatio !== 'n/a' && headerRatio.status === 'fail') {
        failures.push(
            `Header ratio ${headerRatio.ratio} exceeds limit ${headerRatio.limit} (${headerRatio.selector}: ${headerRatio.height}px / ${headerRatio.viewportHeight}px)`
        )
    }

    if (disclosures !== 'n/a') {
        for (const item of disclosures.items || []) {
            if (item.status === 'fail') {
                failures.push(`Disclosure "${item.summary}" failed: ${item.reasons.join('; ')}`)
            }
        }
    }

    if (clippingCertified) {
        for (const item of clippedItems) {
            failures.push(
                `Clipped element ${item.childSelector} inside ${item.ancestorSelector} on ${item.clippedSides.join(', ')} by ${item.clipPx}px`
            )
        }
    }

    return {
        url,
        platform,
        httpStatus,
        clippingCertified,
        coverage,
        viewport,
        passed: failures.length === 0,
        failures,
        headerRatio,
        disclosures,
        clipped
    }
}

/**
 * @summary Measures the first visible page header's viewport-height ratio and font family. Runs in the browser.
 * @param {Object} input
 * @param {String[]} input.selectors Ordered candidate selectors.
 * @param {String|null} [input.headerSelector=null] Explicit `--header` override.
 * @param {Number} [input.limit=HEADER_RATIO_LIMIT] Maximum allowed ratio.
 * @returns {Object|'n/a'}
 */
export function readHeaderRatio({selectors = HEADER_SELECTORS, headerSelector = null, limit = HEADER_RATIO_LIMIT} = {}) {
    const candidates = headerSelector ? [headerSelector] : selectors;

    for (const selector of candidates) {
        for (const el of document.querySelectorAll(selector)) {
            const style = getComputedStyle(el),
                  rect  = el.getBoundingClientRect();

            if (style.display === 'none' || style.visibility === 'hidden' || rect.width <= 0 || rect.height <= 0) {
                continue
            }

            const height         = Number(rect.height.toFixed(2)),
                  viewportHeight = innerHeight,
                  ratio          = Number((rect.height / viewportHeight).toFixed(4));

            return {
                status    : ratio <= limit ? 'pass' : 'fail',
                selector,
                height,
                viewportHeight,
                ratio,
                limit,
                fontFamily: style.fontFamily
            }
        }
    }

    return 'n/a'
}

/**
 * @summary Detects visible elements extending past a visible overflow-clipping ancestor's padding box. Runs in the browser.
 * @param {Object} [input]
 * @param {Number} [input.epsilon=CLIP_EPSILON_PX] Minimum pixel overhang to report.
 * @returns {Object[]} Clipped element records.
 */
export function readClippedElements({epsilon = CLIP_EPSILON_PX} = {}) {
    const out      = [],
          isClip   = value => value === 'hidden' || value === 'clip',
          isScroll = value => value === 'auto' || value === 'scroll',
          isHidden = (el, style) => (
              style.display === 'none' ||
              style.visibility === 'hidden' ||
              style.opacity === '0' ||
              el.getAttribute('aria-hidden') === 'true' ||
              style.clipPath === 'inset(50%)' ||
              style.clip === 'rect(0px, 0px, 0px, 0px)'
          ),
          isAnimating = el => typeof el.getAnimations === 'function' && el.getAnimations().some(anim => anim.playState === 'running'),
          describe    = el => {
              const tag = el.tagName.toLowerCase(),
                    id  = el.id ? `#${el.id}` : '',
                    cls = typeof el.className === 'string'
                        ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).map(name => `.${name}`).join('')
                        : '';

              return `${tag}${id}${cls}`
          };

    for (const child of document.body.querySelectorAll('*')) {
        if (child.closest('[aria-hidden="true"]')) continue;

        const childStyle = getComputedStyle(child);

        if (isHidden(child, childStyle) || isAnimating(child)) continue;

        const childRect = child.getBoundingClientRect();

        if (childRect.width <= 0 || childRect.height <= 0) continue;
        if (childRect.bottom <= 0 || childRect.top >= innerHeight || childRect.right <= 0 || childRect.left >= innerWidth) continue;

        let blockedX = false,
            blockedY = false;

        for (let ancestor = child.parentElement; ancestor && ancestor !== document.body && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
            if (blockedX && blockedY) break;

            const ancestorStyle = getComputedStyle(ancestor);

            if (isHidden(ancestor, ancestorStyle)) {
                blockedX = true;
                blockedY = true;
                break
            }

            if (isScroll(ancestorStyle.overflowX)) blockedX = true;
            if (isScroll(ancestorStyle.overflowY)) blockedY = true;

            const clipsX = !blockedX && isClip(ancestorStyle.overflowX),
                  clipsY = !blockedY && isClip(ancestorStyle.overflowY);

            if (!clipsX && !clipsY) continue;

            const ar       = ancestor.getBoundingClientRect(),
                  clipRect = {
                      left  : ar.left   + (parseFloat(ancestorStyle.borderLeftWidth)   || 0),
                      top   : ar.top    + (parseFloat(ancestorStyle.borderTopWidth)    || 0),
                      right : ar.right  - (parseFloat(ancestorStyle.borderRightWidth)  || 0),
                      bottom: ar.bottom - (parseFloat(ancestorStyle.borderBottomWidth) || 0)
                  };

            if (clipRect.right <= clipRect.left || clipRect.bottom <= clipRect.top) continue;

            const clippedSides = [];
            let   maxClip      = 0;

            if (clipsX) {
                const leftOver  = clipRect.left  - childRect.left,
                      rightOver = childRect.right - clipRect.right;

                if (leftOver  > epsilon) {clippedSides.push('left');  maxClip = Math.max(maxClip, leftOver)}
                if (rightOver > epsilon) {clippedSides.push('right'); maxClip = Math.max(maxClip, rightOver)}
            }

            if (clipsY) {
                const topOver    = clipRect.top     - childRect.top,
                      bottomOver = childRect.bottom - clipRect.bottom;

                if (topOver    > epsilon) {clippedSides.push('top');    maxClip = Math.max(maxClip, topOver)}
                if (bottomOver > epsilon) {clippedSides.push('bottom'); maxClip = Math.max(maxClip, bottomOver)}
            }

            if (clippedSides.length) {
                out.push({
                    childSelector: describe(child),
                    childText    : (child.textContent || child.value || '').trim().replace(/\s+/g, ' ').slice(0, 60),
                    childRect    : {
                        left  : Number(childRect.left.toFixed(2)),
                        top   : Number(childRect.top.toFixed(2)),
                        width : Number(childRect.width.toFixed(2)),
                        height: Number(childRect.height.toFixed(2))
                    },
                    childFontFamily : childStyle.fontFamily,
                    ancestorSelector: describe(ancestor),
                    ancestorRect    : {
                        left  : Number(clipRect.left.toFixed(2)),
                        top   : Number(clipRect.top.toFixed(2)),
                        width : Number((clipRect.right - clipRect.left).toFixed(2)),
                        height: Number((clipRect.bottom - clipRect.top).toFixed(2))
                    },
                    overflow: {x: ancestorStyle.overflowX, y: ancestorStyle.overflowY},
                    clippedSides,
                    clipPx  : Number(maxClip.toFixed(2))
                });

                if (clippedSides.some(side => side === 'left' || side === 'right')) blockedX = true;
                if (clippedSides.some(side => side === 'top'  || side === 'bottom')) blockedY = true
            }
        }
    }

    return out
}

/**
 * @summary Measures one `<details>` disclosure in the browser after it is opened.
 * @param {Object} input
 * @param {String} input.targetAttr Attribute identifying the disclosure, or `null` when scanning open details.
 * @param {Array<{index: Number, scrollTop: Number}>} [input.beforeAncestors=[]] Prior ancestor scroll positions.
 * @param {Number} [input.fontEpsilon=FONT_EPSILON_PX] Float tolerance for font-size comparison.
 * @returns {Object|null}
 */
function measureDisclosureInPage({targetAttr, beforeAncestors = [], fontEpsilon = FONT_EPSILON_PX}) {
    const det = document.querySelector(`[${targetAttr}="1"]`);

    if (!det) return null;

    det.removeAttribute(targetAttr);
    det.setAttribute('data-geometry-probed', '1');

    const summary    = det.querySelector(':scope > summary'),
          summaryBox = summary?.getBoundingClientRect();

    if (!summary || !summaryBox || summaryBox.width <= 0 || summaryBox.height <= 0) return null;

    const collectTextStyles = root => {
        const entries = [],
              walker  = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
                  acceptNode: node => node.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
              });

        let textNode;

        while ((textNode = walker.nextNode())) {
            const host = textNode.parentElement;

            if (!host) continue;

            const style = getComputedStyle(host),
                  rect  = host.getBoundingClientRect();

            if (style.display === 'none' || style.visibility === 'hidden' || rect.width <= 0 || rect.height <= 0) continue;

            entries.push({fontSize: parseFloat(style.fontSize), fontFamily: style.fontFamily})
        }

        return entries
    };

    const summaryTexts = collectTextStyles(summary),
          summaryStyle = getComputedStyle(summary),
          summaryFont  = summaryTexts.length
              ? summaryTexts.reduce((min, item) => item.fontSize < min.fontSize ? item : min)
              : {fontSize: parseFloat(summaryStyle.fontSize), fontFamily: summaryStyle.fontFamily};

    const detailTexts = [...det.children]
              .filter(child => child.tagName !== 'SUMMARY')
              .flatMap(child => collectTextStyles(child)),
          detailFont  = detailTexts.length
              ? detailTexts.reduce((max, item) => item.fontSize > max.fontSize ? item : max)
              : null;

    const describe = el => {
        const tag = el.tagName.toLowerCase(),
              cls = typeof el.className === 'string'
                  ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(name => `.${name}`).join('')
                  : '';

        return `${tag}${cls}`
    };

    let maxScrollTop    = det.scrollTop || 0,
        scrollContainer = det.scrollTop > 0 ? describe(det) : null;

    for (const child of det.querySelectorAll('*')) {
        const cs = getComputedStyle(child);

        if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && child.scrollHeight > child.clientHeight && child.scrollTop > maxScrollTop) {
            maxScrollTop    = child.scrollTop;
            scrollContainer = describe(child)
        }
    }

    const beforeMap = new Map(beforeAncestors.map(entry => [entry.index, entry.scrollTop]));

    let ancIndex = 0;

    for (let p = det.parentElement; p && p !== document.documentElement; p = p.parentElement, ancIndex++) {
        const ps = getComputedStyle(p);

        if ((ps.overflowY === 'auto' || ps.overflowY === 'scroll') && p.scrollHeight > p.clientHeight) {
            const before = beforeMap.get(ancIndex) ?? p.scrollTop;

            if ((p.scrollTop > before || (!beforeAncestors.length && p.scrollTop > 0)) && p.scrollTop > maxScrollTop) {
                maxScrollTop    = p.scrollTop;
                scrollContainer = describe(p)
            }
        }
    }

    const reasons = [];

    if (detailFont && summaryFont.fontSize + fontEpsilon < detailFont.fontSize) {
        reasons.push(`summaryFontSize < detailFontSize (${summaryFont.fontSize}px < ${detailFont.fontSize}px)`)
    }

    if (maxScrollTop > 0) {
        reasons.push(`scrollTop > 0 (${Math.round(maxScrollTop)}px in ${scrollContainer})`)
    }

    return {
        status           : reasons.length ? 'fail' : 'pass',
        summary          : summary.textContent.trim().replace(/\s+/g, ' ').slice(0, 80),
        summaryFontSize  : Number(summaryFont.fontSize.toFixed(2)),
        summaryFontFamily: summaryFont.fontFamily,
        detailFontSize   : detailFont ? Number(detailFont.fontSize.toFixed(2)) : null,
        detailFontFamily : detailFont?.fontFamily ?? null,
        scrollTop        : Number(maxScrollTop.toFixed(2)),
        scrollContainer,
        reasons
    }
}

/**
 * @summary Prepares the next collapsed visible `<details>` disclosure for probing. Returns whether its
 * `<summary>` is already inside the viewport and its scrollable ancestors' bounds (`inBounds`), plus those
 * ancestors' current `scrollTop` values so opening out-of-bounds disclosures via DOM click avoids artificial
 * Playwright scroll-into-view.
 * @returns {{inBounds: Boolean, beforeAncestors: Array<{index: Number, scrollTop: Number}>}|null}
 */
function markNextVisibleDisclosure() {
    for (const det of document.querySelectorAll('details')) {
        if (det.open || det.getAttribute('data-geometry-probed') === '1') continue;

        const summary = det.querySelector(':scope > summary');

        if (!summary) continue;

        const style = getComputedStyle(summary),
              rect  = summary.getBoundingClientRect();

        if (style.display === 'none' || style.visibility === 'hidden' || rect.width <= 0 || rect.height <= 0) continue;

        let   inBounds  = rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth;
        const ancestors = [];
        let   ancIndex  = 0;

        for (let p = det.parentElement; p && p !== document.documentElement; p = p.parentElement, ancIndex++) {
            const ps = getComputedStyle(p);

            if ((ps.overflowY === 'auto' || ps.overflowY === 'scroll') && p.scrollHeight > p.clientHeight) {
                const pr = p.getBoundingClientRect();

                if (rect.top < pr.top || rect.bottom > pr.bottom) {
                    inBounds = false
                }

                ancestors.push({index: ancIndex, scrollTop: p.scrollTop})
            }
        }

        det.setAttribute('data-geometry-probe-target', '1');
        return {inBounds, beforeAncestors: ancestors}
    }

    return null
}

/**
 * @summary Counts unprobed eligible `<details>` elements remaining on the page after hitting `maxDisclosures`. Runs in the browser.
 * @param {Object} [input]
 * @param {Boolean} [input.openOnly=false] When `true`, only counts unprobed open `<details[open]>` elements (`--expand` mode).
 * @returns {Number}
 */
export function countRemainingDisclosures({openOnly = false} = {}) {
    let remaining = 0;

    for (const det of document.querySelectorAll('details')) {
        if (det.getAttribute('data-geometry-probed') === '1') continue;

        if (det.open) {
            remaining++;
            continue
        }

        if (openOnly) continue;

        const summary = det.querySelector(':scope > summary');

        if (!summary) continue;

        const style = getComputedStyle(summary),
              rect  = summary.getBoundingClientRect();

        if (style.display === 'none' || style.visibility === 'hidden' || rect.width <= 0 || rect.height <= 0) continue;

        remaining++
    }

    return remaining
}

/**
 * @summary Probes page disclosures (`--expand` selectors or natural `<details>` elements).
 * @param {import('@playwright/test').Page} page
 * @param {Object} [options]
 * @param {String[]} [options.expandSelectors=[]] Optional explicit `--expand` selectors.
 * @param {Number} [options.maxDisclosures=MAX_DISCLOSURES] Maximum `<details>` items to inspect.
 * @param {Number} [options.timeoutMs=10000] Wait timeout for explicit `--expand` selectors.
 * @returns {Promise<Object|'n/a'>}
 */
export async function probeDisclosures(page, {expandSelectors = [], maxDisclosures = MAX_DISCLOSURES, timeoutMs = 10000} = {}) {
    const items           = [],
          unmatchedExpand = [];

    if (expandSelectors.length) {
        const waitMs = Math.min(timeoutMs, 10000);

        for (const selector of expandSelectors) {
            const matches = page.locator(selector);

            await matches.first().waitFor({state: 'visible', timeout: waitMs}).catch(() => {});

            const count   = await matches.count();
            let   clicked = 0;

            for (let i = 0; i < count; i++) {
                const target = matches.nth(i);

                if (await target.isVisible()) {
                    await target.click();
                    await page.waitForTimeout(50);
                    clicked++
                }
            }

            if (clicked === 0) {
                unmatchedExpand.push(selector)
            }
        }
    } else {
        for (let step = 0; step < maxDisclosures; step++) {
            const next = await page.evaluate(markNextVisibleDisclosure);

            if (!next) break;

            if (next.inBounds) {
                await page.locator('details[data-geometry-probe-target="1"] > summary').first().click();
                await page.waitForTimeout(50)
            } else {
                await page.evaluate(() => {
                    document.querySelector('details[data-geometry-probe-target="1"] > summary')?.click()
                })
            }

            const measured = await page.evaluate(measureDisclosureInPage, {
                targetAttr     : 'data-geometry-probe-target',
                beforeAncestors: next.beforeAncestors,
                fontEpsilon    : FONT_EPSILON_PX
            });

            if (measured) items.push(measured)
        }
    }

    // Measure any remaining open <details> (already open in markup or opened by --expand)
    while (items.length < maxDisclosures) {
        const marked = await page.evaluate(() => {
            for (const det of document.querySelectorAll('details[open]')) {
                if (det.getAttribute('data-geometry-probed') === '1') continue;
                det.setAttribute('data-geometry-open-target', '1');
                return true
            }
            return false
        });

        if (!marked) break;

        const measured = await page.evaluate(measureDisclosureInPage, {
            targetAttr : 'data-geometry-open-target',
            fontEpsilon: FONT_EPSILON_PX
        });

        if (measured) items.push(measured)
    }

    const remaining = items.length >= maxDisclosures
        ? await page.evaluate(countRemainingDisclosures, {openOnly: expandSelectors.length > 0})
        : 0;

    await page.evaluate(() => {
        for (const el of document.querySelectorAll('[data-geometry-probed]')) {
            el.removeAttribute('data-geometry-probed')
        }
    });

    if (!items.length && !unmatchedExpand.length && remaining === 0) return 'n/a';

    const status = (items.some(item => item.status === 'fail') || unmatchedExpand.length > 0)
        ? 'fail'
        : (remaining > 0 ? 'incomplete' : 'pass');

    return {
        status,
        truncated: remaining > 0,
        limit    : maxDisclosures,
        remaining,
        ...(unmatchedExpand.length ? {unmatchedExpand} : {}),
        items
    }
}

/**
 * @summary Navigates a Playwright page to `targetUrl`, verifies HTTP status and explicit targets, and returns the evaluated receipt.
 * @param {import('@playwright/test').Page} page
 * @param {Object} options
 * @param {String} options.url Logical URL or tree-relative path recorded in the receipt.
 * @param {String} [options.targetUrl=options.url] Concrete URL passed to `page.goto()`.
 * @param {String|null} [options.header=null] Optional explicit header selector.
 * @param {{width: Number, height: Number}} [options.viewport=DEFAULT_VIEWPORT] Viewport dimensions.
 * @param {String[]} [options.expand=[]] Optional explicit `--expand` click selectors.
 * @param {Number} [options.maxDisclosures=MAX_DISCLOSURES] Maximum `<details>` disclosures inspected per run.
 * @param {Number} [options.settleMs=1500] Wait after page shell readiness before probing.
 * @param {Number} [options.timeoutMs=30000] Navigation and readiness timeout.
 * @param {String} [options.platform=process.platform] Host OS platform recorded in the receipt.
 * @returns {Promise<Object>} JSON report matching the geometry-probe contract.
 */
export async function probePage(page, {
    url,
    targetUrl      = url,
    header         = null,
    viewport       = DEFAULT_VIEWPORT,
    expand         = [],
    maxDisclosures = MAX_DISCLOSURES,
    settleMs       = 1500,
    timeoutMs      = 30000,
    platform       = process.platform
}) {
    const response   = await page.goto(targetUrl, {timeout: timeoutMs}),
          httpStatus = response?.status?.() ?? null;

    if (typeof httpStatus === 'number' && httpStatus >= 400) {
        return evaluateReport({
            url,
            platform,
            viewport,
            httpStatus
        })
    }

    await page.waitForFunction(() => {
        const isNeo = Boolean(
            window.Neo ||
            document.querySelector('script[src*="main.mjs"], script[src*="Neo.mjs"], script[src*="app.mjs"]')
        );

        return isNeo
            ? Boolean(window.Neo && document.querySelector('.neo-viewport, .neo-container'))
            : document.readyState === 'complete'
    }, null, {timeout: timeoutMs});
    await page.waitForTimeout(settleMs);

    const disclosures = await probeDisclosures(page, {
              expandSelectors: expand,
              maxDisclosures,
              timeoutMs
          }),
          headerRatio = await page.evaluate(readHeaderRatio, {
              selectors     : HEADER_SELECTORS,
              headerSelector: header,
              limit         : HEADER_RATIO_LIMIT
          }),
          clippedItems = await page.evaluate(readClippedElements, {epsilon: CLIP_EPSILON_PX});

    return evaluateReport({
        url,
        platform,
        viewport,
        httpStatus,
        headerSelector: header,
        headerRatio,
        disclosures,
        clippedItems
    })
}

/**
 * @summary Runs the geometry probe in headless Chromium against a URL or local built tree.
 * @param {Object} options
 * @param {String} options.url Full URL or tree-relative path when `tree` is set.
 * @param {String} [options.tree] Local built tree root served read-only via `serveTree()`.
 * @param {String} [options.header] Optional explicit header selector.
 * @param {{width: Number, height: Number}} [options.viewport=DEFAULT_VIEWPORT] Viewport dimensions.
 * @param {String[]} [options.expand=[]] Optional `--expand` click selectors.
 * @param {Number} [options.maxDisclosures=MAX_DISCLOSURES] Maximum `<details>` disclosures inspected per run.
 * @param {Number} [options.settleMs=1500] Wait after page shell readiness before probing.
 * @param {Number} [options.timeoutMs=30000] Navigation and readiness timeout.
 * @param {String} [options.platform=process.platform] Host OS platform recorded in the receipt.
 * @returns {Promise<Object>} JSON report matching the geometry-probe contract.
 */
export async function runGeometryProbe({
    url,
    tree,
    header         = null,
    viewport       = DEFAULT_VIEWPORT,
    expand         = [],
    maxDisclosures = MAX_DISCLOSURES,
    settleMs       = 1500,
    timeoutMs      = 30000,
    platform       = process.platform
}) {
    const isHttp = /^https?:\/\//i.test(url);

    if (!isHttp && !tree) {
        throw new Error(`Relative --url "${url}" requires --tree <dir>`)
    }

    let server,
        browser;

    try {
        let targetUrl = url;

        if (tree) {
            const resolved = path.resolve(tree),
                  served   = await serveTree(resolved);

            server = served.server;
            if (!isHttp) {
                targetUrl = `http://127.0.0.1:${served.port}${url.startsWith('/') ? url : '/' + url}`
            }
        }

        browser = await chromium.launch({headless: true});

        const context = await browser.newContext({userAgent: RELEASED_USER_AGENT, viewport}),
              page    = await context.newPage();

        try {
            return await probePage(page, {
                url,
                targetUrl,
                header,
                viewport,
                expand,
                maxDisclosures,
                settleMs,
                timeoutMs,
                platform
            })
        } finally {
            await context.close()
        }
    } finally {
        await browser?.close();
        server?.close()
    }
}

/**
 * @summary CLI entry point: parses arguments, executes `runGeometryProbe()`, prints JSON, and sets exit code.
 * @param {String[]} [argv=process.argv]
 * @returns {Promise<Object>}
 */
export async function main(argv = process.argv) {
    const program = new Command();

    program
        .name('geometry-probe')
        .requiredOption('--url <page>', 'URL or tree-relative path to inspect')
        .option('--tree <dir>', 'serve a local built tree on loopback via serveTree()')
        .option('--header <selector>', 'explicit page header selector (default: auto-detect)')
        .option('--viewport <w>x<h>', 'viewport dimensions', `${DEFAULT_VIEWPORT.width}x${DEFAULT_VIEWPORT.height}`)
        .option('--expand <selector>', 'selector to click before probing (repeatable)', (value, list) => [...list, value], [])
        .option('--max-disclosures <n>', 'maximum disclosures inspected before flagging incomplete coverage', String(MAX_DISCLOSURES))
        .option('--settle-ms <n>', 'wait after initial render before probing', '1500')
        .option('--timeout-ms <n>', 'navigation and readiness timeout', '30000')
        .parse(argv);

    const opts   = program.opts(),
          report = await runGeometryProbe({
              url           : opts.url,
              tree          : opts.tree,
              header        : opts.header || null,
              viewport      : parseViewport(opts.viewport),
              expand        : opts.expand,
              maxDisclosures: Number(opts.maxDisclosures),
              settleMs      : Number(opts.settleMs),
              timeoutMs     : Number(opts.timeoutMs)
          });

    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.passed ? 0 : 1;
    return report
}

if (isEntryModule(import.meta.url)) {
    main().catch(error => {
        console.error(error?.message || error);
        process.exit(1)
    })
}
