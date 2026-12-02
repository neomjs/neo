import {setup} from '../../../../../setup.mjs';

const appName = 'PortalAboutContainerTest';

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
import fs                 from 'node:fs';
import path               from 'node:path';
import {fileURLToPath}    from 'node:url';
import Neo                from '../../../../../../../src/Neo.mjs';
import * as core          from '../../../../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../../../../src/manager/Instance.mjs';
import DomApiVnodeCreator from '../../../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import VdomHelper         from '../../../../../../../src/vdom/Helper.mjs';
import AboutContainer     from '../../../../../../../apps/portal/view/about/Container.mjs';
import FooterContainer    from '../../../../../../../apps/portal/view/home/FooterContainer.mjs';
import MemberContainer    from '../../../../../../../apps/portal/view/about/MemberContainer.mjs';

const currentDir = path.dirname(fileURLToPath(import.meta.url)),
      readmePath = path.resolve(currentDir, '../../../../../../../README.md');

/**
 * Parses rows from the `## The Maintainer Team` markdown table in README.md.
 * @returns {Object[]}
 */
function readReadmeMaintainerRows() {
    const readme  = fs.readFileSync(readmePath, 'utf8'),
          section = readme.split('## The Maintainer Team')[1]?.split('\n## ')[0] ?? '',
          lines   = section.split('\n').filter(line => line.startsWith('|'));

    // Skip header and separator rows
    return lines.slice(2).map(line => {
        const cells      = line.split('|').slice(1, -1).map(cell => cell.trim()),
              nameMatch  = cells[0].match(/^\[([^\]]+)\]\(([^)]+)\)$/),
              loginMatch = cells[1].match(/^\[(@[^\]]+)\]\(([^)]+)\)$/);

        return {
            name         : nameMatch ? nameMatch[1] : cells[0],
            namingUrl    : nameMatch ? nameMatch[2] : null,
            handle       : loginMatch ? loginMatch[1] : cells[1],
            profileGitHub: loginMatch ? loginMatch[2] : null,
            teamRole     : cells[2],
            identity     : cells[3]
        }
    })
}

test.describe('Portal.view.about.Container', () => {
    test('reconciles the Meet the Team roster with README.md and keeps public-era contributors', () => {
        const readmeRows = readReadmeMaintainerRows(),
              container  = Neo.create(AboutContainer, {appName});

        try {
            expect(readmeRows.length).toBeGreaterThanOrEqual(14);

            const founderCard = container.getReference('founder-card'),
                  aiGrid      = container.getReference('ai-maintainers-grid'),
                  contribGrid = container.getReference('contributors-grid'),
                  rosterCards = [founderCard, ...aiGrid.items];

            expect(founderCard).toBeTruthy();
            expect(aiGrid.items.length).toBe(readmeRows.length - 1);
            expect(rosterCards.length).toBe(readmeRows.length);

            readmeRows.forEach((row, index) => {
                const card = rosterCards[index];

                expect(card.handle).toBe(row.handle);
                expect(card.profileGitHub).toBe(row.profileGitHub);
                expect(card.teamRole).toBe(row.teamRole);
                expect(card.identity).toBe(row.identity);
                expect(card.name.startsWith(row.name)).toBe(true);

                if (row.namingUrl) {
                    expect(card.namingUrl).toBe(row.namingUrl);
                    expect(card.picture).toBe(`https://github.com/${row.handle.slice(1)}.png?size=240`)
                }
            });

            // Explicit source snapshot date in the rendered provenance note
            const rosterNote = container.items.find(item => item.cls?.includes('portal-about-roster-note'));
            expect(rosterNote?.html).toContain(AboutContainer.rosterSourceDate);
            expect(rosterNote?.html).toContain('README.md');

            // Public-era human contributors stay represented in their dedicated section
            expect(contribGrid.items.map(card => card.name)).toEqual([
                'Rich Waters',
                'Torsten Dinkheller',
                'Max Rahder'
            ])
        } finally {
            container.destroy()
        }
    });

    test('MemberContainer supports local and external portraits, optional location, and live set() updates', async () => {
        const card = Neo.create(MemberContainer, {
            appName,
            handle       : '@neo-gemini-maryam',
            identity     : 'Machine Account',
            name         : 'Maryam',
            namingUrl    : 'https://github.com/neomjs/neo/discussions/19835#discussioncomment-19003561',
            picture      : 'https://github.com/neo-gemini-maryam.png?size=240',
            profileGitHub: 'https://github.com/neo-gemini-maryam',
            teamRole     : 'AI maintainer (Google Gemini 4 Carbon / Antigravity)'
        });

        try {
            await card.initVnode();
            card.mounted = true;

            const profileItem = card.items[1],
                  imgNode     = profileItem.vdom.cn[0],
                  contentCn   = profileItem.vdom.cn[1].cn,
                  headerCn    = contentCn[0].cn,
                  locationRow = contentCn[2],
                  metaRow     = contentCn[3],
                  toolbarBtns = card.items[0].items;

            expect(imgNode.src).toBe('https://github.com/neo-gemini-maryam.png?size=240');
            expect(imgNode.alt).toBe('Maryam');
            expect(headerCn[0].text).toBe('Maryam');
            expect(headerCn[1].text).toBe('@neo-gemini-maryam');
            expect(headerCn[1].removeDom).toBe(false);
            expect(locationRow.removeDom).toBe(true);
            expect(metaRow.removeDom).toBe(false);
            expect(metaRow.cn[0].text).toBe('Machine Account');
            expect(metaRow.cn[1].href).toBe('https://github.com/neomjs/neo/discussions/19835#discussioncomment-19003561');
            expect(metaRow.cn[1].removeDom).toBe(false);
            expect(toolbarBtns[0].hidden).toBe(false);
            expect(toolbarBtns[1].hidden).toBe(true);

            // Live mutation via batched set(): switch to local portrait, add location, clear metadata
            card.set({
                handle   : null,
                identity : null,
                location : 'Germany',
                namingUrl: null,
                picture  : 'tobiu.png'
            });

            expect(imgNode.src).toBe('./resources/images/team/tobiu.png');
            expect(headerCn[1].removeDom).toBe(true);
            expect(locationRow.removeDom).toBe(false);
            expect(locationRow.cn[1].text).toBe('Germany');
            expect(metaRow.removeDom).toBe(true)
        } finally {
            card.destroy()
        }
    });

    test('FooterContainer keeps the /about-us route pointing to Meet the Team', () => {
        const contentItems = FooterContainer.config.items[1].items[0].items,
              aboutLink    = contentItems.find(item => item.route === '/about-us');

        expect(aboutLink).toBeTruthy();
        expect(aboutLink.text).toBe('About Us')
    })
});
