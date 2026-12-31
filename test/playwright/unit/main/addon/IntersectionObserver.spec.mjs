import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'MainIntersectionObserverTest'}, mockMain: false});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';

/**
 * @summary Creates a heading whose live position can change after the observer sampled it.
 * @param {String} recordId
 * @param {String} tagName
 * @param {Number} top
 * @param {Number} [height=30]
 * @returns {Object}
 */
function createHeading(recordId, tagName, top, height=30) {
    return {
        dataset: {recordId},
        id     : `heading-${recordId}`,
        tagName,
        top,
        getBoundingClientRect() {
            return new DOMRect(0, this.top, 260, height)
        }
    }
}

test('content sections follow live heading positions when observer entries arrive out of document order', async () => {
    const originalDocument  = globalThis.document,
          originalWindow    = globalThis.window,
          originalDomAccess = Neo.main.DomAccess,
          originalDomEvents = Neo.main.DomEvents,
          earlierHeading    = createHeading('4', 'H3', -240),
          routeHeading      = createHeading('6', 'H2', 58.5),
          hiddenHeading     = createHeading('7', 'H3', 59, 0),
          nextHeading       = createHeading('8', 'H2', 260),
          headings          = [earlierHeading, routeHeading, hiddenHeading, nextHeading],
          selectors         = [],
          article           = {querySelectorAll: selector => {
              selectors.push(selector);
              return headings
          }},
          documentRef       = new EventTarget(),
          messages          = [],
          addon             = {sendMessage: message => messages.push(message)},
          root              = {
              contains             : node => node === article,
              getBoundingClientRect: () => new DOMRect(0, 58, 800, 650)
          },
          observer          = {root, rootId: 'learn-content', selector: '#learn-content h2, #learn-content h3'};

    documentRef.getElementById = id => id === observer.rootId ? article : null;
    globalThis.document = documentRef;
    globalThis.window   = new EventTarget();
    delete Neo.main.DomAccess;
    if (originalDomEvents?.className !== 'Neo.main.DomEvents') delete Neo.main.DomEvents;

    try {
        const {default: IntersectionObserverAddon} = await import('../../../../../src/main/addon/IntersectionObserver.mjs'),
              {findActiveContentSection}           = IntersectionObserverAddon.prototype;

        findActiveContentSection.call(addon, [
            {target: routeHeading, isIntersecting: true},
            {target: earlierHeading, isIntersecting: false}
        ], observer);

        expect(messages.map(({data}) => data.recordId)).toEqual(['6']);

        for (const heading of headings) {
            heading.top -= 202
        }

        findActiveContentSection.call(addon, [{target: routeHeading, isIntersecting: false}], observer);

        expect(messages.map(({data}) => data.recordId)).toEqual(['6', '8']);
        expect(selectors).toEqual([observer.selector, observer.selector])
    } finally {
        originalDocument  === undefined ? delete globalThis.document : globalThis.document = originalDocument;
        originalWindow    === undefined ? delete globalThis.window : globalThis.window = originalWindow;
        originalDomAccess === undefined ? delete Neo.main.DomAccess : Neo.main.DomAccess = originalDomAccess;
        originalDomEvents === undefined ? delete Neo.main.DomEvents : Neo.main.DomEvents = originalDomEvents
    }
});

test('scrollend reports sections only while a registered observer has a selector', async () => {
    const originalDocument  = globalThis.document,
          originalObserver  = globalThis.IntersectionObserver,
          originalWindow    = globalThis.window,
          originalDomAccess = Neo.main.DomAccess,
          originalDomEvents = Neo.main.DomEvents,
          id                = 'article',
          article           = {querySelectorAll: selector => {
              // Mirrors the DOM, which rejects an empty selector.
              if (!selector) throw new SyntaxError('The provided selector is empty');
              return [createHeading('1', 'H2', 0)]
          }},
          createRoot        = () => Object.assign(new EventTarget(), {
              contains             : node => node === article,
              getBoundingClientRect: () => new DOMRect(0, 0, 800, 650)
          }),
          roots             = {'#first': createRoot(), '#second': createRoot()},
          documentRef       = new EventTarget(),
          messages          = [];

    documentRef.getElementById   = () => article;
    documentRef.querySelector    = selector => roots[selector];
    documentRef.querySelectorAll = selector => article.querySelectorAll(selector);

    globalThis.document             = documentRef;
    globalThis.window               = new EventTarget();
    globalThis.IntersectionObserver = class {
        constructor(callback, {root}) {
            this.root = root
        }
        disconnect() {}
        observe() {}
    };
    delete Neo.main.DomAccess;
    if (originalDomEvents?.className !== 'Neo.main.DomEvents') delete Neo.main.DomEvents;

    try {
        const {default: {prototype}} = await import('../../../../../src/main/addon/IntersectionObserver.mjs'),
              addon                  = Object.assign(Object.create(prototype), {
                  map         : {},
                  observeCache: {},
                  sendMessage : message => messages.push(message)
              }),
              register               = root => addon.register({callback: 'findActiveContentSection', id, root}),
              countReports           = root => {
                  messages.length = 0;
                  roots[root].dispatchEvent(new Event('scrollend'));
                  return messages.length
              };

        register('#first');
        expect(countReports('#first')).toBe(0);

        addon.observe({id, observe: ['h2']});
        expect(countReports('#first')).toBe(1);

        for (const observe of [[], '', undefined]) {
            addon.observe({id, observe: ['h2']});
            expect(addon.observe({id, observe})).toEqual({cached: false, countTargets: 0});
            expect(countReports('#first')).toBe(0);
            // A queued observer callback can still arrive after the selector was cleared.
            expect(() => addon.findActiveContentSection([], addon.map[id])).not.toThrow()
        }

        addon.observe({id, observe: ['h2']});
        register('#second');
        addon.observe({id, observe: ['h2']});
        expect(countReports('#first')).toBe(0);
        expect(countReports('#second')).toBe(1);

        addon.disconnect({id});
        expect(countReports('#second')).toBe(0);
        expect(addon.map).toEqual({})
    } finally {
        originalDocument  === undefined ? delete globalThis.document : globalThis.document = originalDocument;
        originalObserver  === undefined ? delete globalThis.IntersectionObserver : globalThis.IntersectionObserver = originalObserver;
        originalWindow    === undefined ? delete globalThis.window : globalThis.window = originalWindow;
        originalDomAccess === undefined ? delete Neo.main.DomAccess : Neo.main.DomAccess = originalDomAccess;
        originalDomEvents === undefined ? delete Neo.main.DomEvents : Neo.main.DomEvents = originalDomEvents
    }
});

test('isMostInView reports targets filling most of the viewport even when taller than it', async () => {
    const originalDocument  = globalThis.document,
          originalWindow    = globalThis.window,
          originalDomAccess = Neo.main.DomAccess,
          originalDomEvents = Neo.main.DomEvents,
          messages          = [],
          addon             = {sendMessage: message => messages.push(message)},
          observer          = {rootId: 'home-main'},
          makeTarget        = id => ({id, dataset: {}, parentElement: null});

    globalThis.document = new EventTarget();
    globalThis.window   = new EventTarget();
    if (originalDomAccess?.className !== 'Neo.main.DomAccess') delete Neo.main.DomAccess;
    if (originalDomEvents?.className !== 'Neo.main.DomEvents') delete Neo.main.DomEvents;

    try {
        const {default: IntersectionObserverAddon} = await import('../../../../../src/main/addon/IntersectionObserver.mjs'),
              {isMostInView}                       = IntersectionObserverAddon.prototype;

        isMostInView.call(addon, [
            // Sideways phone (330px tall) with a 920px tall section: 36% of section, 60% of root -> triggers
            {target: makeTarget('tall-in-view'), isIntersecting: true, intersectionRatio: 0.215, rootBounds: {height: 330}, intersectionRect: {height: 198}},
            // Sideways phone with < 60% of root -> ignored
            {target: makeTarget('tall-partial'), isIntersecting: true, intersectionRatio: 0.18, rootBounds: {height: 330}, intersectionRect: {height: 165}},
            // Short section on desktop (800px tall): >= 60% of itself -> triggers
            {target: makeTarget('short-in-view'), isIntersecting: true, intersectionRatio: 0.6, rootBounds: {height: 800}, intersectionRect: {height: 120}},
            // Short section below 60% -> ignored
            {target: makeTarget('short-partial'), isIntersecting: true, intersectionRatio: 0.5, rootBounds: {height: 800}, intersectionRect: {height: 100}},
            // Not intersecting -> ignored
            {target: makeTarget('hidden'), isIntersecting: false, intersectionRatio: 1, rootBounds: {height: 330}, intersectionRect: {height: 330}}
        ], observer);

        expect(messages.map(m => m.targetId)).toEqual(['tall-in-view', 'short-in-view'])
    } finally {
        originalDocument  === undefined ? delete globalThis.document : globalThis.document = originalDocument;
        originalWindow    === undefined ? delete globalThis.window   : globalThis.window   = originalWindow;
        originalDomAccess === undefined ? delete Neo.main.DomAccess  : Neo.main.DomAccess  = originalDomAccess;
        originalDomEvents === undefined ? delete Neo.main.DomEvents  : Neo.main.DomEvents  = originalDomEvents
    }
});
