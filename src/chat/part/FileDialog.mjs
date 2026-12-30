import Button         from '../../button/Base.mjs';
import Component      from '../../component/Base.mjs';
import Container      from '../../container/Base.mjs';
import Dialog         from '../../dialog/Base.mjs';
import Image          from '../../component/Image.mjs';
import {isDescriptor} from '../../core/ConfigSymbols.mjs';

/**
 * @summary Modal large-view dialog for {@link Neo.chat.part.File}, lazy-loaded on first open.
 *
 * Presents either an image lightbox with sibling-message Arrow/button navigation (`mode: 'image'`) or a
 * bounded plain-text viewer (`mode: 'text'`) that streams up to {@link Neo.chat.part.File.maxDialogBytes}
 * on demand and offers a Download link whenever the attachment exceeds modal limits.
 *
 * @class Neo.chat.part.FileDialog
 * @extends Neo.dialog.Base
 */
class FileDialog extends Dialog {
    static config = {
        /**
         * @member {String} className='Neo.chat.part.FileDialog'
         * @protected
         */
        className: 'Neo.chat.part.FileDialog',
        /**
         * @member {String} ntype='chat-part-file-dialog'
         * @protected
         */
        ntype: 'chat-part-file-dialog',
        /**
         * @member {String[]} baseCls=['neo-chat-part-file-dialog','neo-dialog','neo-panel','neo-container']
         */
        baseCls: ['neo-chat-part-file-dialog', 'neo-dialog', 'neo-panel', 'neo-container'],
        /**
         * @member {Boolean} draggable=false
         * @reactive
         */
        draggable: false,
        /**
         * Owning {@link Neo.chat.part.File} component supplying URL resolution, naming, and bounded streaming.
         * @member {Neo.chat.part.File|null} filePart={[isDescriptor]: true, blueprint: false, value: null}
         */
        filePart: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : null
        },
        /**
         * Initial 0-based index into {@link #galleryItems} when opened in `'image'` mode.
         * @member {Number} galleryIndex=0
         */
        galleryIndex: 0,
        /**
         * Sibling image parts belonging to the same message record for Arrow navigation.
         * @member {Object[]|null} galleryItems={[isDescriptor]: true, blueprint: false, value: null}
         */
        galleryItems: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : null
        },
        /**
         * Initial text content already decoded for the inline card preview.
         * @member {String|null} initialText={[isDescriptor]: true, blueprint: false, value: null}
         */
        initialText: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : null
        },
        /**
         * True when the initial text preview was truncated relative to the underlying attachment.
         * @member {Boolean} initialTruncated=false
         */
        initialTruncated: false,
        /**
         * Expected load generation captured from {@link #filePart} to guard async text fetches.
         * @member {Number} loadGeneration=0
         */
        loadGeneration: 0,
        /**
         * Opts into locale-provider notifications so navigation buttons and truncation notices update live.
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * @member {Boolean} modal=true
         * @reactive
         */
        modal: true,
        /**
         * Active presentation mode (`'image'` or `'text'`).
         * @member {String} mode='image'
         */
        mode: 'image',
        /**
         * True when the large text dialog should stream up to `maxDialogBytes` from {@link #resolvedUrl}.
         * @member {Boolean} needsFetch=false
         */
        needsFetch: false,
        /**
         * File part currently being inspected.
         * @member {Object|null} part={[isDescriptor]: true, blueprint: false, value: null}
         */
        part: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : null
        },
        /**
         * @member {Boolean} resizable=false
         * @reactive
         */
        resizable: false,
        /**
         * Resolved safe URL for {@link #part}, used for on-demand text fetching and the Download link.
         * @member {String|null} resolvedUrl=null
         */
        resolvedUrl: null,
        /**
         * @member {Boolean} trapFocus=true
         * @reactive
         */
        trapFocus: true
    }

    /**
     * Bounded text displayed inside the large text viewer.
     * @member {String|null} #dialogText=null
     * @private
     */
    #dialogText = null
    /**
     * True when the attachment exceeded `maxDialogBytes` or `maxDialogChars`.
     * @member {Boolean} #dialogTextTruncated=false
     * @private
     */
    #dialogTextTruncated = false
    /**
     * Current 0-based index into {@link #galleryItems}.
     * @member {Number} #galleryIndex=0
     * @private
     */
    #galleryIndex = 0

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        if (me.mode === 'image') {
            me.addDomListeners([{
                keydown: me.onDialogKeyDown,
                scope  : me
            }])
        }
    }

    /**
     * @summary Builds the dialog child item descriptors for image lightbox or bounded text mode.
     * @returns {Object[]}
     * @protected
     */
    buildItems() {
        let me       = this,
            filePart = me.filePart;

        if (me.mode === 'image') {
            let items      = Array.isArray(me.galleryItems) ? me.galleryItems : (me.part ? [me.part] : []),
                current    = items[me.#galleryIndex] || me.part,
                currentUrl = filePart?.resolvePartUrl(current) || null,
                name       = filePart?.getDisplayName(current) || '',
                multi      = items.length > 1,
                counter    = me.t('neo.chat.part.file.imageCounter', {
                    index: me.#galleryIndex + 1,
                    total: items.length
                });

            return [{
                module : Container,
                baseCls: ['neo-chat-part-file-lightbox-stage', 'neo-container'],
                layout : 'base',
                items  : [{
                    module   : Image,
                    alt      : name,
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
                    handler  : () => me.navigateImage(-1),
                    reference: 'lightbox-prev',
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
                    handler  : () => me.navigateImage(1),
                    reference: 'lightbox-next',
                    text     : me.t('neo.chat.part.file.nextImage'),
                    ui       : 'secondary'
                }]
            }] : [])]
        }

        return [{
            module   : Component,
            baseCls  : ['neo-chat-part-file-dialog-code'],
            reference: 'dialog-code',
            vdom     : {
                tag: 'pre',
                cn : [{
                    tag : 'code',
                    text: me.#dialogText ?? ''
                }]
            }
        }, {
            module   : Component,
            baseCls  : ['neo-chat-part-file-dialog-footer'],
            hidden   : !me.#dialogTextTruncated,
            reference: 'dialog-footer',
            vdom     : {cn: []}
        }]
    }

    /**
     * @summary Streams up to `maxDialogBytes` from {@link #resolvedUrl} when the card preview was truncated.
     * @returns {Promise<void>}
     * @protected
     */
    async fetchText() {
        let me       = this,
            filePart = me.filePart;

        if (!filePart || !me.resolvedUrl) {
            return
        }

        let {maxDialogBytes, maxDialogChars} = filePart.constructor,
            result                           = await filePart.readBoundedBytes({
                generation: me.loadGeneration,
                maxBytes  : maxDialogBytes,
                url       : me.resolvedUrl
            });

        if (!result || me.isDestroying || me.isDestroyed || filePart.isDestroying || filePart.isDestroyed) {
            return
        }

        if (filePart.isBinaryBytes(result.bytes)) {
            return
        }

        let text      = new TextDecoder('utf-8', {fatal: false}).decode(result.bytes),
            truncated = result.hasMore || text.length > maxDialogChars;

        me.#dialogText          = text.length > maxDialogChars ? text.slice(0, maxDialogChars) : text;
        me.#dialogTextTruncated = truncated;
        me.syncText()
    }

    /**
     * @summary Omits internally built modal items from authored blueprints.
     * @returns {undefined}
     * @protected
     */
    getAuthoredItems() {
        return undefined
    }

    /**
     * @summary Steps to the previous or next sibling image in the lightbox gallery.
     * @param {Number} delta Step offset (`-1` or `+1`)
     * @protected
     */
    navigateImage(delta) {
        let me    = this,
            items = me.galleryItems;

        if (me.isDestroying || me.isDestroyed || !Array.isArray(items) || items.length <= 1) {
            return
        }

        let len = items.length;

        me.#galleryIndex = (me.#galleryIndex + delta + len) % len;
        me.syncImage()
    }

    /**
     * @summary Populates mode-specific class names and child items before mounting, then initiates bounded text loading if needed.
     * @protected
     */
    onConstructed() {
        let me = this;

        me.addCls(me.mode === 'image' ? 'neo-chat-part-file-dialog-image' : 'neo-chat-part-file-dialog-text');

        if (me.mode === 'image') {
            me.#galleryIndex = me.galleryIndex || 0
        } else {
            let maxDialogChars = me.filePart?.constructor?.maxDialogChars ?? 200_000,
                initial        = me.initialText ?? '';

            me.#dialogText          = initial.length > maxDialogChars ? initial.slice(0, maxDialogChars) : initial;
            me.#dialogTextTruncated = Boolean(me.initialTruncated) || initial.length > maxDialogChars
        }

        me.items = me.buildItems();

        super.onConstructed();

        if (me.mode === 'text') {
            me.syncText();

            if (me.needsFetch && me.resolvedUrl) {
                me.fetchText()
            }
        }
    }

    /**
     * @summary Handles ArrowLeft and ArrowRight navigation keys while the image lightbox is open.
     * @param {Object} data Keydown event payload
     * @protected
     */
    onDialogKeyDown(data) {
        if (data.key === 'ArrowRight') {
            this.navigateImage(1)
        } else if (data.key === 'ArrowLeft') {
            this.navigateImage(-1)
        }
    }

    /**
     * @summary Refreshes localized navigation labels and truncation notices on live locale changes.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            if (me.mode === 'image') {
                me.syncImage()
            } else {
                me.syncText()
            }
        }
    }

    /**
     * @summary Synchronizes the lightbox title, image source, counter, and localized navigation button labels.
     * @protected
     */
    syncImage() {
        let me       = this,
            items    = me.galleryItems,
            filePart = me.filePart;

        if (me.isDestroying || me.isDestroyed || !Array.isArray(items) || items.length === 0) {
            return
        }

        let current    = items[me.#galleryIndex],
            imgCmp     = me.getReference('lightbox-image'),
            counterCmp = me.getReference('lightbox-counter'),
            prevBtn    = me.getReference('lightbox-prev'),
            nextBtn    = me.getReference('lightbox-next'),
            name       = filePart?.getDisplayName(current) || '',
            url        = filePart?.resolvePartUrl(current) || null;

        me.title = name;

        if (imgCmp) {
            imgCmp.set({
                alt: name,
                src: url
            })
        }

        if (counterCmp) {
            counterCmp.text = me.t('neo.chat.part.file.imageCounter', {
                index: me.#galleryIndex + 1,
                total: items.length
            })
        }

        if (prevBtn) {
            let label = me.t('neo.chat.part.file.previousImage');
            prevBtn.set({ariaLabel: label, text: label})
        }

        if (nextBtn) {
            let label = me.t('neo.chat.part.file.nextImage');
            nextBtn.set({ariaLabel: label, text: label})
        }
    }

    /**
     * @summary Synchronizes the large text modal's code body and truncation/download footer.
     * @protected
     */
    syncText() {
        let me        = this,
            codeCmp   = me.getReference('dialog-code'),
            footerCmp = me.getReference('dialog-footer');

        if (me.isDestroying || me.isDestroyed) {
            return
        }

        if (codeCmp && typeof me.#dialogText === 'string') {
            codeCmp.getVdomRoot().cn = [{
                tag : 'code',
                text: me.#dialogText
            }];
            codeCmp.update()
        }

        if (footerCmp) {
            if (me.#dialogTextTruncated) {
                let name = me.filePart?.getDisplayName(me.part) || me.t('neo.chat.part.file.unnamed');

                footerCmp.getVdomRoot().cn = [
                    {tag: 'span', cls: ['neo-chat-part-file-dialog-notice'], text: me.t('neo.chat.part.file.truncatedDialog')},
                    ...(me.resolvedUrl ? [{
                        tag     : 'a',
                        cls     : ['neo-chat-part-file-action', 'neo-chat-part-file-download'],
                        download: name,
                        href    : me.resolvedUrl,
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
}

export default Neo.setupClass(FileDialog);
