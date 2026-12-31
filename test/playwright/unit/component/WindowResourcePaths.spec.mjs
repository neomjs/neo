import {setup} from '../../setup.mjs';

setup({appConfig: {appName: 'WindowResourceTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Circle         from '../../../../src/component/Circle.mjs';
import Gallery        from '../../../../src/component/Gallery.mjs';
import Helix          from '../../../../src/component/Helix.mjs';

const assets = ['images/circle/flip.png', 'images/circle/pencil.png', 'images/circle/trash.png'],
      first  = '../resources/',
      second = '../../../resources/';

test.describe('Window-relative component images', () => {
    let windowConfigs, domEvents, xhr;

    test.beforeEach(() => {
        windowConfigs = Neo.windowConfigs;
        domEvents     = Neo.main?.DomEvents;
        xhr           = Neo.Xhr;
        Neo.windowConfigs = {...windowConfigs, first: {resourcesPath: first}, second: {resourcesPath: second}};
        Neo.main ||= {};
        Neo.main.DomEvents = {registerPreventDefaultTargets() {}};
        Neo.Xhr = {promiseJson: () => new Promise(() => {})}
    });

    test.afterEach(() => {
        Neo.windowConfigs = windowConfigs;
        domEvents === undefined ? delete Neo.main.DomEvents : (Neo.main.DomEvents = domEvents);
        Neo.Xhr           = xhr
    });

    for (const custom of [false, true]) {
        test(`Circle keeps painted icons and items correct on a round trip (custom: ${custom})`, () => {
            const circle = Neo.create(Circle, {windowId: 'first', draggable: false,
                ...(custom && {backsideIconPath: first + 'images/circle/', itemImagePath: '/portraits/'})});

            try {
                circle.store.items = [{id: 21, image: 'a.png'}, {id: 22, image: 'b.png'}];
                circle.createItems(0, true);

                const icons = circle.getBackEl().cn.filter(node => node.tag === 'img'),
                      items = circle.getFrontEl().cn.slice(2).map(node => node.cn[0]);

                for (const [id, root] of [['first', first], ['second', second], ['first', first]]) {
                    circle.windowId = id;
                    expect(icons.map(img => img.src)).toEqual(assets.map(asset => (custom ? first : root) + asset));
                    expect(items.map(img => img.src)).toEqual(['a.png', 'b.png'].map(file => (custom ? '/portraits/' : root + 'examples/') + file))
                }
            } finally {
                circle.destroy()
            }
        })
    }

    for (const [name, View] of [['Gallery', Gallery], ['Helix', Helix]]) {
        test(`${name} updates already painted record images on a round trip`, () => {
            const view = Neo.create(View, {windowId: 'first'});

            try {
                const record = {id: 1, image: 'a.png'};
                const item   = view.createItem(view.itemTpl, record, 0);
                view.getItemsRoot().cn = [item];

                const image = name === 'Gallery' ? item.cn[0].cn[0] : item.cn[0];
                for (const [id, root] of [['first', first], ['second', second], ['first', first]]) {
                    view.windowId = id;
                    expect(image.src).toBe(root + 'examples/a.png')
                }
            } finally {
                view.destroy()
            }
        })
    }

    test('Helix leaves an explicit image source alone, even if it matches the first default', () => {
        const source = first + 'examples/',
              helix  = Neo.create(Helix, {windowId: 'first', imageSource: source});

        try {
            helix.windowId = 'second';
            expect(helix.imageSource).toBe(source)
        } finally {
            helix.destroy()
        }
    })
});
