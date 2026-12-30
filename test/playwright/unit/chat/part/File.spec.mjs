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

    createdBlobs = []
    revokedUrls  = []

    createObjectUrl(blob) {
        const url = super.createObjectUrl(blob);
        this.createdBlobs.push({size: blob.size, type: blob.type, url});
        return url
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
    let owned = [],
        originalFetch,
        originalWindowConfigs;

    const track = instance => {
        owned.push(instance);
        return instance
    };

    test.beforeEach(() => {
        originalFetch         = globalThis.fetch;
        originalWindowConfigs = Neo.windowConfigs
    });

    test.afterEach(() => {
        while (owned.length > 0) {
            const inst = owned.pop();

            if (inst && !inst.isDestroyed) {
                inst.destroy()
            }
        }

        globalThis.fetch  = originalFetch;
        Neo.windowConfigs = originalWindowConfigs
    });

    test('composes keyed preview and details slots via [mergeFrom] without overriding createItems(), registers in MessageView, and keeps Download links safe with target="_blank"', () => {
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
        expect(links[0].rel).toBe('noopener noreferrer');
        expect(links[0].target).toBe('_blank');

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

    test('resolves every relative address against the window URL and blocks unsafe protocols', () => {
        Neo.windowConfigs = {
            ...(Neo.windowConfigs || {}),
            'win-rel': {
                url: {href: 'http://localhost:8080/apps/desk/index.html'}
            }
        };

        const cmp = track(Neo.create(FilePart, {
            appName,
            part: {
                id      : 'f-rel',
                mimeType: 'application/zip',
                name    : 'files.zip',
                size    : 4096,
                type    : 'file',
                url     : 'uploads/files.zip'
            },
            windowId: 'win-rel'
        }));

        const links = findNodes(cmp.getReference('details').getVdomRoot(), n => n.tag === 'a');

        expect(links).toHaveLength(1);
        expect(links[0].href).toBe('http://localhost:8080/apps/desk/uploads/files.zip');
        expect(links[0].download).toBe('files.zip');
        expect(links[0].target).toBe('_blank');

        expect(cmp.getSafeUrl('javascript:alert(1)')).toBeNull();
        expect(cmp.getSafeUrl('vbscript:msgbox(1)')).toBeNull();
        expect(cmp.getSafeUrl('file:///etc/passwd')).toBeNull();
        expect(cmp.getSafeUrl('sub/dir/report.txt')).toBe('http://localhost:8080/apps/desk/sub/dir/report.txt')
    });

    test('AC-1: SVG renders strictly inside <img> and HTML data: URLs render strictly as escaped plain text, never injected HTML or frames', async () => {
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

        const trigger    = svgPreview.items[0],
              loadingCmp = trigger.items[0],
              imgCmp     = trigger.items[1];

        expect(loadingCmp.vdom.text).toBe('Loading preview…');
        expect(imgCmp).toBeInstanceOf(Image);
        expect(imgCmp.vdom.tag).toBe('img');
        expect(imgCmp.src).toBe(svgDataUrl);
        expect(findNodes(svgCmp.vdom, n => n.tag === 'svg' || n.tag === 'iframe' || n.tag === 'object' || Object.hasOwn(n, 'html'))).toEqual([]);

        // HTML file via canonical data: url is routed strictly to plain-text VDOM (never html property or iframe)
        const maliciousHtml = '<!doctype html><html><body><script>window.__xss=2</script><button>Fake Allow</button></body></html>',
              htmlDataUrl   = `data:text/html;charset=utf-8,${encodeURIComponent(maliciousHtml)}`,
              htmlCmp       = track(Neo.create(FilePart, {
                  appName,
                  part: {
                      id      : 'f-html',
                      mimeType: 'text/html',
                      name    : 'report.html',
                      size    : 92,
                      type    : 'file',
                      url     : htmlDataUrl
                  }
              }));

        const htmlPreview = htmlCmp.getReference('preview');
        await expect.poll(() => htmlPreview.hidden).toBe(false);

        const codeNodes = findNodes(htmlPreview.items[0].getVdomRoot(), n => n.tag === 'code');

        expect(codeNodes).toHaveLength(1);
        expect(codeNodes[0].text).toBe(maliciousHtml);
        expect(Object.hasOwn(codeNodes[0], 'html')).toBe(false);
        expect(findNodes(htmlPreview.items[0].getVdomRoot(), n => n.tag === 'iframe' || n.tag === 'script')).toEqual([])
    });

    test('caps text previews by lines and characters, cancels streaming multi-MB logs at maxPreviewBytes, and rejects binary payloads', async () => {
        const thirtyLines = Array.from({length: 30}, (_, idx) => `line ${idx + 1}`).join('\n'),
              textCmp     = track(Neo.create(FilePart, {
                  appName,
                  part: {
                      id      : 'f-log',
                      mimeType: 'text/plain',
                      name    : 'server.log',
                      size    : 320,
                      type    : 'file',
                      url     : `data:text/plain;charset=utf-8,${encodeURIComponent(thirtyLines)}`
                  }
              }));

        await expect.poll(() => textCmp.getReference('preview').hidden).toBe(false);

        const snippetNode   = findNodes(textCmp.getReference('preview').items[0].getVdomRoot(), n => n.tag === 'code')[0],
              truncatedNode = findNodes(textCmp.getReference('preview').items[0].getVdomRoot(), n => n.cls?.includes('neo-chat-part-file-truncated'))[0];

        expect(snippetNode.text.split('\n')).toHaveLength(20);
        expect(snippetNode.text).toContain('line 1');
        expect(snippetNode.text).toContain('line 20');
        expect(snippetNode.text).not.toContain('line 21');
        expect(truncatedNode.text).toBe('Preview truncated');

        // Very long single-line JSON is capped at maxPreviewChars
        const longLine    = `{"data":"${'x'.repeat(20_000)}"}`,
              longLineCmp = track(Neo.create(FilePart, {
                  appName,
                  part: {
                      id      : 'f-json',
                      mimeType: 'application/json',
                      name    : 'huge.json',
                      size    : longLine.length,
                      type    : 'file',
                      url     : `data:application/json;charset=utf-8,${encodeURIComponent(longLine)}`
                  }
              }));

        await expect.poll(() => longLineCmp.getReference('preview').hidden).toBe(false);

        const longSnippet = findNodes(longLineCmp.getReference('preview').items[0].getVdomRoot(), n => n.tag === 'code')[0],
              longCaption = findNodes(longLineCmp.getReference('preview').items[0].getVdomRoot(), n => n.cls?.includes('neo-chat-part-file-truncated'))[0];

        expect(longSnippet.text.length).toBe(FilePart.maxPreviewChars);
        expect(longCaption.text).toBe('Preview truncated');

        // Streaming 10 MB log cancels immediately once maxPreviewBytes is reached
        let bytesRead = 0,
            canceled  = false;
        const chunkBytes = new TextEncoder().encode('log line entry 0123456789abcdef\n'.repeat(512)); // 16 KiB per chunk

        globalThis.fetch = async () => ({
            ok  : true,
            body: new ReadableStream({
                pull(controller) {
                    if (bytesRead >= 10 * 1024 * 1024) {
                        controller.close();
                        return
                    }

                    bytesRead += chunkBytes.byteLength;
                    controller.enqueue(chunkBytes)
                },
                cancel() {
                    canceled = true
                }
            })
        });

        const streamCmp = track(Neo.create(FilePart, {
            appName,
            part: {
                id      : 'f-huge-log',
                mimeType: 'text/plain',
                name    : 'massive.log',
                size    : 10 * 1024 * 1024,
                type    : 'file',
                url     : 'https://example.test/massive.log'
            }
        }));

        await expect.poll(() => streamCmp.getReference('preview').hidden).toBe(false);
        expect(canceled).toBe(true);
        expect(bytesRead).toBeLessThanOrEqual(FilePart.maxPreviewBytes + chunkBytes.byteLength * 2);

        // Restore native fetch for data: binary check
        globalThis.fetch = originalFetch;

        // Binary payload claiming text/plain is rejected from text preview
        const binaryDataUrl = `data:text/plain;base64,${Buffer.from('ELF\u0000\u0001\u0002binary payload').toString('base64')}`;
        let   binaryResolved;
        const binaryDone = new Promise(resolve => {
            binaryResolved = resolve
        });

        globalThis.fetch = async (...args) => {
            const response = await originalFetch(...args);
            queueMicrotask(binaryResolved);
            return response
        };

        const binaryCmp = track(Neo.create(FilePart, {
            appName,
            part: {
                id      : 'f-bin',
                mimeType: 'text/plain',
                name    : 'fake.txt',
                size    : 40,
                type    : 'file',
                url     : binaryDataUrl
            }
        }));

        await binaryDone;
        await expect.poll(() => binaryCmp.getReference('preview').hidden).toBe(true);
        globalThis.fetch = originalFetch
    });

    test('AC-6: probes blob:/same-origin PDF content-type without downloading the body, wraps data: PDFs with revocation on swap/destroy, and leaves foreign PDFs direct', async () => {
        Neo.windowConfigs = {
            ...(Neo.windowConfigs || {}),
            'win-pdf': {
                url: {href: 'http://localhost:8080/apps/chat/index.html'}
            }
        };

        // 1. Foreign-origin PDF opens directly via noopener noreferrer link without blob wrapping
        const foreignPdf = track(Neo.create(TrackedBlobFilePart, {
            appName,
            part: {
                id      : 'f-pdf-foreign',
                mimeType: 'application/pdf',
                name    : 'spec.pdf',
                size    : 2_400_000,
                type    : 'file',
                url     : 'https://example.test/spec.pdf'
            },
            windowId: 'win-pdf'
        }));

        const foreignLinks = findNodes(foreignPdf.getReference('details').getVdomRoot(), n => n.tag === 'a');
        expect(foreignLinks[0].href).toBe('https://example.test/spec.pdf');
        expect(foreignLinks[0].target).toBe('_blank');
        expect(foreignLinks[0].rel).toBe('noopener noreferrer');
        expect(foreignLinks[1].download).toBe('spec.pdf');
        expect(foreignLinks[1].target).toBe('_blank');
        expect(foreignPdf.getOwnedBlobUrlCount()).toBe(0);

        // 2. data: PDF gets an Open link backed by a fresh component-owned application/pdf Blob URL
        const pdfDataUrl = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n').toString('base64')}`,
              cmp        = track(Neo.create(TrackedBlobFilePart, {
                  appName,
                  part: {
                      id      : 'f-pdf-data',
                      mimeType: 'application/pdf',
                      name    : 'agent-report.pdf',
                      size    : 9,
                      type    : 'file',
                      url     : pdfDataUrl
                  },
                  windowId: 'win-pdf'
              }));

        await expect.poll(() => cmp.getOwnedBlobUrlCount()).toBe(1);
        expect(cmp.createdBlobs[0].type).toBe('application/pdf');
        const dataLinks = findNodes(cmp.getReference('details').getVdomRoot(), n => n.tag === 'a');
        expect(dataLinks[0].text).toBe('Open');
        expect(dataLinks[0].href).toBe(cmp.createdBlobs[0].url);
        expect(dataLinks[0].target).toBe('_blank');
        expect(dataLinks[0].rel).toBe('noopener noreferrer');

        // 3. Malicious text/html masquerading behind a blob: PDF URL is rejected after header probe (Download only)
        let   blobCanceled  = false,
              blobAborted   = false,
              blobBodyReads = 0;
        const callerBlobUrl = 'blob:http://localhost:8080/caller-html-blob';

        globalThis.fetch = async (url, init) => {
            init?.signal?.addEventListener('abort', () => {
                blobAborted = true
            });

            return {
                ok     : true,
                headers: new Headers({'content-type': 'text/html; charset=utf-8'}),
                body   : {
                    cancel: async () => {
                        blobCanceled = true
                    }
                },
                arrayBuffer: async () => {
                    blobBodyReads++;
                    return new ArrayBuffer(0)
                }
            }
        };

        cmp.part = {
            id      : 'f-pdf-blob',
            mimeType: 'application/pdf',
            name    : 'evil-blob.pdf',
            type    : 'file',
            url     : callerBlobUrl
        };

        // Prior data-PDF blob URL was revoked immediately on part swap
        expect(cmp.revokedUrls).toContain(cmp.createdBlobs[0].url);

        await expect.poll(() => blobCanceled && blobAborted).toBe(true);
        expect(blobBodyReads).toBe(0);
        expect(cmp.getOwnedBlobUrlCount()).toBe(0);

        const evilBlobLinks = findNodes(cmp.getReference('details').getVdomRoot(), n => n.tag === 'a');
        expect(evilBlobLinks).toHaveLength(1);
        expect(evilBlobLinks[0].text).toBe('Download');

        // 4. Genuine same-origin 42 MB PDF passes header probe, aborts immediately without reading body, and opens directly
        let sameCanceled  = false,
            sameAborted   = false,
            sameBodyReads = 0;

        globalThis.fetch = async (url, init) => {
            init?.signal?.addEventListener('abort', () => {
                sameAborted = true
            });

            return {
                ok     : true,
                headers: new Headers({'content-type': 'application/pdf'}),
                body   : {
                    cancel: async () => {
                        sameCanceled = true
                    }
                },
                arrayBuffer: async () => {
                    sameBodyReads++;
                    return new ArrayBuffer(42 * 1024 * 1024)
                }
            }
        };

        cmp.part = {
            id      : 'f-pdf-same',
            mimeType: 'application/pdf',
            name    : 'large-same-origin.pdf',
            size    : 42 * 1024 * 1024,
            type    : 'file',
            url     : 'uploads/large-same-origin.pdf'
        };

        await expect.poll(() => findNodes(cmp.getReference('details').getVdomRoot(), n => n.text === 'Open').length).toBe(1);
        expect(sameCanceled).toBe(true);
        expect(sameAborted).toBe(true);
        expect(sameBodyReads).toBe(0);
        expect(cmp.getOwnedBlobUrlCount()).toBe(0);

        const sameLinks = findNodes(cmp.getReference('details').getVdomRoot(), n => n.tag === 'a');
        expect(sameLinks[0].text).toBe('Open');
        expect(sameLinks[0].href).toBe('http://localhost:8080/apps/chat/uploads/large-same-origin.pdf');

        // 5. Swapping back to a data: PDF allocates a fresh blob URL that destroy() revokes cleanly (never callerBlobUrl)
        globalThis.fetch = originalFetch;

        cmp.part = {
            id      : 'f-pdf-data-2',
            mimeType: 'application/pdf',
            name    : 'second-report.pdf',
            size    : 9,
            type    : 'file',
            url     : pdfDataUrl
        };

        await expect.poll(() => cmp.getOwnedBlobUrlCount()).toBe(1);
        const finalOwnedUrl = cmp.createdBlobs[1].url,
              revokedLog    = cmp.revokedUrls;

        cmp.destroy();
        expect(revokedLog).toContain(finalOwnedUrl);
        expect(revokedLog).not.toContain(callerBlobUrl);

        // 6. Unsafe javascript: URL never produces any anchor
        const unsafePdf = track(Neo.create(FilePart, {
            appName,
            part: {
                id      : 'f-pdf-bad',
                mimeType: 'application/pdf',
                name    : 'bad.pdf',
                type    : 'file',
                url     : 'javascript:alert(1)'
            }
        }));

        expect(findNodes(unsafePdf.getReference('details').getVdomRoot(), n => n.tag === 'a')).toEqual([])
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

    test('AC-5: moving a file part to another window updates window-scoped relative URL resolution and focus target', () => {
        Neo.windowConfigs = {
            ...(Neo.windowConfigs || {}),
            'win-1': {url: {href: 'http://localhost:8080/apps/main/index.html'}},
            'win-2': {url: {href: 'http://localhost:8080/apps/popout/index.html'}}
        };

        const focusCalls        = [];
        const originalDomAccess = Neo.main?.DomAccess;

        Neo.main = Neo.main || {};
        Neo.main.DomAccess = {
            ...(originalDomAccess || {}),
            focus: payload => focusCalls.push(payload)
        };

        try {
            const cmp = track(Neo.create(FilePart, {
                appName,
                part: {
                    id      : 'f-win',
                    mimeType: 'application/zip',
                    name    : 'report.zip',
                    size    : 1024,
                    type    : 'file',
                    url     : 'assets/report.zip'
                },
                windowId: 'win-1'
            }));

            expect(cmp.getSafeUrl('assets/report.zip')).toBe('http://localhost:8080/apps/main/assets/report.zip');

            cmp.windowId = 'win-2';

            expect(cmp.getSafeUrl('assets/report.zip')).toBe('http://localhost:8080/apps/popout/assets/report.zip');
            const links = findNodes(cmp.getReference('details').getVdomRoot(), n => n.tag === 'a');
            expect(links[0].href).toBe('http://localhost:8080/apps/popout/assets/report.zip');

            cmp.focusElement(cmp.getTriggerId());
            cmp.focusElement(cmp.getTriggerId(), 'file-dialog-1');
            expect(focusCalls).toEqual([
                {id: cmp.getTriggerId(), windowId: 'win-2'},
                {id: cmp.getTriggerId(), restoreFrom: 'file-dialog-1', windowId: 'win-2'}
            ])
        } finally {
            Neo.main.DomAccess = originalDomAccess
        }
    });

    test('deep-merges textExtensions_, imageExtensions_, textMimeTypes_, and viewers_ configs without copying getCategory(), and omits runtime state from toConfig()', async () => {
        const vueUrl    = `data:application/octet-stream;charset=utf-8,${encodeURIComponent('<template><div/></template>')}`,
              swiftPart = {
                  id      : 'f-swift',
                  mimeType: 'application/octet-stream',
                  name    : 'App.swift',
                  type    : 'file',
                  url     : `data:application/octet-stream;charset=utf-8,${encodeURIComponent('import SwiftUI\nstruct App {}')}`
              };

        const customTypesCmp = track(Neo.create(FilePart, {
            appName,
            part          : swiftPart,
            textExtensions: {swift: true, vue: true}
        }));

        expect(customTypesCmp.getCategory(swiftPart)).toBe('text');
        expect(customTypesCmp.getCategory({name: 'Widget.vue', type: 'file', url: vueUrl})).toBe('text');
        // Built-in defaults stay merged
        expect(customTypesCmp.getCategory({name: 'index.mjs', type: 'file'})).toBe('text');
        await expect.poll(() => customTypesCmp.getReference('preview').hidden).toBe(false);

        const csvPart = {
            id      : 'f-csv',
            mimeType: 'text/csv',
            name    : 'metrics.csv',
            size    : 2048,
            type    : 'file',
            url     : 'https://example.test/metrics.csv'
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

        // Blueprint serialization omits runtime configs and internal items
        const bp = customCmp.toConfig();

        expect(customCmp.getAuthoredItems()).toBeUndefined();
        expect(bp.part).toBeUndefined();
        expect(bp.record).toBeUndefined();
        expect(bp.items).toBeUndefined()
    })
});
