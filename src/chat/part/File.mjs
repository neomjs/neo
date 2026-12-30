import Button                    from '../../button/Base.mjs';
import Catalog                   from '../../localization/Catalog.mjs';
import Component                 from '../../component/Base.mjs';
import Container                 from '../../container/Base.mjs';
import Dialog                    from '../../dialog/Base.mjs';
import DomEventManager           from '../../manager/DomEvent.mjs';
import Format                    from '../../util/Format.mjs';
import Image                     from '../../component/Image.mjs';
import {isDescriptor, mergeFrom} from '../../core/ConfigSymbols.mjs';

/**
 * @summary Renders a chat message `file` part with safe inline previews, bounded large inspection, and downloads.
 *
 * Composes keyed `preview` and `details` children via `[mergeFrom]` slots without overriding `createItems()`,
 * and exposes deep-merged type-classification maps ({@link #imageExtensions}, {@link #textExtensions},
 * {@link #textMimeTypes}), {@link #viewers}, and the {@link #getViewerConfig} subclass seam so applications can
 * add file types or custom viewers declaratively.
 *
 * Every built-in viewer enforces content safety regardless of claimed `mimeType`:
 * - Images (including SVG) render solely inside `<img>` elements inside a fixed-height reserved box showing a
 *   localized loading status until decoded so list layout never shifts on load; broken images show the file name
 *   and a localized "Not available" fallback.
 * - Text, code, and HTML render solely as escaped plain text (`vdom.text`, never `html`). Card previews read at
 *   most {@link #maxPreviewBytes} from streams and cap display at {@link #maxPreviewLines} lines and
 *   {@link #maxPreviewChars} characters; opening the modal {@link Neo.dialog.Base} reads up to
 *   {@link #maxDialogBytes} / {@link #maxDialogChars} on demand with a Download link for anything larger.
 * - PDFs on foreign origins open via `target="_blank" rel="noopener noreferrer"`; `blob:`, `data:`, and
 *   same-origin PDFs have their bytes wrapped in a fresh component-owned `Blob` typed `'application/pdf'` before
 *   opening so HTML masquerading as a PDF never executes script in the app's origin.
 * - Download links carry `target="_blank" rel="noopener noreferrer"` alongside `download` so foreign-origin
 *   downloads never navigate away from the app.
 * - Component-owned `blob:` URLs are created in the App worker and revoked automatically on part swap or destroy.
 *
 * @class Neo.chat.part.File
 * @extends Neo.container.Base
 */
class File extends Container {
    /**
     * @member {Object} i18n English defaults and translator context for chat file part labels and actions.
     */
    static i18n = {
        'neo.chat.part.file.download': {
            context: 'Action link label that downloads a chat file attachment',
            default: 'Download'
        },
        'neo.chat.part.file.imageCounter': {
            context: 'Position indicator in the large image viewer; {index} is 1-based current image, {total} is image count',
            default: '{index} / {total}',
            params : ['index', 'total']
        },
        'neo.chat.part.file.loading': {
            context: 'Status label shown inside the reserved preview box before an image or large text preview finishes loading',
            default: 'Loading preview…'
        },
        'neo.chat.part.file.nextImage': {
            context: 'Accessible button label advancing to the next image in the same message',
            default: 'Next image'
        },
        'neo.chat.part.file.notAvailable': {
            context: 'Fallback status shown when an image attachment cannot be loaded',
            default: 'Not available'
        },
        'neo.chat.part.file.open': {
            context: 'Action button or link label that opens a file preview or safe PDF viewer',
            default: 'Open'
        },
        'neo.chat.part.file.openPreview': {
            context: 'Accessible label on the clickable file preview trigger; {name} is the file name',
            default: 'Open {name}',
            params : ['name']
        },
        'neo.chat.part.file.previousImage': {
            context: 'Accessible button label stepping back to the previous image in the same message',
            default: 'Previous image'
        },
        'neo.chat.part.file.truncatedDialog': {
            context: 'Notice inside the large text viewer when a file exceeds the modal display limit',
            default: 'Showing start of file — download to view the rest'
        },
        'neo.chat.part.file.truncatedPreview': {
            context: 'Caption below a truncated inline text preview card',
            default: 'Preview truncated'
        },
        'neo.chat.part.file.unnamed': {
            context: 'Fallback display name when a chat file part provides no file name',
            default: 'Untitled file'
        }
    }

    /**
     * Maximum bytes fetched when opening a text file in the large modal viewer.
     * @member {Number} maxDialogBytes=1048576
     * @static
     */
    static maxDialogBytes = 1024 * 1024
    /**
     * Maximum characters rendered inside the large text modal viewer.
     * @member {Number} maxDialogChars=200000
     * @static
     */
    static maxDialogChars = 200_000
    /**
     * Maximum bytes read from a text stream for an inline card preview before canceling the stream.
     * @member {Number} maxPreviewBytes=131072
     * @static
     */
    static maxPreviewBytes = 128 * 1024
    /**
     * Maximum characters rendered inside an inline text preview card.
     * @member {Number} maxPreviewChars=4000
     * @static
     */
    static maxPreviewChars = 4000
    /**
     * Maximum lines rendered inside an inline text preview card.
     * @member {Number} maxPreviewLines=20
     * @static
     */
    static maxPreviewLines = 20
    /**
     * Decimal byte unit names passed to `Neo.util.Format` (`unit` formatter).
     * @member {String[]} sizeUnits
     * @static
     */
    static sizeUnits = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte']

    static config = {
        /**
         * @member {String} className='Neo.chat.part.File'
         * @protected
         */
        className: 'Neo.chat.part.File',
        /**
         * @member {String} ntype='chat-part-file'
         * @protected
         */
        ntype: 'chat-part-file',
        /**
         * @member {String[]} baseCls=['neo-chat-part-file','neo-container']
         */
        baseCls: ['neo-chat-part-file', 'neo-container'],
        /**
         * Deep-merged configuration overrides applied to the `details` component slot via `[mergeFrom]`.
         * Not reactive; read when children are created.
         * @member {Object|null} detailsConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        detailsConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Deep-merged lowercase file extension map classified as images (`{ext: true}`).
         * Applications may add or disable entries without overriding {@link #getCategory}.
         * @member {Object} imageExtensions_
         * @reactive
         */
        imageExtensions_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                avif: true,
                bmp : true,
                gif : true,
                ico : true,
                jpeg: true,
                jpg : true,
                png : true,
                svg : true,
                webp: true
            }
        },
        /**
         * Keyed composite layout (`preview`, `details`) merged declaratively via `[mergeFrom]`.
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                preview: {
                    module     : Container,
                    [mergeFrom]: 'previewConfig',
                    baseCls    : ['neo-chat-part-file-preview', 'neo-container'],
                    hidden     : true,
                    layout     : 'base',
                    weight     : 10
                },
                details: {
                    module     : Component,
                    [mergeFrom]: 'detailsConfig',
                    baseCls    : ['neo-chat-part-file-details'],
                    weight     : 20
                }
            }
        },
        /**
         * Uses base layout so `preview` and `details` size intrinsically via CSS flexbox.
         * @member {Object|String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * Opts into locale-provider notifications so sizes and labels update on live locale changes.
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * File message part rendered by this component (`{id, type: 'file', name, mimeType, size, url}`).
         * Uses reference equality without cloning so untouched parts skip redraws cleanly.
         * @member {Object|null} part_={[isDescriptor]: true, blueprint: false, clone: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        part_: {
            [isDescriptor]: true,
            blueprint     : false,
            clone         : 'none',
            isEqual       : (a, b) => a === b,
            value         : null
        },
        /**
         * Deep-merged configuration overrides applied to the `preview` container slot via `[mergeFrom]`.
         * Not reactive; read when children are created.
         * @member {Object|null} previewConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        previewConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Owning message record reference, used to navigate sibling images in the same message.
         * @member {Object|null} record={[isDescriptor]: true, blueprint: false, value: null}
         */
        record: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : null
        },
        /**
         * Deep-merged lowercase file extension map classified as plain text / source code (`{ext: true}`).
         * Applications may add entries (e.g. `{swift: true, vue: true}`) without overriding {@link #getCategory}.
         * @member {Object} textExtensions_
         * @reactive
         */
        textExtensions_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                c    : true,
                cc   : true,
                cjs  : true,
                conf : true,
                cpp  : true,
                css  : true,
                csv  : true,
                env  : true,
                go   : true,
                h    : true,
                hpp  : true,
                htm  : true,
                html : true,
                ini  : true,
                java : true,
                js   : true,
                json : true,
                jsx  : true,
                kt   : true,
                less : true,
                log  : true,
                md   : true,
                mjs  : true,
                py   : true,
                rb   : true,
                rs   : true,
                scss : true,
                sh   : true,
                sql  : true,
                toml : true,
                ts   : true,
                tsv  : true,
                tsx  : true,
                txt  : true,
                xhtml: true,
                xml  : true,
                yaml : true,
                yml  : true
            }
        },
        /**
         * Deep-merged lowercase MIME type map classified as plain text / source code (`{mime: true}`).
         * Applications may add entries without overriding {@link #getCategory}.
         * @member {Object} textMimeTypes_
         * @reactive
         */
        textMimeTypes_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                'application/ecmascript'  : true,
                'application/javascript'  : true,
                'application/json'        : true,
                'application/ld+json'     : true,
                'application/sql'         : true,
                'application/toml'        : true,
                'application/typescript'  : true,
                'application/x-javascript': true,
                'application/x-ndjson'    : true,
                'application/x-sh'        : true,
                'application/x-yaml'      : true,
                'application/xhtml+xml'   : true,
                'application/xml'         : true
            }
        },
        /**
         * Per-type custom viewer configs keyed by exact MIME type (e.g. `'image/png'`) or category
         * (`'image'`, `'text'`, `'pdf'`, `'generic'`). Deep-merged so apps add one viewer and keep the rest.
         * @member {Object} viewers_={[isDescriptor]: true, merge: 'deep', value: {}}
         * @reactive
         */
        viewers_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {}
        }
    }

    /**
     * Currently active large-view modal dialog instance, if open.
     * @member {Neo.dialog.Base|null} #dialog=null
     * @private
     */
    #dialog = null
    /**
     * Active gallery list and index while the image lightbox dialog is open.
     * @member {Object|null} #dialogGallery=null
     * @private
     */
    #dialogGallery = null
    /**
     * Element id that should receive focus when the large-view dialog closes.
     * @member {String|null} #dialogReturnFocusId=null
     * @private
     */
    #dialogReturnFocusId = null
    /**
     * Bounded text fetched on demand for the large text modal viewer.
     * @member {String|null} #dialogText=null
     * @private
     */
    #dialogText = null
    /**
     * True when the file exceeded {@link #maxDialogBytes} or {@link #maxDialogChars} in the large text modal.
     * @member {Boolean} #dialogTextTruncated=false
     * @private
     */
    #dialogTextTruncated = false
    /**
     * Active `AbortController` instances for in-flight fetches, canceled on part swap or destroy.
     * @member {Set<AbortController>} #fetchControllers=new Set()
     * @private
     */
    #fetchControllers = new Set()
    /**
     * Active image preview component inside `preview` when rendering a built-in image card.
     * @member {Neo.component.Image|null} #imageCmp=null
     * @private
     */
    #imageCmp = null
    /**
     * Load state for the built-in image preview (`'idle'`, `'loading'`, `'loaded'`, `'error'`).
     * @member {String} #imageState='idle'
     * @private
     */
    #imageState = 'idle'
    /**
     * Monotonic generation counter invalidating stale async fetches across part swaps.
     * @member {Number} #loadGeneration=0
     * @private
     */
    #loadGeneration = 0
    /**
     * Set of App-worker `blob:` URLs allocated by this instance, revoked on part swap or destroy.
     * @member {Set<String>} #ownedBlobUrls=new Set()
     * @private
     */
    #ownedBlobUrls = new Set()
    /**
     * Safe external-open URL for PDF parts (foreign `http:`/`https:`, or component-owned `application/pdf` `blob:` URL).
     * @member {String|null} #pdfOpenUrl=null
     * @private
     */
    #pdfOpenUrl = null
    /**
     * Pending image source deferred until `preview` mounts its local `load`/`error` listeners.
     * @member {String|null} #pendingImageSrc=null
     * @private
     */
    #pendingImageSrc = null
    /**
     * Safe display/fetch URL resolved against the active window address for the current part.
     * @member {String|null} #resolvedUrl=null
     * @private
     */
    #resolvedUrl = null
    /**
     * Bounded decoded text payload loaded for the inline card preview, or `null` when unavailable/binary.
     * @member {String|null} #textContent=null
     * @private
     */
    #textContent = null
    /**
     * True when the underlying text source had more bytes beyond {@link #maxPreviewBytes}.
     * @member {Boolean} #textHasMoreBytes=false
     * @private
     */
    #textHasMoreBytes = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {click: me.onOpenClick, delegate: '.neo-chat-part-file-open', scope: me}
        ])
    }

    /**
     * @summary Aborts all in-flight fetches owned by this component instance.
     * @protected
     */
    abortActiveFetches() {
        let me = this;

        for (let controller of me.#fetchControllers) {
            try {
                controller.abort()
            } catch {}
        }

        me.#fetchControllers.clear()
    }

    /**
     * @summary Re-classifies and redraws when {@link #imageExtensions} changes at runtime.
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetImageExtensions(value, oldValue) {
        if (oldValue !== undefined && this.isConstructed) {
            this.syncAll()
        }
    }

    /**
     * @summary Cancels in-flight fetches, revokes owned blob URLs, closes any stale modal, and re-renders on {@link #part} swap.
     * @param {Object|null} value    Incoming file part
     * @param {Object|null} oldValue Previous file part
     * @protected
     */
    afterSetPart(value, oldValue) {
        let me = this;

        me.#loadGeneration++;
        me.abortActiveFetches();
        me.closeLargeView(false);
        me.revokeOwnedBlobUrls();
        me.#dialogText          = null;
        me.#dialogTextTruncated = false;
        me.#imageState          = 'idle';
        me.#pdfOpenUrl          = null;
        me.#pendingImageSrc     = null;
        me.#resolvedUrl         = null;
        me.#textContent         = null;
        me.#textHasMoreBytes    = false;

        if (me.isConstructed) {
            me.syncAll()
        }
    }

    /**
     * @summary Re-classifies and redraws when {@link #textExtensions} changes at runtime.
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetTextExtensions(value, oldValue) {
        if (oldValue !== undefined && this.isConstructed) {
            this.syncAll()
        }
    }

    /**
     * @summary Re-classifies and redraws when {@link #textMimeTypes} changes at runtime.
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetTextMimeTypes(value, oldValue) {
        if (oldValue !== undefined && this.isConstructed) {
            this.syncAll()
        }
    }

    /**
     * @summary Re-reconciles the preview viewer when {@link #viewers} changes at runtime.
     * @param {Object} value    New viewer map
     * @param {Object} oldValue Previous viewer map
     * @protected
     */
    afterSetViewers(value, oldValue) {
        if (oldValue !== undefined && this.isConstructed) {
            this.syncAll()
        }
    }

    /**
     * @summary Closes any old-window modal and refreshes window-scoped relative URLs when moving windows.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let me = this;

        if (oldValue !== undefined && value !== oldValue && me.isConstructed) {
            me.closeLargeView(false);
            me.syncAll()
        }
    }

    /**
     * @summary Slices a text payload to at most {@link #maxPreviewLines} lines and {@link #maxPreviewChars} characters
     * without splitting the entire string into an unbounded line array.
     * @param {String}  text         Decoded preview text
     * @param {Boolean} hasMoreBytes True when the source stream extended past {@link #maxPreviewBytes}
     * @returns {{snippet: String, truncated: Boolean}}
     * @protected
     */
    buildTextSnippet(text, hasMoreBytes) {
        let {maxPreviewChars, maxPreviewLines} = this.constructor,
            len                                = text.length,
            limit                              = Math.min(len, maxPreviewChars),
            lines                              = 1,
            cut                                = limit,
            truncated                          = hasMoreBytes || len > maxPreviewChars,
            i;

        for (i = 0; i < limit; i++) {
            if (text.charCodeAt(i) === 10) {
                if (lines >= maxPreviewLines) {
                    cut       = (i > 0 && text.charCodeAt(i - 1) === 13) ? i - 1 : i;
                    truncated = true;
                    break
                }

                lines++
            }
        }

        return {
            snippet: cut < len ? text.slice(0, cut) : text,
            truncated
        }
    }

    /**
     * @summary Closes any open large-view dialog and optionally restores focus to the initiating trigger.
     * @param {Boolean} [restoreFocus=true] True restores DOM focus to the file trigger element
     * @protected
     */
    closeLargeView(restoreFocus=true) {
        let me       = this,
            dialog   = me.#dialog,
            returnId = me.#dialogReturnFocusId;

        me.#dialog              = null;
        me.#dialogGallery       = null;
        me.#dialogReturnFocusId = null;

        if (dialog && !dialog.isDestroying && !dialog.isDestroyed) {
            dialog.close(false)
        }

        if (restoreFocus && returnId) {
            me.focusElement(returnId)
        }
    }

    /**
     * @summary Allocates an App-worker `blob:` URL and registers it for deterministic revocation.
     * @param {Blob} blob Blob payload
     * @returns {String|null}
     * @protected
     */
    createObjectUrl(blob) {
        if (typeof URL?.createObjectURL !== 'function' || !(blob instanceof Blob)) {
            return null
        }

        let url = URL.createObjectURL(blob);

        this.#ownedBlobUrls.add(url);
        return url
    }

    /**
     * @summary Decodes a `data:` URL into bounded raw bytes, reporting whether the payload exceeded `maxBytes`.
     * @param {String}      url             Candidate `data:` URL
     * @param {Number|null} [maxBytes=null] Optional byte ceiling (`null` reads all bytes)
     * @returns {{bytes: Uint8Array, hasMore: Boolean}|null}
     * @protected
     */
    decodeDataUrlBytes(url, maxBytes=null) {
        if (typeof url !== 'string' || !/^data:/i.test(url)) {
            return null
        }

        let commaIndex = url.indexOf(',');

        if (commaIndex === -1) {
            return null
        }

        let meta = url.slice(5, commaIndex).toLowerCase(),
            body = url.slice(commaIndex + 1);

        try {
            if (meta.includes(';base64')) {
                let compact   = body.replace(/\s+/g, ''),
                    sliceBody = compact,
                    hasMore   = false;

                if (Number.isFinite(maxBytes) && maxBytes >= 0) {
                    let neededChars = Math.ceil((maxBytes + 1) / 3) * 4;

                    if (compact.length > neededChars) {
                        sliceBody = compact.slice(0, neededChars);
                        hasMore   = true
                    }
                }

                let binary = atob(sliceBody),
                    len    = Number.isFinite(maxBytes) ? Math.min(binary.length, maxBytes) : binary.length,
                    bytes  = new Uint8Array(len),
                    i;

                if (Number.isFinite(maxBytes) && binary.length > maxBytes) {
                    hasMore = true
                }

                for (i = 0; i < len; i++) {
                    bytes[i] = binary.charCodeAt(i)
                }

                return {bytes, hasMore}
            }

            let decoded = decodeURIComponent(body),
                encoded = new TextEncoder().encode(decoded);

            if (Number.isFinite(maxBytes) && encoded.length > maxBytes) {
                return {bytes: encoded.subarray(0, maxBytes), hasMore: true}
            }

            return {bytes: encoded, hasMore: false}
        } catch {
            return null
        }
    }

    /**
     * @summary Decodes inline `data:` URL payloads into bounded UTF-8 text when non-binary.
     * @param {String} url      Candidate `data:` URL
     * @param {Number} maxBytes Maximum bytes to decode
     * @returns {{hasMore: Boolean, text: String}|null}
     * @protected
     */
    decodeDataUrlText(url, maxBytes) {
        let me      = this,
            decoded = me.decodeDataUrlBytes(url, maxBytes);

        if (!decoded || me.isBinaryBytes(decoded.bytes)) {
            return null
        }

        let text = new TextDecoder('utf-8', {fatal: false}).decode(decoded.bytes);

        if (me.isBinaryContent(text)) {
            return null
        }

        return {hasMore: decoded.hasMore, text}
    }

    /**
     * @summary Aborts fetches, closes any active dialog, and revokes all component-owned `blob:` URLs before destroying.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me = this;

        me.#loadGeneration++;
        me.abortActiveFetches();
        me.closeLargeView(false);
        me.revokeOwnedBlobUrls();
        me.#imageCmp = null;

        super.destroy(...args)
    }

    /**
     * @summary Fetches up to {@link #maxDialogBytes} of a text attachment on demand when the large modal opens.
     * @param {String} url        Resolved URL to fetch
     * @param {Number} generation Expected load generation guarding against stale swaps
     * @returns {Promise<void>}
     * @protected
     */
    async fetchDialogText(url, generation) {
        let me                               = this,
            {maxDialogBytes, maxDialogChars} = me.constructor,
            result                           = await me.readBoundedBytes({generation, maxBytes: maxDialogBytes, url});

        if (!result || me.#loadGeneration !== generation || me.isDestroying || me.isDestroyed) {
            return
        }

        if (me.isBinaryBytes(result.bytes)) {
            return
        }

        let text      = new TextDecoder('utf-8', {fatal: false}).decode(result.bytes),
            truncated = result.hasMore || text.length > maxDialogChars;

        if (me.isBinaryContent(text)) {
            return
        }

        me.#dialogText          = text.length > maxDialogChars ? text.slice(0, maxDialogChars) : text;
        me.#dialogTextTruncated = truncated;
        me.syncDialogText()
    }

    /**
     * @summary Reads only the first {@link #maxPreviewBytes} of a text attachment stream for the inline card preview.
     * @param {String} url        Resolved URL to fetch
     * @param {Number} generation Expected load generation guarding against stale swaps
     * @returns {Promise<void>}
     * @protected
     */
    async fetchTextPreview(url, generation) {
        let me     = this,
            result = await me.readBoundedBytes({generation, maxBytes: me.constructor.maxPreviewBytes, url});

        if (!result || me.#loadGeneration !== generation || me.isDestroying || me.isDestroyed) {
            return
        }

        if (me.isBinaryBytes(result.bytes)) {
            me.#textContent      = null;
            me.#textHasMoreBytes = false;
            me.syncPreview();
            me.syncDetails();
            return
        }

        let text = new TextDecoder('utf-8', {fatal: false}).decode(result.bytes);

        if (me.isBinaryContent(text)) {
            me.#textContent      = null;
            me.#textHasMoreBytes = false
        } else {
            me.#textContent      = text;
            me.#textHasMoreBytes = result.hasMore
        }

        me.syncPreview();
        me.syncDetails()
    }

    /**
     * @summary Mounts local `load`/`error` listeners on the `<img>` node before applying deferred `src` so
     * instant loads and 404 errors cannot race listener registration.
     * @returns {Promise<void>}
     * @protected
     */
    async flushPendingImageLoad() {
        let me         = this,
            imgCmp     = me.#imageCmp,
            src        = me.#pendingImageSrc,
            generation = me.#loadGeneration;

        if (!imgCmp || imgCmp.isDestroying || imgCmp.isDestroyed || !src || !imgCmp.mounted) {
            return
        }

        me.#pendingImageSrc = null;

        DomEventManager.mountDomListeners(imgCmp);

        // One FIFO Main-thread round-trip guarantees `addDomListener` attached before `img.src` lands
        if (typeof imgCmp.getDomRect === 'function') {
            try {
                await imgCmp.getDomRect(imgCmp.id)
            } catch {
                // Ignore teardown race if window closed mid-mount
            }
        }

        if (
            me.#loadGeneration !== generation
            || me.isDestroying
            || me.isDestroyed
            || me.#imageCmp !== imgCmp
            || imgCmp.isDestroying
            || imgCmp.isDestroyed
        ) {
            return
        }

        imgCmp.src = src
    }

    /**
     * @summary Moves DOM focus back to an element in this component's active window.
     * @param {String} id Target DOM node id
     * @protected
     */
    focusElement(id) {
        if (!id || !Neo.main?.DomAccess?.focus) {
            return
        }

        Neo.main.DomAccess.focus({
            id,
            windowId: this.windowId
        })
    }

    /**
     * @summary Formats a byte count using {@link Neo.util.Format} (`name: 'unit'`) in the component's active locale.
     * @param {Number|null|undefined} bytes Byte size
     * @returns {String}
     * @protected
     */
    formatSize(bytes) {
        if (bytes === null || bytes === undefined || bytes === '') {
            return ''
        }

        let value = Number(bytes);

        if (!Number.isFinite(value) || value < 0) {
            return ''
        }

        let {sizeUnits} = this.constructor,
            unitIndex   = 0;

        while (value >= 1000 && unitIndex < sizeUnits.length - 1) {
            value /= 1000;
            unitIndex++
        }

        return Format.format({
            args     : [sizeUnits[unitIndex], {maximumFractionDigits: unitIndex === 0 ? 0 : 1, unitDisplay: 'short'}],
            component: this,
            name     : 'unit',
            value
        })
    }

    /**
     * @summary Omits internally composed preview/details children from authored blueprints.
     * @returns {undefined}
     * @protected
     */
    getAuthoredItems() {
        return undefined
    }

    /**
     * @summary Classifies a file part into `'image'`, `'text'`, `'pdf'`, or `'generic'`, routing HTML safely to `'text'`.
     * @param {Object|null} part File part object
     * @returns {String}
     * @protected
     */
    getCategory(part) {
        if (!part) {
            return 'generic'
        }

        let me   = this,
            mime = me.getNormalizedMimeType(part),
            ext  = me.getExtension(part.name || part.url || '');

        // HTML is never rendered inside the document; route strictly to escaped plain-text inspection
        if (mime === 'text/html' || mime === 'application/xhtml+xml' || ext === 'html' || ext === 'htm' || ext === 'xhtml') {
            return 'text'
        }

        if (mime === 'image/svg+xml' || ext === 'svg') {
            return 'image'
        }

        if (mime.startsWith('image/') || Boolean(me.imageExtensions?.[ext])) {
            return 'image'
        }

        if (mime === 'application/pdf' || ext === 'pdf') {
            return 'pdf'
        }

        if (mime.startsWith('text/') || Boolean(me.textMimeTypes?.[mime]) || Boolean(me.textExtensions?.[ext])) {
            return 'text'
        }

        return 'generic'
    }

    /**
     * @summary Extracts the display file name for a part with localized fallback.
     * @param {Object|null} part File part object
     * @returns {String}
     * @protected
     */
    getDisplayName(part) {
        let name = typeof part?.name === 'string' ? part.name.trim() : '';

        return name.length > 0 ? name : this.t('neo.chat.part.file.unnamed')
    }

    /**
     * @summary Extracts a lowercase file extension (without leading dot) from a file name or URL path.
     * @param {String} input File name or URL
     * @returns {String}
     * @protected
     */
    getExtension(input) {
        if (typeof input !== 'string' || input.length === 0 || /^data:/i.test(input) || /^blob:/i.test(input)) {
            return ''
        }

        let clean = input.split(/[?#]/)[0],
            dot   = clean.lastIndexOf('.');

        if (dot === -1 || dot === clean.length - 1) {
            return ''
        }

        return clean.slice(dot + 1).toLowerCase()
    }

    /**
     * @summary Returns all image file parts belonging to the owning message record for lightbox arrow navigation.
     * @returns {Object[]}
     * @protected
     */
    getMessageImageParts() {
        let me    = this,
            parts = me.record?.parts;

        if (!Array.isArray(parts)) {
            return me.part ? [me.part] : []
        }

        let images = parts.filter(item => item?.type === 'file' && me.getCategory(item) === 'image');

        return images.length > 0 ? images : (me.part ? [me.part] : [])
    }

    /**
     * @summary Extracts the normalized lowercase media type from `part.mimeType` or a `data:` URL header.
     * @param {Object|null} part File part object
     * @returns {String}
     * @protected
     */
    getNormalizedMimeType(part) {
        let raw = typeof part?.mimeType === 'string' ? part.mimeType.split(';')[0].trim().toLowerCase() : '';

        if (raw) {
            return raw
        }

        if (typeof part?.url === 'string' && /^data:/i.test(part.url)) {
            let match = /^data:([^;,]+)/i.exec(part.url);

            if (match) {
                return match[1].trim().toLowerCase()
            }
        }

        return ''
    }

    /**
     * @summary Returns the number of currently active component-owned `blob:` URLs (diagnostic/testing seam).
     * @returns {Number}
     */
    getOwnedBlobUrlCount() {
        return this.#ownedBlobUrls.size
    }

    /**
     * @summary Resolves any relative or absolute URL against the active window address and allows only
     * `http:`, `https:`, `blob:`, and `data:` schemes (blocking `javascript:`, `vbscript:`, `file:`, etc.).
     * @param {String|null|undefined} url Candidate URL
     * @returns {String|null}
     * @protected
     */
    getSafeUrl(url) {
        if (typeof url !== 'string') {
            return null
        }

        let trimmed = url.trim();

        if (trimmed.length === 0) {
            return null
        }

        let winHref  = this.getWindowHref(),
            baseHref = winHref || 'https://neo.local/',
            parsed;

        try {
            parsed = new URL(trimmed, baseHref)
        } catch {
            return null
        }

        if (
            parsed.protocol !== 'http:'
            && parsed.protocol !== 'https:'
            && parsed.protocol !== 'blob:'
            && parsed.protocol !== 'data:'
        ) {
            return null
        }

        if (parsed.protocol === 'blob:' || parsed.protocol === 'data:') {
            return trimmed
        }

        if (winHref) {
            return parsed.href
        }

        return /^(https?:|\/\/)/i.test(trimmed) ? parsed.href : trimmed
    }

    /**
     * @summary Resolves the DOM id of the interactive element that opens the large preview and receives focus on close.
     * @returns {String}
     * @protected
     */
    getTriggerId() {
        return `${this.id}__open-trigger`
    }

    /**
     * @summary Resolves a custom viewer component config from {@link #viewers} for `part`, or `null` for built-in previews.
     * Subclasses may override this seam without copying methods.
     * @param {Object|null} part File part object
     * @returns {Object|null}
     * @protected
     */
    getViewerConfig(part) {
        let me      = this,
            viewers = me.viewers;

        if (!part || !Neo.isObject(viewers)) {
            return null
        }

        let mime     = me.getNormalizedMimeType(part),
            category = me.getCategory(part),
            entry    = (mime && viewers[mime]) || viewers[category] || null,
            config;

        if (!entry) {
            return null
        }

        if (Neo.typeOf(entry) === 'NeoClass') {
            config = {module: entry}
        } else if (Neo.isObject(entry)) {
            config = Neo.clone(entry, true, true)
        } else {
            return null
        }

        delete config.id;
        delete config.reference;

        return config
    }

    /**
     * @summary Returns the hosting browser window's `http:`/`https:` URL (never the App worker script path), or `null`.
     * @returns {String|null}
     * @protected
     */
    getWindowHref() {
        let winConfig = Neo.windowConfigs?.[this.windowId] || Neo.config,
            winUrl    = winConfig?.url?.base || winConfig?.url?.href;

        if (typeof winUrl === 'string' && /^https?:/i.test(winUrl)) {
            return winUrl
        }

        let loc = globalThis.location?.href;

        if (typeof loc === 'string' && /^https?:/i.test(loc) && !/\/src\/worker\//i.test(loc)) {
            return loc
        }

        return null
    }

    /**
     * @summary Checks whether a raw byte buffer appears to contain non-text binary data.
     * @param {Uint8Array} bytes Raw bytes
     * @returns {Boolean}
     * @protected
     */
    isBinaryBytes(bytes) {
        let sampleLen = Math.min(bytes.length, 4096),
            control   = 0,
            byte, i;

        for (i = 0; i < sampleLen; i++) {
            byte = bytes[i];

            if (byte === 0) {
                return true
            }

            if (byte < 7 || (byte > 14 && byte < 32)) {
                control++
            }
        }

        return sampleLen > 0 && (control / sampleLen) > 0.1
    }

    /**
     * @summary Checks whether a decoded string contains NUL bytes or excessive non-printable control characters.
     * @param {String} text Candidate text content
     * @returns {Boolean}
     * @protected
     */
    isBinaryContent(text) {
        if (typeof text !== 'string') {
            return true
        }

        let sampleLen = Math.min(text.length, 4096),
            control   = 0,
            code, i;

        for (i = 0; i < sampleLen; i++) {
            code = text.charCodeAt(i);

            if (code === 0) {
                return true
            }

            if (code < 7 || (code > 14 && code < 32)) {
                control++
            }
        }

        return sampleLen > 0 && (control / sampleLen) > 0.1
    }

    /**
     * @summary Returns true when a resolved `http:`/`https:` or relative URL belongs to the hosting window's origin.
     * @param {String|null} url Safe URL
     * @returns {Boolean}
     * @protected
     */
    isSameOriginUrl(url) {
        if (typeof url !== 'string' || url.length === 0 || /^blob:/i.test(url) || /^data:/i.test(url)) {
            return false
        }

        let winHref = this.getWindowHref();

        if (!winHref) {
            return !/^https?:\/\//i.test(url)
        }

        try {
            return new URL(url, winHref).origin === new URL(winHref).origin
        } catch {
            return false
        }
    }

    /**
     * @summary Steps to the previous or next sibling image while the large image dialog is open.
     * @param {Number} delta Step offset (`-1` or `+1`)
     * @protected
     */
    navigateDialogImage(delta) {
        let me      = this,
            gallery = me.#dialogGallery,
            dialog  = me.#dialog;

        if (!gallery || !dialog || dialog.isDestroying || dialog.isDestroyed || gallery.items.length <= 1) {
            return
        }

        let len = gallery.items.length;

        gallery.index = (gallery.index + delta + len) % len;
        me.syncDialogImage()
    }

    /**
     * @summary Synchronizes initial preview and details once construction configs settle.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        this.syncAll()
    }

    /**
     * @summary Handles Arrow navigation keys inside the open large-view modal dialog.
     * @param {Object} data Keydown payload
     * @protected
     */
    onDialogKeyDown(data) {
        if (data.key === 'ArrowRight') {
            this.navigateDialogImage(1)
        } else if (data.key === 'ArrowLeft') {
            this.navigateDialogImage(-1)
        }
    }

    /**
     * @summary Transitions the image preview into its broken-image fallback ("Not available") on `error`.
     * @protected
     */
    onImageError() {
        let me = this;

        if (me.isDestroying || me.isDestroyed || me.#imageState === 'error') {
            return
        }

        me.#imageState = 'error';
        me.toggleCls('neo-loading', false);
        me.toggleCls('neo-broken', true);
        me.syncPreview();
        me.syncDetails()
    }

    /**
     * @summary Marks the image preview loaded when the underlying `<img>` finishes decoding.
     * @protected
     */
    onImageLoad() {
        let me = this;

        if (me.isDestroying || me.isDestroyed || me.#imageState === 'loaded') {
            return
        }

        me.#imageState = 'loaded';
        me.toggleCls('neo-loading', false);
        me.toggleCls('neo-broken', false)
    }

    /**
     * @summary Re-renders localized labels and formatted file sizes on live locale switches.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.syncPreview();
            me.syncDetails();
            me.syncDialogImage();
            me.syncDialogText()
        }
    }

    /**
     * @summary Opens the large modal preview for image or text/code parts.
     * @protected
     */
    onOpenClick() {
        this.openLargeView()
    }

    /**
     * @summary Opens a modal {@link Neo.dialog.Base} in the current window showing the full image gallery or bounded text.
     * @protected
     */
    openLargeView() {
        let me       = this,
            part     = me.part,
            category = me.getCategory(part);

        if (!part || (category !== 'image' && category !== 'text')) {
            return
        }

        if (category === 'image' && me.#imageState === 'error') {
            return
        }

        if (category === 'text' && typeof me.#textContent !== 'string') {
            return
        }

        me.closeLargeView(false);

        let returnFocusId = me.getTriggerId();

        me.#dialogReturnFocusId = returnFocusId;

        if (category === 'image') {
            let items = me.getMessageImageParts(),
                index = items.findIndex(item => item === part || (part.id && item.id === part.id));

            me.#dialogGallery = {
                index: index >= 0 ? index : 0,
                items
            };

            let currentUrl = me.resolvePartUrl(items[me.#dialogGallery.index]),
                multi      = items.length > 1,
                counter    = me.t('neo.chat.part.file.imageCounter', {
                    index: me.#dialogGallery.index + 1,
                    total: items.length
                });

            me.#dialog = Neo.create(Dialog, {
                appName    : me.appName,
                closeAction: 'close',
                cls        : ['neo-chat-part-file-dialog', 'neo-chat-part-file-dialog-image'],
                draggable  : false,
                modal      : true,
                resizable  : false,
                title      : me.getDisplayName(items[me.#dialogGallery.index]),
                trapFocus  : true,
                windowId   : me.windowId,

                domListeners: [{
                    keydown: me.onDialogKeyDown,
                    scope  : me
                }],

                listeners: {
                    close: () => {
                        let targetId = me.#dialogReturnFocusId;

                        me.#dialog              = null;
                        me.#dialogGallery       = null;
                        me.#dialogReturnFocusId = null;
                        me.focusElement(targetId)
                    }
                },

                items: [{
                    module : Container,
                    baseCls: ['neo-chat-part-file-lightbox-stage', 'neo-container'],
                    layout : 'base',
                    items  : [{
                        module   : Image,
                        alt      : me.getDisplayName(items[me.#dialogGallery.index]),
                        cls      : ['neo-chat-part-file-lightbox-image'],
                        reference: 'lightbox-image',
                        src      : currentUrl
                    }]
                }, ...(multi ? [{
                    module : Container,
                    baseCls: ['neo-chat-part-file-lightbox-nav', 'neo-container'],
                    layout : {align: 'center', ntype: 'hbox', pack: 'center'},
                    items  : [{
                        module   : Button,
                        ariaLabel: me.t('neo.chat.part.file.previousImage'),
                        cls      : ['neo-chat-part-file-nav-prev'],
                        handler  : () => me.navigateDialogImage(-1),
                        text     : me.t('neo.chat.part.file.previousImage'),
                        ui       : 'secondary'
                    }, {
                        module   : Component,
                        baseCls  : ['neo-chat-part-file-nav-counter'],
                        reference: 'lightbox-counter',
                        text     : counter
                    }, {
                        module   : Button,
                        ariaLabel: me.t('neo.chat.part.file.nextImage'),
                        cls      : ['neo-chat-part-file-nav-next'],
                        handler  : () => me.navigateDialogImage(1),
                        text     : me.t('neo.chat.part.file.nextImage'),
                        ui       : 'secondary'
                    }]
                }] : [])]
            });

            return
        }

        let {maxDialogBytes, maxDialogChars} = me.constructor,
            needsFetch                       = false;

        if (me.#dialogText === null) {
            if (me.#textHasMoreBytes && me.#resolvedUrl) {
                if (/^data:/i.test(me.#resolvedUrl)) {
                    let full = me.decodeDataUrlText(me.#resolvedUrl, maxDialogBytes);

                    if (full) {
                        me.#dialogText          = full.text.length > maxDialogChars ? full.text.slice(0, maxDialogChars) : full.text;
                        me.#dialogTextTruncated = full.hasMore || full.text.length > maxDialogChars
                    }
                } else {
                    needsFetch = true
                }
            }

            if (me.#dialogText === null) {
                me.#dialogText          = me.#textContent.length > maxDialogChars ? me.#textContent.slice(0, maxDialogChars) : me.#textContent;
                me.#dialogTextTruncated = me.#textHasMoreBytes || me.#textContent.length > maxDialogChars
            }
        }

        me.#dialog = Neo.create(Dialog, {
            appName    : me.appName,
            closeAction: 'close',
            cls        : ['neo-chat-part-file-dialog', 'neo-chat-part-file-dialog-text'],
            draggable  : false,
            modal      : true,
            resizable  : false,
            title      : me.getDisplayName(part),
            trapFocus  : true,
            windowId   : me.windowId,

            listeners: {
                close: () => {
                    let targetId = me.#dialogReturnFocusId;

                    me.#dialog              = null;
                    me.#dialogReturnFocusId = null;
                    me.focusElement(targetId)
                }
            },

            items: [{
                module   : Component,
                baseCls  : ['neo-chat-part-file-dialog-code'],
                reference: 'dialog-code',
                vdom     : {
                    tag: 'pre',
                    cn : [{
                        tag : 'code',
                        text: me.#dialogText
                    }]
                }
            }, {
                module   : Component,
                baseCls  : ['neo-chat-part-file-dialog-footer'],
                hidden   : !me.#dialogTextTruncated,
                reference: 'dialog-footer',
                vdom     : {cn: []}
            }]
        });

        me.syncDialogText();

        if (needsFetch && me.#resolvedUrl) {
            me.fetchDialogText(me.#resolvedUrl, me.#loadGeneration)
        }
    }

    /**
     * @summary Fetches bytes of a `blob:` or same-origin PDF and wraps them in a fresh `application/pdf` Blob URL
     * so HTML served under a PDF claim never executes script in the app's origin.
     * @param {String} url        Resolved `blob:` or same-origin URL
     * @param {Number} generation Expected load generation guarding against stale swaps
     * @returns {Promise<void>}
     * @protected
     */
    async prepareSafePdfUrl(url, generation) {
        let me = this;

        if (typeof fetch !== 'function' || typeof Blob !== 'function') {
            return
        }

        let controller = typeof AbortController === 'function' ? new AbortController() : null;

        if (controller) {
            me.#fetchControllers.add(controller)
        }

        try {
            let response = await fetch(url, controller ? {signal: controller.signal} : undefined);

            if (!response.ok || me.#loadGeneration !== generation || me.isDestroying || me.isDestroyed) {
                return
            }

            let buffer = await response.arrayBuffer();

            if (me.#loadGeneration !== generation || me.isDestroying || me.isDestroyed) {
                return
            }

            let safeBlob = new Blob([buffer], {type: 'application/pdf'}),
                blobUrl  = me.createObjectUrl(safeBlob);

            if (blobUrl) {
                me.#pdfOpenUrl = blobUrl;
                me.syncDetails()
            }
        } catch {
            // Leave Download available when PDF bytes cannot be wrapped
        } finally {
            if (controller) {
                me.#fetchControllers.delete(controller)
            }
        }
    }

    /**
     * @summary Reads at most `maxBytes` from `url` via streaming `ReadableStream` reader and cancels the stream
     * immediately once the limit is reached so multi-megabyte attachments are never read in full.
     * @param {Object} data
     * @param {Number} data.generation Expected load generation guarding against stale swaps
     * @param {Number} data.maxBytes   Maximum bytes to retain
     * @param {String} data.url        Resolved URL to fetch
     * @returns {Promise<{bytes: Uint8Array, hasMore: Boolean}|null>}
     * @protected
     */
    async readBoundedBytes({generation, maxBytes, url}) {
        let me = this;

        if (typeof fetch !== 'function') {
            return null
        }

        let controller = typeof AbortController === 'function' ? new AbortController() : null;

        if (controller) {
            me.#fetchControllers.add(controller)
        }

        try {
            let response = await fetch(url, controller ? {signal: controller.signal} : undefined);

            if (!response.ok || me.#loadGeneration !== generation || me.isDestroying || me.isDestroyed) {
                return null
            }

            if (typeof response.body?.getReader === 'function') {
                let reader  = response.body.getReader(),
                    chunks  = [],
                    total   = 0,
                    hasMore = false;

                try {
                    while (true) {
                        let {done, value} = await reader.read();

                        if (done) {
                            break
                        }

                        if (me.#loadGeneration !== generation || me.isDestroying || me.isDestroyed) {
                            await reader.cancel().catch(() => {});
                            return null
                        }

                        if (value && value.byteLength > 0) {
                            let remaining = maxBytes - total;

                            if (value.byteLength > remaining) {
                                if (remaining > 0) {
                                    chunks.push(value.subarray(0, remaining));
                                    total += remaining
                                }

                                hasMore = true;
                                await reader.cancel().catch(() => {});
                                controller?.abort();
                                break
                            }

                            chunks.push(value);
                            total += value.byteLength
                        }
                    }
                } finally {
                    reader.releaseLock?.()
                }

                let merged = new Uint8Array(total),
                    offset = 0;

                for (let chunk of chunks) {
                    merged.set(chunk, offset);
                    offset += chunk.byteLength
                }

                return {bytes: merged, hasMore}
            }

            let buffer = await response.arrayBuffer();

            if (me.#loadGeneration !== generation || me.isDestroying || me.isDestroyed) {
                return null
            }

            let full    = new Uint8Array(buffer),
                hasMore = full.byteLength > maxBytes;

            return {
                bytes: hasMore ? full.subarray(0, maxBytes) : full,
                hasMore
            }
        } catch {
            return null
        } finally {
            if (controller) {
                me.#fetchControllers.delete(controller)
            }
        }
    }

    /**
     * @summary Resolves the safe URL for `part` using only the canonical `part.url` field.
     * @param {Object|null} part File part object
     * @returns {String|null}
     * @protected
     */
    resolvePartUrl(part) {
        return part ? this.getSafeUrl(part.url) : null
    }

    /**
     * @summary Revokes a single `blob:` URL via `URL.revokeObjectURL`. Subclasses/tests may override this seam.
     * @param {String} url Blob URL to revoke
     * @protected
     */
    revokeObjectUrl(url) {
        if (typeof URL?.revokeObjectURL === 'function') {
            URL.revokeObjectURL(url)
        }
    }

    /**
     * @summary Revokes every `blob:` URL created by this instance and clears the ownership ledger.
     * @protected
     */
    revokeOwnedBlobUrls() {
        let me = this;

        if (me.#ownedBlobUrls.size === 0) {
            return
        }

        for (let url of me.#ownedBlobUrls) {
            me.revokeObjectUrl(url)
        }

        me.#ownedBlobUrls.clear()
    }

    /**
     * @summary Reconciles resolved URL, safe PDF handle, bounded text preview, and metadata/actions for {@link #part}.
     * @protected
     */
    syncAll() {
        let me       = this,
            part     = me.part,
            category = me.getCategory(part);

        me.#resolvedUrl      = me.resolvePartUrl(part);
        me.#pdfOpenUrl       = null;
        me.#textContent      = null;
        me.#textHasMoreBytes = false;

        if (category === 'text' && me.#resolvedUrl && /^data:/i.test(me.#resolvedUrl)) {
            let inline = me.decodeDataUrlText(me.#resolvedUrl, me.constructor.maxPreviewBytes);

            if (inline) {
                me.#textContent      = inline.text;
                me.#textHasMoreBytes = inline.hasMore
            }
        } else if (category === 'pdf' && me.#resolvedUrl) {
            if (/^data:/i.test(me.#resolvedUrl)) {
                let decoded = me.decodeDataUrlBytes(me.#resolvedUrl);

                if (decoded && typeof Blob === 'function') {
                    me.#pdfOpenUrl = me.createObjectUrl(new Blob([decoded.bytes], {type: 'application/pdf'}))
                }
            } else if (!/^blob:/i.test(me.#resolvedUrl) && !me.isSameOriginUrl(me.#resolvedUrl)) {
                me.#pdfOpenUrl = me.#resolvedUrl
            }
        }

        me.toggleCls('neo-broken', false);
        me.toggleCls('neo-loading', false);

        me.syncPreview();
        me.syncDetails();

        if (
            category === 'text'
            && me.#textContent === null
            && me.#resolvedUrl
            && !/^data:/i.test(me.#resolvedUrl)
            && !me.getViewerConfig(part)
        ) {
            me.fetchTextPreview(me.#resolvedUrl, me.#loadGeneration)
        } else if (
            category === 'pdf'
            && me.#pdfOpenUrl === null
            && me.#resolvedUrl
            && (/^blob:/i.test(me.#resolvedUrl) || me.isSameOriginUrl(me.#resolvedUrl))
            && !me.getViewerConfig(part)
        ) {
            me.prepareSafePdfUrl(me.#resolvedUrl, me.#loadGeneration)
        }
    }

    /**
     * @summary Synchronizes the metadata row (file name, MIME type, localized size) and safe actions inside `details`.
     * @protected
     */
    syncDetails() {
        let me      = this,
            details = me.getReference('details'),
            part    = me.part;

        if (!details || details.isDestroying || details.isDestroyed) {
            return
        }

        let root = details.getVdomRoot();

        if (!part) {
            root.cn = [];
            details.update();
            return
        }

        let category      = me.getCategory(part),
            name          = me.getDisplayName(part),
            mime          = me.getNormalizedMimeType(part),
            sizeText      = me.formatSize(part.size),
            metaParts     = [mime, sizeText].filter(Boolean),
            actions       = [],
            canOpenDialog = (category === 'image' && me.#imageState !== 'error' && Boolean(me.#resolvedUrl))
                || (category === 'text' && typeof me.#textContent === 'string'),
            canOpenPdf    = category === 'pdf' && Boolean(me.#pdfOpenUrl),
            hasPreviewBtn = category === 'image' && me.#imageState !== 'error' && Boolean(me.#resolvedUrl) && !me.getViewerConfig(part),
            triggerId     = me.getTriggerId();

        if (canOpenDialog) {
            let openBtn = {
                tag : 'button',
                cls : ['neo-chat-part-file-action', 'neo-chat-part-file-open'],
                text: me.t('neo.chat.part.file.open'),
                type: 'button'
            };

            if (!hasPreviewBtn) {
                openBtn.id = triggerId
            }

            actions.push(openBtn)
        } else if (canOpenPdf) {
            actions.push({
                tag   : 'a',
                cls   : ['neo-chat-part-file-action', 'neo-chat-part-file-external'],
                href  : me.#pdfOpenUrl,
                rel   : 'noopener noreferrer',
                target: '_blank',
                text  : me.t('neo.chat.part.file.open')
            })
        }

        if (me.#resolvedUrl) {
            actions.push({
                tag     : 'a',
                cls     : ['neo-chat-part-file-action', 'neo-chat-part-file-download'],
                download: name,
                href    : me.#resolvedUrl,
                rel     : 'noopener noreferrer',
                target  : '_blank',
                text    : me.t('neo.chat.part.file.download')
            })
        }

        root.cn = [
            {cls: ['neo-chat-part-file-meta'], cn: [
                {tag: 'span', cls: ['neo-chat-part-file-name'], text: name},
                ...(metaParts.length > 0 ? [{
                    tag : 'span',
                    cls : ['neo-chat-part-file-info'],
                    text: metaParts.join(' · ')
                }] : [])
            ]},
            ...(actions.length > 0 ? [{cls: ['neo-chat-part-file-actions'], cn: actions}] : [])
        ];

        details.update()
    }

    /**
     * @summary Updates the active image lightbox dialog's title, image source, and counter after navigation or locale changes.
     * @protected
     */
    syncDialogImage() {
        let me      = this,
            dialog  = me.#dialog,
            gallery = me.#dialogGallery;

        if (!dialog || dialog.isDestroying || dialog.isDestroyed || !gallery) {
            return
        }

        let current    = gallery.items[gallery.index],
            imgCmp     = dialog.getReference('lightbox-image'),
            counterCmp = dialog.getReference('lightbox-counter'),
            name       = me.getDisplayName(current),
            url        = me.resolvePartUrl(current);

        dialog.title = name;

        if (imgCmp) {
            imgCmp.set({
                alt: name,
                src: url
            })
        }

        if (counterCmp) {
            counterCmp.text = me.t('neo.chat.part.file.imageCounter', {
                index: gallery.index + 1,
                total: gallery.items.length
            })
        }
    }

    /**
     * @summary Synchronizes the large text modal's code body and truncation/download footer.
     * @protected
     */
    syncDialogText() {
        let me     = this,
            dialog = me.#dialog;

        if (!dialog || dialog.isDestroying || dialog.isDestroyed || me.#dialogGallery) {
            return
        }

        let codeCmp   = dialog.getReference('dialog-code'),
            footerCmp = dialog.getReference('dialog-footer');

        if (codeCmp && typeof me.#dialogText === 'string') {
            codeCmp.getVdomRoot().cn = [{
                tag : 'code',
                text: me.#dialogText
            }];
            codeCmp.update()
        }

        if (footerCmp) {
            if (me.#dialogTextTruncated) {
                let name = me.getDisplayName(me.part);

                footerCmp.getVdomRoot().cn = [
                    {tag: 'span', cls: ['neo-chat-part-file-dialog-notice'], text: me.t('neo.chat.part.file.truncatedDialog')},
                    ...(me.#resolvedUrl ? [{
                        tag     : 'a',
                        cls     : ['neo-chat-part-file-action', 'neo-chat-part-file-download'],
                        download: name,
                        href    : me.#resolvedUrl,
                        rel     : 'noopener noreferrer',
                        target  : '_blank',
                        text    : me.t('neo.chat.part.file.download')
                    }] : [])
                ];
                footerCmp.hidden = false;
                footerCmp.update()
            } else {
                footerCmp.hidden = true
            }
        }
    }

    /**
     * @summary Rebuilds the `preview` container for custom viewers, fixed-box images, or bounded plain-text snippets.
     * @protected
     */
    syncPreview() {
        let me      = this,
            preview = me.getReference('preview'),
            part    = me.part;

        if (!preview || preview.isDestroying || preview.isDestroyed) {
            return
        }

        me.#imageCmp        = null;
        me.#pendingImageSrc = null;

        if (preview.items.length > 0) {
            preview.removeAll(true, true)
        }

        if (!part) {
            preview.hidden = true;
            return
        }

        let customConfig = me.getViewerConfig(part);

        if (customConfig) {
            customConfig.part   = part;
            customConfig.record = me.record;

            preview.insert(0, customConfig, true);
            preview.hidden      = false;
            preview.updateDepth = -1;
            preview.update();
            return
        }

        let category = me.getCategory(part),
            name     = me.getDisplayName(part);

        if (category === 'image') {
            if (me.#imageState === 'error' || !me.#resolvedUrl) {
                me.#imageState = 'error';
                me.toggleCls('neo-loading', false);
                me.toggleCls('neo-broken', true);

                preview.insert(0, {
                    module : Component,
                    baseCls: ['neo-chat-part-file-image-fallback'],
                    vdom   : {
                        cn: [
                            {tag: 'span', cls: ['neo-chat-part-file-fallback-name'],   text: name},
                            {tag: 'span', cls: ['neo-chat-part-file-fallback-status'], text: me.t('neo.chat.part.file.notAvailable')}
                        ]
                    }
                }, true);

                preview.hidden      = false;
                preview.updateDepth = -1;
                preview.update();
                return
            }

            let immediateSrc = Boolean(Neo.config.unitTestMode);

            if (me.#imageState === 'idle') {
                me.#imageState = 'loading';
                me.toggleCls('neo-loading', true)
            }

            let trigger = preview.insert(0, {
                module : Container,
                baseCls: ['neo-chat-part-file-image-trigger', 'neo-chat-part-file-open'],
                id     : me.getTriggerId(),
                layout : 'base',
                vdom   : {
                    tag         : 'button',
                    'aria-label': me.t('neo.chat.part.file.openPreview', {name}),
                    type        : 'button',
                    cn          : []
                },
                items: [{
                    module : Component,
                    baseCls: ['neo-chat-part-file-loading-status'],
                    text   : me.t('neo.chat.part.file.loading'),
                    vdom   : {tag: 'span'}
                }, {
                    module      : Image,
                    alt         : name,
                    cls         : ['neo-chat-part-file-image'],
                    src         : immediateSrc ? me.#resolvedUrl : null,
                    domListeners: [
                        {error: {fn: me.onImageError, local: true}, scope: me},
                        {load : {fn: me.onImageLoad,  local: true}, scope: me}
                    ]
                }]
            }, true);

            me.#imageCmp = trigger.items[1];

            if (!immediateSrc) {
                me.#pendingImageSrc = me.#resolvedUrl;
                me.#imageCmp.on('mounted', me.flushPendingImageLoad, me, {once: true})
            }

            preview.hidden      = false;
            preview.updateDepth = -1;
            preview.update();

            if (!immediateSrc && me.#imageCmp.mounted) {
                me.flushPendingImageLoad()
            }

            return
        }

        if (category === 'text' && typeof me.#textContent === 'string') {
            let {snippet, truncated} = me.buildTextSnippet(me.#textContent, me.#textHasMoreBytes);

            preview.insert(0, {
                module : Component,
                baseCls: ['neo-chat-part-file-text-preview'],
                vdom   : {
                    cn: [
                        {tag: 'pre', cls: ['neo-chat-part-file-snippet'], cn: [
                            {tag: 'code', text: snippet}
                        ]},
                        ...(truncated ? [{
                            cls : ['neo-chat-part-file-truncated'],
                            text: me.t('neo.chat.part.file.truncatedPreview')
                        }] : [])
                    ]
                }
            }, true);

            preview.hidden      = false;
            preview.updateDepth = -1;
            preview.update();
            return
        }

        preview.hidden = true
    }
}

Catalog.registerDefaults(File.i18n, 'Neo.chat.part.File');
export default Neo.setupClass(File);
