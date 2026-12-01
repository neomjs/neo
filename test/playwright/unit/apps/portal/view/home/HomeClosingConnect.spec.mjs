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

    test('ServicesContainer.resolveTargetSection resolves maintainers targets and returns null for bare services', () => {
        expect(ServicesContainer.resolveTargetSection({hashString: '/services', fragment: 'maintainers'})).toBe('maintainers');
        expect(ServicesContainer.resolveTargetSection({hashString: '/services/maintainers'})).toBe('maintainers');
        expect(ServicesContainer.resolveTargetSection({hashString: '/services', query: {section: 'maintainers'}})).toBe('maintainers');
        expect(ServicesContainer.resolveTargetSection({hashString: '/services'}, {section: 'maintainers'})).toBe('maintainers');
        expect(ServicesContainer.resolveTargetSection({hashString: '/services'})).toBeNull()
    })
});
