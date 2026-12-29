import {setup} from '../../../setup.mjs';

const appName = 'ChatPartFileTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import Catalog        from '../../../../../src/localization/Catalog.mjs';
import Component      from '../../../../../src/component/Base.mjs';
import Image          from '../../../../../src/component/Image.mjs';
import LocaleProvider from '../../../../../src/localization/Provider.mjs';
import MessageView    from '../../../../../src/chat/MessageView.mjs';
import FilePart       from '../../../../../src/chat/part/File.mjs';

class CustomCsvViewer extends Component {
    static config = {
        className: 'Test.Unit.Chat.Part.CustomCsvViewer',
        baseCls  : ['neo-test-csv-viewer'],
        part     : null,
        record   : null
    }

    onConstructed() {
        super.onConstructed();
        this.text = `CSV viewer: ${this.part?.name ?? ''}`
    }
}

Neo.setupClass(CustomCsvViewer);

class SubclassFilePart extends FilePart {
    static config = {
        className: 'Test.Unit.Chat.Part.SubclassFilePart'
    }

    getViewerConfig(part) {
        if (part?.name?.endsWith('.csv')) {
            return {module: CustomCsvViewer}
        }

        return super.getViewerConfig(part)
    }
}

Neo.setupClass(SubclassFilePart);

class TrackedBlobFilePart extends FilePart {
    static config = {
        className: 'Test.Unit.Chat.Part.TrackedBlobFilePart'
    }

    createdUrls = []
    revokedUrls = []
    #counter    = 0

    createObjectUrl(blob) {
        const url = `blob:neo-test/${++this.#counter}`;
        this.createdUrls.push({size: blob.size, type: blob.type, url});
        // Register into parent ownership ledger via mocked URL global or direct tracking
        return super.createObjectUrl(blob)
    }

    revokeObjectUrl(url) {
        this.revokedUrls.push(url);
        super.revokeObjectUrl(url)
    }
}

Neo.setupClass(TrackedBlobFilePart);

/**
 * Recursively walks a VDOM tree collecting nodes matching predicate.
 * @param {Object|null} node
 * @param {Function}    predicate
 * @param {Object[]}    [out=[]]
 * @returns {Object[]}
 */
function findNodes(node, predicate, out=[]) {
    if (!node || typeof node !== 'object') {
        return out
    }

    if (predicate(node)) {
        out.push(node)
    }

    if (Array.isArray(node.cn)) {
        for (const child of node.cn) {
            findNodes(child, predicate, out)
        }
    }

    return out
}

/**
 * @summary Unit tests for Neo.chat.part.File and its MessageView integration.
 */
test.describe('Neo.chat.part.File', () => {
    let owned = [];

    const track = instance => {
        owned.push(instance);
        return instance
    };

    test.afterEach(() => {
        while (owned.length > 0) {
            const inst = owned.pop();

            if (inst && !inst.isDestroyed) {
                inst.destroy()
            }
        }
    });

    test('composes keyed preview and details slots via [mergeFrom] without overriding createItems(), and registers in MessageView', () => {
        expect(Object.prototype.hasOwnProperty.call(FilePart.prototype, 'createItems')).toBe(false);

        const part = {
            id      : 'f-1',
            mimeType: 'application/zip',
            name    : 'archive.zip',
            size    : 1_200_000,
            type    : 'file',
            url     : 'https://example.test/archive.zip'
        };

        const cmp = track(Neo.create(FilePart, {
            appName,
            detailsConfig: {cls: ['custom-file-details']},
            part,
            previewConfig: {cls: ['custom-file-preview']}
        }));

        const preview = cmp.getReference('preview'),
              details = cmp.getReference('details');

        expect(cmp.items).toEqual([preview, details]);
        expect(preview.cls).toContain('custom-file-preview');
        expect(details.cls).toContain('custom-file-details');
        expect(preview.hidden).toBe(true);

        const links = findNodes(details.getVdomRoot(), n => n.tag === 'a');
        expect(links).toHaveLength(1);
        expect(links[0].download).toBe('archive.zip');
        expect(links[0].href).toBe('https://example.test/archive.zip');

        // Default MessageView partModules resolves type: 'file' to Neo.chat.part.File
        const view = track(Neo.create(MessageView, {
            appName,
            record: {
                id   : 'msg-file-1',
                parts: [part],
                role : 'assistant'
            }
        }));

        expect(view.getPartsContainer().items[0]).toBeInstanceOf(FilePart)
    });

    test('AC-1: SVG renders strictly inside <img> and HTML renders strictly as escaped plain text, never injected HTML or frames', () => {
        const maliciousSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>window.__xss=1</script><rect width="40" height="40"/></svg>',
              svgDataUrl   = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(maliciousSvg)}`;

        const svgCmp = track(Neo.create(FilePart, {
            appName,
            part: {
                id      : 'f-svg',
                mimeType: 'image/svg+xml',
                name    : 'diagram.svg',
                size    : 120,
                type    : 'file',
                url     : svgDataUrl
            }
        }));

        const svgPreview = svgCmp.getReference('preview');
        expect(svgPreview.hidden).toBe(false);

        const trigger = svgPreview.items[0],
              imgCmp  = trigger.items[0];

        expect(imgCmp).toBeInstanceOf(Image);
        expect(imgCmp.vdom.tag).toBe('img');
        expect(imgCmp.src).toBe(svgDataUrl);
        expect(findNodes(svgCmp.vdom, n => n.tag === 'svg' || n.tag === 'iframe' || n.tag === 'object' || Object.hasOwn(n, 'html'))).toEqual([]);

        // HTML file is routed strictly to plain-text VDOM (never html property or iframe)
        const maliciousHtml = '<!doctype html><html><body><script>window.__xss=2</script><button>Fake Allow</button></body></html>',
              htmlCmp       = track(Neo.create(FilePart, {
                  appName,
                  part: {
                      content : maliciousHtml,
                      id      : 'f-html',
                      mimeType: 'text/html',
                      name    : 'report.html',
                      size    : 92,
                      type    : 'file'
                  }
              }));

        const htmlPreview = htmlCmp.getReference('preview'),
              codeNodes   = findNodes(htmlPreview.items[0].getVdomRoot(), n => n.tag === 'code');

        expect(codeNodes).toHaveLength(1);
        expect(codeNodes[0].text).toBe(maliciousHtml);
        expect(Object.hasOwn(codeNodes[0], 'html')).toBe(false);
        expect(findNodes(htmlPreview.items[0].getVdomRoot(), n => n.tag === 'iframe' || n.tag === 'script')).toEqual([])
    });

    test('Text/code previews cap at 20 lines and binary payloads are never shown as text', () => {
        const thirtyLines = Array.from({length: 30}, (_, idx) => `line ${idx + 1}`).join('\n'),
              textCmp     = track(Neo.create(FilePart, {
                  appName,
                  part: {
                      content : thirtyLines,
                      id      : 'f-log',
                      mimeType: 'text/plain',
                      name    : 'server.log',
                      size    : 320,
                      type    : 'file'
                  }
              }));

        const snippetNode   = findNodes(textCmp.getReference('preview').items[0].getVdomRoot(), n => n.tag === 'code')[0],
              truncatedNode = findNodes(textCmp.getReference('preview').items[0].getVdomRoot(), n => n.cls?.includes('neo-chat-part-file-truncated'))[0];

        expect(snippetNode.text.split('\n')).toHaveLength(20);
        expect(snippetNode.text).toContain('line 1');
        expect(snippetNode.text).toContain('line 20');
        expect(snippetNode.text).not.toContain('line 21');
        expect(truncatedNode.text).toBe('Showing first 20 of 30 lines');

        // Binary payload claiming text/plain is rejected from text preview
        const binaryCmp = track(Neo.create(FilePart, {
            appName,
            part: {
                content : 'ELF\u0000\u0001\u0002binary payload',
                id      : 'f-bin',
                mimeType: 'text/plain',
                name    : 'fake.txt',
                size    : 40,
                type    : 'file'
            }
        }));

        expect(binaryCmp.getReference('preview').hidden).toBe(true)
    });

    test('PDF opens in new tab with rel="noopener noreferrer" and no frame, falling back to Download when URL is unsafe', () => {
        const pdfCmp = track(Neo.create(FilePart, {
            appName,
            part: {
                id      : 'f-pdf',
                mimeType: 'application/pdf',
                name    : 'spec.pdf',
                size    : 2_400_000,
                type    : 'file',
                url     : 'https://example.test/spec.pdf'
            }
        }));

        expect(pdfCmp.getReference('preview').hidden).toBe(true);
        const pdfLinks = findNodes(pdfCmp.getReference('details').getVdomRoot(), n => n.tag === 'a');

        expect(pdfLinks[0].target).toBe('_blank');
        expect(pdfLinks[0].rel).toBe('noopener noreferrer');
        expect(pdfLinks[0].href).toBe('https://example.test/spec.pdf');
        expect(pdfLinks[1].download).toBe('spec.pdf');
        expect(findNodes(pdfCmp.vdom, n => n.tag === 'iframe' || n.tag === 'embed' || n.tag === 'object')).toEqual([]);

        // Unsafe javascript: URL never produces an anchor
        const unsafePdf = track(Neo.create(FilePart, {
            appName,
            part: {
                content : 'pdf bytes',
                id      : 'f-pdf-bad',
                mimeType: 'application/pdf',
                name    : 'bad.pdf',
                type    : 'file',
                url     : 'javascript:alert(1)'
            }
        }));

        const unsafeLinks   = findNodes(unsafePdf.getReference('details').getVdomRoot(), n => n.tag === 'a'),
              unsafeButtons = findNodes(unsafePdf.getReference('details').getVdomRoot(), n => n.tag === 'button');

        expect(unsafeLinks).toEqual([]);
        expect(unsafeButtons).toHaveLength(1);
        expect(unsafeButtons[0].text).toBe('Download')
    });

    test('AC-3: formats file sizes via Neo.util.Format in the component locale and updates on live locale change', () => {
        const provider = track(Neo.create(LocaleProvider, {
            appName,
            locale: 'en'
        }));

        const cmp = track(Neo.create(FilePart, {
            appName,
            localeProvider: provider,
            part          : {
                id      : 'f-size',
                mimeType: 'application/octet-stream',
                name    : 'bundle.tar',
                size    : 1_200_000,
                type    : 'file',
                url     : 'https://example.test/bundle.tar'
            }
        }));

        const readInfo = () => findNodes(cmp.getReference('details').getVdomRoot(), n => n.cls?.includes('neo-chat-part-file-info'))[0]?.text;

        expect(Catalog.getDefinition('neo.chat.part.file.download')?.default).toBe('Download');
        expect(readInfo()).toContain('1.2 MB');

        provider.locale = 'de';
        expect(readInfo()).toContain('1,2 MB');

        provider.locale = 'fr';
        expect(readInfo()).toMatch(/1,2[\s\u202f]Mo/)
    });

    test('AC-6: revokes component-created blob URLs on part swap and destroy, without revoking caller-supplied URLs', () => {
        const cmp = track(Neo.create(TrackedBlobFilePart, {
            appName,
            part: {
                blob    : new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], {type: 'image/svg+xml'}),
                id      : 'f-blob-1',
                mimeType: 'image/svg+xml',
                name    : 'chart-1.svg',
                type    : 'file'
            }
        }));

        expect(cmp.getOwnedBlobUrlCount()).toBe(1);
        expect(cmp.revokedUrls).toHaveLength(0);

        // Swapping to another blob part revokes the first blob URL and allocates a second
        cmp.part = {
            blob    : new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], {type: 'image/svg+xml'}),
            id      : 'f-blob-2',
            mimeType: 'image/svg+xml',
            name    : 'chart-2.svg',
            type    : 'file'
        };

        expect(cmp.revokedUrls).toHaveLength(1);
        expect(cmp.getOwnedBlobUrlCount()).toBe(1);

        // Swapping to an external caller-supplied blob URL revokes the second owned URL and owns 0
        const externalUrl = 'blob:https://external.example/caller-owned';
        cmp.part          = {
            id      : 'f-ext',
            mimeType: 'image/png',
            name    : 'external.png',
            type    : 'file',
            url     : externalUrl
        };

        expect(cmp.revokedUrls).toHaveLength(2);
        expect(cmp.getOwnedBlobUrlCount()).toBe(0);

        // Destroying never revokes the caller-supplied external URL
        const revokedLog = cmp.revokedUrls;

        cmp.destroy();
        expect(revokedLog).not.toContain(externalUrl)
    });

    test('deep-merges viewers_ config, honors subclass getViewerConfig(), supports cross-window FileDownload, and omits runtime state from toConfig()', async () => {
        const csvPart = {
            id      : 'f-csv',
            mimeType: 'text/csv',
            name    : 'metrics.csv',
            size    : 2048,
            type    : 'file'
        };

        const customCmp = track(Neo.create(FilePart, {
            appName,
            part   : csvPart,
            viewers: {'text/csv': {module: CustomCsvViewer}}
        }));

        expect(customCmp.getReference('preview').items[0]).toBeInstanceOf(CustomCsvViewer);
        expect(customCmp.getReference('preview').items[0].text).toBe('CSV viewer: metrics.csv');

        // Subclass getViewerConfig() seam works without copying methods
        const subCmp = track(Neo.create(SubclassFilePart, {
            appName,
            part: {...csvPart, mimeType: 'application/octet-stream'}
        }));

        expect(subCmp.getReference('preview').items[0]).toBeInstanceOf(CustomCsvViewer);

        // AC-5: Download routes through live windowId after moving to a second window
        const savedCalls   = [],
              origGetAddon = Neo.currentWorker.getAddon;

        Neo.currentWorker.getAddon = async (name, winId) => name === 'FileDownload' ? {
            saveText: async payload => {
                savedCalls.push({payload, winId});
                return true
            }
        } : null;

        try {
            const movable = track(Neo.create(FilePart, {
                appName,
                part: {
                    content : 'hello across windows',
                    id      : 'f-move',
                    mimeType: 'text/plain',
                    name    : 'note.txt',
                    type    : 'file'
                },
                windowId: 'win-1'
            }));

            movable.windowId = 'win-2';
            const ok = await movable.onDownloadClick();

            expect(ok).toBe(true);
            expect(savedCalls).toHaveLength(1);
            expect(savedCalls[0].winId).toBe('win-2');
            expect(savedCalls[0].payload).toEqual({
                content : 'hello across windows',
                fileName: 'note.txt',
                mimeType: 'text/plain',
                windowId: 'win-2'
            })
        } finally {
            Neo.currentWorker.getAddon = origGetAddon
        }

        // Blueprint serialization omits runtime configs and internal items
        const bp = customCmp.toConfig();

        expect(customCmp.getAuthoredItems()).toBeUndefined();
        expect(bp.part).toBeUndefined();
        expect(bp.record).toBeUndefined();
        expect(bp.items).toBeUndefined()
    })
});
