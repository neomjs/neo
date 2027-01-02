import {setup} from '../../../setup.mjs';

const appName = 'MarkdownImagePolicyTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import DomApiVnodeCreator from '../../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import VdomHelper         from '../../../../../src/vdom/Helper.mjs';
import Catalog            from '../../../../../src/localization/Catalog.mjs';
import deCatalog          from '../../../../../src/localization/catalogs/de.mjs';
import esCatalog          from '../../../../../src/localization/catalogs/es.mjs';
import frCatalog          from '../../../../../src/localization/catalogs/fr.mjs';
import LocaleProvider     from '../../../../../src/localization/Provider.mjs';
import MarkdownComponent  from '../../../../../src/component/markdown/Component.mjs';
import MarkdownParser     from '../../../../../src/component/markdown/Parser.mjs';

class CustomPolicyMarkdown extends MarkdownComponent {
    static config = {
        className: 'Test.Unit.Markdown.CustomPolicyMarkdown'
    }

    resolveImage(address) {
        if (address === 'https://partner.example/chart.png') {
            return {allowed: true, url: address}
        }

        if (address === 'https://gated.example/photo.png') {
            return {allowed: false, url: address}
        }

        return super.resolveImage(address)
    }
}

Neo.setupClass(CustomPolicyMarkdown);

const findNodes = (nodes, predicate, out = []) => {
    (Array.isArray(nodes) ? nodes : [nodes]).forEach(node => {
        if (!node || typeof node !== 'object') {
            return
        }

        if (predicate(node)) {
            out.push(node)
        }

        if (Array.isArray(node.cn)) {
            findNodes(node.cn, predicate, out)
        }
    });

    return out
};

const textOf = nodes => (Array.isArray(nodes) ? nodes : [nodes]).map(node =>
    node?.vtype === 'text' ? node.text : textOf(node?.cn ?? [])
).join('');

test.describe('Neo.component.markdown.Component — image origin policy & click-to-load', () => {
    let owned = [],
        originalWindowConfigs,
        originalConfigUrl;

    const track = instance => {
        owned.push(instance);
        return instance
    };

    test.beforeEach(() => {
        originalWindowConfigs = Neo.windowConfigs;
        originalConfigUrl     = Neo.config.url;
        Catalog.registerEngineCatalog('de', deCatalog);
        Catalog.registerEngineCatalog('es', esCatalog);
        Catalog.registerEngineCatalog('fr', frCatalog)
    });

    test.afterEach(() => {
        while (owned.length > 0) {
            const inst = owned.pop();

            if (inst && !inst.isDestroyed) {
                inst.destroy()
            }
        }

        Neo.windowConfigs = originalWindowConfigs;
        Neo.config.url    = originalConfigUrl;
        Catalog.clearEngineCatalogs()
    });

    test('Parser stays pure and leaves images as text without resolveImage; rebuildBlock preserves sibling identity', () => {
        const plainParser  = new MarkdownParser({idPrefix: 'plain'}),
              [plainBlock] = plainParser.update('![alt](https://example.com/pic.png)\n\n');

        expect(findNodes(plainBlock, n => n.tag === 'img')).toEqual([]);
        expect(findNodes(plainBlock, n => n.tag === 'button')).toEqual([]);
        expect(textOf(plainBlock)).toBe('![alt](https://example.com/pic.png)');

        let   allowTarget = false;
        const parser      = new MarkdownParser({
            idPrefix    : 'rebuild',
            resolveImage: url => ({allowed: allowTarget, url})
        });

        const initial                              = parser.update('Intro text.\n\n![Chart](https://cdn.example.com/a.png)\n\nOutro text.\n\n');
        const [introRef, imgBlockBefore, outroRef] = initial;

        expect(findNodes(imgBlockBefore, n => n.tag === 'img')).toEqual([]);
        expect(findNodes(imgBlockBefore, n => n.cls?.includes('neo-md-image-load'))).toHaveLength(1);

        allowTarget = true;
        const rebuilt = parser.rebuildBlock(imgBlockBefore.id);

        // Sibling settled blocks stay strictly reference-identical; target block keeps its id
        expect(rebuilt[0]).toBe(introRef);
        expect(rebuilt[2]).toBe(outroRef);
        expect(rebuilt[1].id).toBe(imgBlockBefore.id);
        expect(findNodes(rebuilt[1], n => n.tag === 'img')).toHaveLength(1)
    });

    test('AC-2: self resolves against url.href while relative URLs use url.base; cross-host, backslash, userinfo, and look-alike hosts fail', () => {
        Neo.windowConfigs = {
            'win-app': {
                url: {
                    base: 'https://app.example/chat/',
                    href: 'https://app.example/chat/index.html'
                }
            },
            'win-base-override': {
                url: {
                    base: 'https://other-cdn.example/assets/',
                    href: 'https://app.example/chat/index.html'
                }
            }
        };

        const cmp = track(Neo.create(MarkdownComponent, {
            appName,
            imageOrigins: ['self', 'https://cdn.example.com'],
            virtualize  : false,
            windowId    : 'win-app'
        }));

        // Relative and same-host protocol-relative pass 'self'
        expect(cmp.resolveImage('./pic.png')).toEqual({allowed: true, url: 'https://app.example/chat/pic.png'});
        expect(cmp.resolveImage('/img/logo.png')).toEqual({allowed: true, url: 'https://app.example/img/logo.png'});
        expect(cmp.resolveImage('//app.example/x.png')).toEqual({allowed: true, url: 'https://app.example/x.png'});
        expect(cmp.resolveImage('https://cdn.example.com/chart.png')).toEqual({allowed: true, url: 'https://cdn.example.com/chart.png'});

        // Cross-host //, /\, \\ resolve to attacker origin and are blocked (never pass 'self')
        expect(cmp.resolveImage('//attacker.example/x.png')).toEqual({allowed: false, url: 'https://attacker.example/x.png'});
        expect(cmp.resolveImage('/\\attacker.example/x.png')).toEqual({allowed: false, url: 'https://attacker.example/x.png'});
        expect(cmp.resolveImage('\\\\attacker.example/x.png')).toEqual({allowed: false, url: 'https://attacker.example/x.png'});

        // Look-alike host, different port, and scheme downgrade are blocked
        expect(cmp.resolveImage('https://cdn.example.com.evil.test/x.png')).toEqual({allowed: false, url: 'https://cdn.example.com.evil.test/x.png'});
        expect(cmp.resolveImage('https://cdn.example.com:8443/x.png')).toEqual({allowed: false, url: 'https://cdn.example.com:8443/x.png'});
        expect(cmp.resolveImage('http://cdn.example.com/x.png')).toEqual({allowed: false, url: 'http://cdn.example.com/x.png'});

        // Userinfo is refused completely (even on self or listed origin)
        expect(cmp.resolveImage('https://user@app.example/x.png')).toEqual({allowed: false, url: null});
        expect(cmp.resolveImage('https://user:pass@cdn.example.com/x.png')).toEqual({allowed: false, url: null});

        // <base href> pointing to another origin does NOT widen 'self'
        const baseCmp = track(Neo.create(MarkdownComponent, {
            appName,
            virtualize: false,
            windowId  : 'win-base-override'
        }));

        expect(baseCmp.resolveImage('pic.png')).toEqual({allowed: false, url: 'https://other-cdn.example/assets/pic.png'});

        // With no page address, 'self' matches nothing and relative paths stay refused
        Neo.windowConfigs = {};
        Neo.config.url    = undefined;

        const noPageCmp = track(Neo.create(MarkdownComponent, {
            appName,
            virtualize: false
        }));

        expect(noPageCmp.resolveImage('./pic.png')).toEqual({allowed: false, url: null});
        expect(noPageCmp.resolveImage('https://app.example/pic.png')).toEqual({allowed: false, url: 'https://app.example/pic.png'})
    });

    test('AC-4, AC-5, AC-6: allowed img attrs & reserved height estimate; half-written stream and data:/javascript: stay inert text; IDN host shows punycode', () => {
        Neo.windowConfigs = {
            'win-attrs': {
                url: {
                    base: 'https://app.example/chat/',
                    href: 'https://app.example/chat/index.html'
                }
            }
        };

        const cmp = track(Neo.create(MarkdownComponent, {
            appName,
            value     : [
                'Plain line',
                '![Diagram](./chart.png)',
                '![Lookalike](https://exämple.test/pic.png)',
                '![Inline data](data:image/png;base64,iVBORw0KGgo=)',
                '![Bad scheme](javascript:alert(1))',
                '![Empty]()',
                '![Fragment](#section)',
                '![Streaming](https://app.example/still-typing'
            ].join('\n\n'),
            virtualize: false,
            windowId  : 'win-attrs'
        }));

        const blocks = cmp.vdom.cn;

        // Allowed self image carries resolved src, alt, referrerpolicy, loading
        const imgs = findNodes(blocks[1], n => n.tag === 'img');
        expect(imgs).toHaveLength(1);
        expect(imgs[0].src).toBe('https://app.example/chat/chart.png');
        expect(imgs[0].alt).toBe('Diagram');
        expect(imgs[0].referrerpolicy).toBe('no-referrer');
        expect(imgs[0].loading).toBe('lazy');

        // Reserved box height is counted by estimateHeight()
        const meta = cmp.parser.blockMeta;
        expect(meta[0].images).toBe(0);
        expect(meta[1].images).toBe(1);
        expect(cmp.estimateHeight(meta[1])).toBe(cmp.estimateHeight(meta[0]) + cmp.unitHeights.image);

        // IDN homoglyph placeholder renders ASCII punycode url.host
        const idnHosts = findNodes(blocks[2], n => n.cls?.includes('neo-md-image-host'));
        expect(idnHosts).toHaveLength(1);
        expect(textOf(idnHosts[0])).toBe('xn--exmple-cua.test');
        expect(findNodes(blocks[2], n => n.tag === 'img')).toEqual([]);

        // AC-6 & AC-5: data:, javascript:, empty, fragment, and half-written streaming image render zero <img> and zero Load button
        for (const idx of [3, 4, 5, 6, 7]) {
            expect(findNodes(blocks[idx], n => n.tag === 'img')).toEqual([]);
            expect(findNodes(blocks[idx], n => n.tag === 'button')).toEqual([])
        }
    });

    test('loadImage event supports abort veto; click allows only the exact URL (not its host), preserves sibling blocks, and clears on reset', () => {
        Neo.windowConfigs = {
            'win-click': {
                url: {
                    base: 'https://app.example/chat/',
                    href: 'https://app.example/chat/index.html'
                }
            }
        };

        const cmp = track(Neo.create(MarkdownComponent, {
            appName,
            value     : [
                'Untouched intro.',
                '![First](https://attacker.example/pic.png?q=one)',
                '![Second](https://attacker.example/pic.png?q=two)'
            ].join('\n\n') + '\n\n',
            virtualize: false,
            windowId  : 'win-click'
        }));

        const [introRef, firstBlockBefore, secondBlockBefore] = cmp.vdom.cn,
              firstButton                                     = findNodes(firstBlockBefore, n => n.cls?.includes('neo-md-image-load'))[0];

        expect(firstButton['data-block-id']).toBe(firstBlockBefore.id);
        expect(firstButton['data-image-url']).toBe('https://attacker.example/pic.png?q=one');

        // 1. Listener veto via data.abort = true blocks the load
        const events = [];
        let   veto   = true;

        cmp.on('loadImage', data => {
            events.push({component: data.component, url: data.url});

            if (veto) {
                data.abort = true
            }
        });

        cmp.onLoadImageClick({
            target: {
                cls : ['neo-md-image-load'],
                data: {blockId: firstBlockBefore.id, imageUrl: firstButton['data-image-url']}
            }
        });

        expect(events).toEqual([{component: cmp, url: 'https://attacker.example/pic.png?q=one'}]);
        expect(findNodes(cmp.vdom.cn[1], n => n.tag === 'img')).toEqual([]);

        // 2. Allowing the click unlocks ONLY ?q=one; ?q=two on the same host stays blocked; siblings stay reference-identical
        veto = false;
        cmp.onLoadImageClick({
            target: {
                cls : ['neo-md-image-load'],
                data: {blockId: firstBlockBefore.id, imageUrl: firstButton['data-image-url']}
            }
        });

        expect(cmp.vdom.cn[0]).toBe(introRef);
        expect(cmp.vdom.cn[2]).toBe(secondBlockBefore);
        expect(cmp.vdom.cn[1].id).toBe(firstBlockBefore.id);
        expect(findNodes(cmp.vdom.cn[1], n => n.tag === 'img')[0].src).toBe('https://attacker.example/pic.png?q=one');
        expect(findNodes(cmp.vdom.cn[2], n => n.tag === 'img')).toEqual([]);
        expect(findNodes(cmp.vdom.cn[2], n => n.cls?.includes('neo-md-image-load'))).toHaveLength(1);

        // 3. Streaming append preserves the approved image
        cmp.value = cmp.value + 'More words arriving';
        expect(findNodes(cmp.vdom.cn[1], n => n.tag === 'img')[0].src).toBe('https://attacker.example/pic.png?q=one');

        // 4. Non-append replacement (reset boundary) clears click consent
        cmp.value = '![First again](https://attacker.example/pic.png?q=one)\n\n';
        expect(findNodes(cmp.vdom.cn[0], n => n.tag === 'img')).toEqual([]);
        expect(findNodes(cmp.vdom.cn[0], n => n.cls?.includes('neo-md-image-load'))).toHaveLength(1)
    });

    test('reactive imageOrigins_, subclass resolveImage(), live locale switches, and window moves rebuild only image blocks under their ids', () => {
        Neo.windowConfigs = {
            'win-1': {url: {base: 'https://a.example/', href: 'https://a.example/'}},
            'win-2': {url: {base: 'https://b.example/', href: 'https://b.example/'}}
        };

        const provider = track(Neo.create(LocaleProvider, {
            appName,
            locale: 'en'
        }));

        const cmp = track(Neo.create(MarkdownComponent, {
            appName,
            localeProvider: provider,
            value         : 'Static intro.\n\n![Remote](https://cdn.example.com/pic.png)\n\n![Win B](https://b.example/logo.png)\n\n',
            virtualize    : false,
            windowId      : 'win-1'
        }));

        const [introRef, remoteBlock, winBBlock] = cmp.vdom.cn;

        expect(textOf(findNodes(remoteBlock, n => n.cls?.includes('neo-md-image-load'))[0])).toBe('Load image');

        // Live locale switch updates placeholder button label without rebuilding text-only intro block
        provider.locale = 'de';
        expect(cmp.vdom.cn[0]).toBe(introRef);
        expect(cmp.vdom.cn[1].id).toBe(remoteBlock.id);
        expect(textOf(findNodes(cmp.vdom.cn[1], n => n.cls?.includes('neo-md-image-load'))[0])).toBe('Bild laden');

        // Reactive imageOrigins_ rebuilds image blocks under their ids
        cmp.imageOrigins = ['self', 'https://cdn.example.com'];
        expect(cmp.vdom.cn[0]).toBe(introRef);
        expect(cmp.vdom.cn[1].id).toBe(remoteBlock.id);
        expect(findNodes(cmp.vdom.cn[1], n => n.tag === 'img')[0].src).toBe('https://cdn.example.com/pic.png');
        expect(findNodes(cmp.vdom.cn[2], n => n.tag === 'img')).toEqual([]);

        // Moving to win-2 updates 'self' to https://b.example
        cmp.windowId = 'win-2';
        expect(cmp.vdom.cn[2].id).toBe(winBBlock.id);
        expect(findNodes(cmp.vdom.cn[2], n => n.tag === 'img')[0].src).toBe('https://b.example/logo.png');

        // Subclass resolveImage() seam returning plain {url, allowed} works without copying methods
        const sub = track(Neo.create(CustomPolicyMarkdown, {
            appName,
            value     : '![Partner](https://partner.example/chart.png)\n\n![Gated](https://gated.example/photo.png)\n\n',
            virtualize: false
        }));

        expect(findNodes(sub.vdom.cn[0], n => n.tag === 'img')[0].src).toBe('https://partner.example/chart.png');
        expect(findNodes(sub.vdom.cn[1], n => n.tag === 'img')).toEqual([]);
        expect(textOf(findNodes(sub.vdom.cn[1], n => n.cls?.includes('neo-md-image-host'))[0])).toBe('gated.example')
    });

    test('virtualize: true keeps the mounted window intact on tail and scrolled-history Load image clicks', () => {
        Neo.windowConfigs = {
            'win-virt': {url: {base: 'https://app.example/', href: 'https://app.example/'}}
        };

        const filler = Array.from({length: 120}, (_, i) => `Paragraph ${i}`).join('\n\n'),
              source = `![Head image](https://attacker.example/head.png)\n\n${filler}\n\n![Tail image](https://attacker.example/tail.png)\n\n`;

        const cmp = track(Neo.create(MarkdownComponent, {
            appName,
            value   : source,
            windowId: 'win-virt'
        }));

        // Tail mode (followMode: true, scrollTop: 0): clicking Load image keeps the tail mounted
        const tailBlock  = cmp.vdom.cn.at(-2),
              tailButton = findNodes(tailBlock, n => n.cls?.includes('neo-md-image-load'))[0];

        expect(tailButton['data-image-url']).toBe('https://attacker.example/tail.png');

        cmp.onLoadImageClick({
            target: {
                cls : ['neo-md-image-load'],
                data: {blockId: tailBlock.id, imageUrl: tailButton['data-image-url']}
            }
        });

        expect(cmp.followMode).toBe(true);
        expect(cmp.vdom.cn.at(-2).id).toBe(tailBlock.id);
        expect(findNodes(cmp.vdom.cn.at(-2), n => n.tag === 'img')[0].src).toBe('https://attacker.example/tail.png');

        // Scrolled-up reader mode (followMode: false): clicking Load image at head keeps head mounted
        cmp.onTranscriptScroll({clientHeight: 800, scrollTop: 4000});
        cmp.onTranscriptScroll({clientHeight: 800, scrollTop: 0});

        const headBlock  = cmp.vdom.cn[1],
              headButton = findNodes(headBlock, n => n.cls?.includes('neo-md-image-load'))[0];

        expect(cmp.followMode).toBe(false);
        expect(headButton['data-image-url']).toBe('https://attacker.example/head.png');

        cmp.onLoadImageClick({
            target: {
                cls : ['neo-md-image-load'],
                data: {blockId: headBlock.id, imageUrl: headButton['data-image-url']}
            }
        });

        expect(cmp.followMode).toBe(false);
        expect(cmp.vdom.cn[1].id).toBe(headBlock.id);
        expect(findNodes(cmp.vdom.cn[1], n => n.tag === 'img')[0].src).toBe('https://attacker.example/head.png')
    });

    test('completing a half-written streamed image diffs cleanly through VdomHelper without crashing', async () => {
        Neo.windowConfigs = {
            'win-stream': {url: {base: 'http://localhost:8080/', href: 'http://localhost:8080/'}}
        };

        const initial = 'Intro.\n\n![Half](http://127.0.0.1:9999/still-streaming',
              cmp     = track(Neo.create(MarkdownComponent, {
                  appName,
                  value   : initial,
                  windowId: 'win-stream'
              }));

        await cmp.initVnode();
        cmp.mounted = true;

        cmp.setSilent({value: `${initial}.png)`});
        await cmp.promiseUpdate();

        const tailBlock = cmp.vdom.cn.at(-2);
        expect(findNodes(tailBlock, n => n.cls?.includes('neo-md-image-placeholder'))).toHaveLength(1)
    })
});
