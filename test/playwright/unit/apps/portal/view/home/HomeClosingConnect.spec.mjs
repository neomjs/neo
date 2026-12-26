import {setup} from '../../../../../setup.mjs';

const appName = 'PortalHomeClosingConnectTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../../../src/Neo.mjs';
import * as core          from '../../../../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../../../../src/manager/Instance.mjs';
import DomApiVnodeCreator from '../../../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import VdomHelper         from '../../../../../../../src/vdom/Helper.mjs';
import AiToolchain        from '../../../../../../../apps/portal/view/home/parts/AiToolchain.mjs';
import Features           from '../../../../../../../apps/portal/view/home/parts/Features.mjs';
import ServicesContainer  from '../../../../../../../apps/portal/view/services/Container.mjs';

/**
 * Collects all text leaves across a Neo VDOM subtree (expanding child component references) in document order.
 * @param {Object|null} node
 * @param {String[]} [bucket=[]]
 * @returns {String[]}
 */
function collectVdomText(node, bucket=[]) {
    if (!node) {
        return bucket
    }

    if (node.componentId) {
        return collectVdomText(InstanceManager.get(node.componentId)?.vdom, bucket)
    }

    if (typeof node.text === 'string' && node.text.trim()) {
        bucket.push(node.text.trim())
    }

    if (Array.isArray(node.cn)) {
        for (const child of node.cn) {
            collectVdomText(child, bucket)
        }
    }

    return bucket
}

test.describe('Portal Home closing Connect invitation & Features copy', () => {
    test('Features Multi-Window Orchestration card uses current copy without legacy phrases', async () => {
        const view = Neo.create(Features, {appName});

        try {
            await view.initVnode();

            const multiWindowCard = view.items.find(item => item.header === 'Multi-Window Orchestration');

            expect(multiWindowCard).toBeTruthy();

            const copy = collectVdomText(multiWindowCard.vdom).join(' ');

            expect(copy).toContain('Built for multi-screen web apps, detachable workspaces, and live agent inspection.');
            expect(copy).not.toContain('Trading Platforms');
            expect(copy).not.toContain('Control Rooms')
        } finally {
            view.destroy()
        }
    });

    test('AiToolchain mounts closing-connect-cta before FooterContainer and resolves routerMode hrefs', async () => {
        const
            originalRouterMode    = Neo.config.routerMode,
            originalWindowConfigs = Neo.windowConfigs;

        Neo.config.routerMode = 'hash';
        Neo.windowConfigs     = {
            ...(originalWindowConfigs || {}),
            'pathname-win': {...Neo.config, routerMode: 'pathname'},
            'hash-win'    : {...Neo.config, routerMode: 'hash'}
        };

        expect(AiToolchain.resolveMaintainersRouteHref('hash-win')).toBe('#/services/maintainers');
        expect(AiToolchain.resolveMaintainersRouteHref('pathname-win')).toBe('/services#maintainers');

        const view = Neo.create(AiToolchain, {appName});

        try {
            await view.initVnode();

            const
                wrapper       = view.items[0],
                footer        = view.items[1],
                wrapperItems  = wrapper.items,
                cardContainer = wrapperItems[1],
                cta           = view.getItem('closing-connect-cta');

            expect(cta).toBeTruthy();
            expect(wrapperItems.indexOf(cta)).toBeGreaterThan(wrapperItems.indexOf(cardContainer));
            expect(view.items.indexOf(footer)).toBeGreaterThan(view.items.indexOf(wrapper));

            const
                copySpan = cta.vdom.cn[0],
                linkNode = cta.vdom.cn[1];

            expect(copySpan.text).toContain('Evaluating Neo.mjs for a product or an engineering team?');
            expect(linkNode.cn[0].text).toBe('Talk to the maintainers');
            expect(linkNode.href).toBe('#/services/maintainers');

            view.windowId = 'pathname-win';
            expect(linkNode.href).toBe('/services#maintainers');

            view.windowId = 'hash-win';
            expect(linkNode.href).toBe('#/services/maintainers')
        } finally {
            Neo.config.routerMode = originalRouterMode;
            Neo.windowConfigs     = originalWindowConfigs;
            view.destroy()
        }
    });

    test('AiToolchain Brain cards link to first-party neomjs.com /learn/agentos routes in both routerModes', async () => {
        const
            originalRouterMode    = Neo.config.routerMode,
            originalWindowConfigs = Neo.windowConfigs;

        Neo.config.routerMode = 'hash';
        Neo.windowConfigs     = {
            ...(originalWindowConfigs || {}),
            'pathname-win': {...Neo.config, routerMode: 'pathname'},
            'hash-win'    : {...Neo.config, routerMode: 'hash'}
        };

        const view = Neo.create(AiToolchain, {appName});

        try {
            await view.initVnode();

            const cards = view.items[0].items[1].items;

            expect(cards.map(card => card.header)).toEqual([
                'Neural Link',
                'Active Hybrid GraphRAG',
                'Dream Pipeline',
                'The Night Shift',
                'Self-Healing',
                'The Cross-Family Institution'
            ]);

            const slugs = ['NeuralLink', 'MemoryCore', 'DreamPipeline', 'SwarmIntelligence', 'SelfHealing', 'FlatPeerInstitution'];

            for (const windowId of ['hash-win', 'pathname-win']) {
                view.windowId = windowId;

                cards.forEach((card, index) => {
                    const href = card.vdom.href;

                    expect(href).not.toContain('github.com');
                    expect(href).toContain(`/learn/agentos/${slugs[index]}`);
                    expect(href).not.toMatch(/\.md$/)
                })
            }

            // The five federated guides are not in the engine's learn/ tree: they must stay canonical absolute URLs
            cards.slice(1).forEach((card, index) => {
                expect(card.vdom.href).toBe(`https://neomjs.com/learn/agentos/${slugs[index + 1]}`);
                expect(card.vdom.target).toBe('_blank')
            })
        } finally {
            Neo.config.routerMode = originalRouterMode;
            Neo.windowConfigs     = originalWindowConfigs;
            view.destroy()
        }
    });

    test('ServicesContainer.resolveTargetSection resolves maintainers targets and returns null for bare services', () => {
        expect(ServicesContainer.resolveTargetSection({hashString: '/services', fragment: 'maintainers'})).toBe('maintainers');
        expect(ServicesContainer.resolveTargetSection({hashString: '/services/maintainers'})).toBe('maintainers');
        expect(ServicesContainer.resolveTargetSection({hashString: '/services', query: {section: 'maintainers'}})).toBe('maintainers');
        expect(ServicesContainer.resolveTargetSection({hashString: '/services'}, {section: 'maintainers'})).toBe('maintainers');
        expect(ServicesContainer.resolveTargetSection({hashString: '/services'})).toBeNull()
    });

    test('ServicesContainer synchronizes scroller on window-scoped /services fragmentChange and unregisters on destroy', () => {
        const
            listeners      = [],
            originalWorker = Neo.currentWorker,
            synced         = [];

        Neo.currentWorker = {
            ...(originalWorker || {}),
            insertThemeFiles() {},
            on(event, fn, scope) {
                listeners.push({event, fn, scope})
            },
            un(event, fn, scope) {
                const idx = listeners.findIndex(item => item.event === event && item.fn === fn && item.scope === scope);
                if (idx !== -1) {
                    listeners.splice(idx, 1)
                }
            }
        };

        const view = Neo.create(ServicesContainer, {appName, windowId: 7});

        try {
            view.mounted = true;
            view.syncRouteSection = data => synced.push(data);

            const fragmentListeners = () => listeners.filter(item => item.event === 'fragmentChange');

            expect(fragmentListeners().length).toBe(1);

            const emit = payload => fragmentListeners().forEach(({fn, scope}) => fn.call(scope, payload));

            // Other window and other route must be ignored
            emit({hashString: '/services', fragment: 'maintainers', windowId: 99});
            emit({hashString: '/learn',    fragment: 'maintainers', windowId: 7});
            expect(synced).toEqual([]);

            // Matching window on /services syncs both adding and clearing #maintainers
            emit({hashString: '/services', fragment: 'maintainers', windowId: 7});
            emit({hashString: '/services', windowId: 7});
            expect(synced).toEqual([
                {hashString: '/services', fragment: 'maintainers', windowId: 7},
                {hashString: '/services', windowId: 7}
            ]);

            view.destroy();
            expect(fragmentListeners().length).toBe(0)
        } finally {
            if (!view.isDestroyed) {
                view.destroy()
            }
            Neo.currentWorker = originalWorker
        }
    })
});
