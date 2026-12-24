/* global hljs */
import Base                   from './Base.mjs';
import DomAccess              from '../DomAccess.mjs';
import HighlightJs            from '../../util/HighlightJs.mjs';
import HighlightJsLineNumbers from '../../util/HighlightJsLineNumbers.mjs';

/**
 * @summary Adds highlight.js support, required for the docs app's source views.
 * @class Neo.main.addon.HighlightJS
 * @extends Neo.main.addon.Base
 * @summary Main-thread DOM highlighting with the Engine bundle and optional classic-script overrides.
 */
class HighlightJS extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.addon.HighlightJS'
         * @protected
         */
        className: 'Neo.main.addon.HighlightJS',
        /**
         * An explicit classic-script override; null reuses the Engine's generated module bundle.
         * @member {String|null} highlightJsPath=null
         * @protected
         */
        highlightJsPath: null,
        /**
         * Disabling the auto-preload to honor custom paths.
         * @member {Boolean|Number} preloadFilesDelay=false
         * @protected
         */
        preloadFilesDelay: false,
        /**
         * Remote method access for other workers
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'highlightAuto',
                'loadFiles',
                'scrollIntoView',
                'syntaxHighlight',
                'switchTheme',
                'syntaxHighlightInit',
                'syntaxHighlightLine'
            ]
        },
        /**
         * @member {String} themePath='./resources/lib/highlightjs-custom-github-theme.css'
         * @protected
         */
        themePath: './resources/lib/highlightjs-custom-github-theme.css'
    }

    /**
     * See: https://highlightjs.readthedocs.io/en/latest/api.html#highlightauto
     * @param {Object} data
     * @param {String} data.html
     * @returns {Object} value
     */
    highlightAuto(data) {
        if (!this.isReady) {
            return this.cacheMethodCall({fn: 'highlightAuto', data})
        }

        return hljs.highlightAuto(data.html).value
    }

    /**
     * @summary Loads the shared highlighter or a classic override, with the standalone code theme.
     * @param {Object} data
     * @returns {Promise<void>}
     */
    async loadFiles(data) {
        let me = this;

        if (data) {
            delete data.appName;
            delete data.windowId;

            me.set(data);
        }

        if (me.highlightJsPath) {
            await DomAccess.loadScript(me.highlightJsPath)
        } else {
            await HighlightJs.load();
            globalThis.hljs = HighlightJs.hljs
        }

        await DomAccess.loadStylesheet(Neo.config.basePath + 'resources/lib/highlightjs-line-numbers.css', null, 'hljs-lines');
        await DomAccess.loadStylesheet(me.themePath, null, 'hljs-theme')
    }

    /**
     * @summary Copies selected source text, including blank lines, without table separators or gutters.
     * @param {ClipboardEvent} event The code leaf's copy event.
     */
    onCopy(event) {
        let selection = globalThis.getSelection();

        if (selection?.rangeCount === 1 && !selection.isCollapsed && event.clipboardData) {
            let range = selection.getRangeAt(0);

            if (event.currentTarget.contains(range.commonAncestorContainer)) {
                event.clipboardData.setData('text/plain', range.cloneContents().textContent);
                event.preventDefault()
            }
        }
    }

    /**
     * @param {Object} data
     * @param {String} data.text
     * @param {String} data.vnodeId
     * @protected
     */
    scrollIntoView(data) {
        if (!this.isReady) {
            return this.cacheMethodCall({fn: 'scrollIntoView', data})
        }

        let parentEl = DomAccess.getElement(data.vnodeId),
            el       = parentEl.querySelector('[data-list-header="' + data.text + '"]');

        el?.previousSibling.scrollIntoView({
            behavior: 'smooth',
            block   : 'start',
            inline  : 'nearest'
        })
    }

    /**
     * You can pass in 'light', 'dark', or a path for a custom theme
     * @param {Object} data
     * @param {String} data.theme
     */
    switchTheme({theme}) {
        let definedThemes = {
                dark : './resources/lib/highlightjs-custom-dark-theme.css',
                light: './resources/lib/highlightjs-custom-github-theme.css'
            },
            switchToTheme = definedThemes[theme];

        switchToTheme ??= theme;
        this.themePath = switchToTheme;
        DomAccess.loadStylesheet(switchToTheme, null, 'hljs-theme')
    }

    /**
     * @summary Highlights a code leaf, including new contents published into an already highlighted element.
     * @param {Object} data
     * @param {String} data.vnodeId
     */
    syntaxHighlight(data) {
        if (!this.isReady) {
            return this.cacheMethodCall({fn: 'syntaxHighlight', data})
        }

        let node = document.getElementById(data.vnodeId);

        if (node?.textContent && !node.querySelector('.hljs-ln')) {
            let breaks = node.textContent.match(/\r\n|\r|\n/g) || [],
                index  = 0;

            // VDOM can replace the contents while retaining the code element and this library marker.
            // An existing line table is already processed; feeding it back loses the source newlines.
            delete node.dataset.highlighted;
            hljs.highlightBlock(node);
            // highlightBlock's innerHTML round-trip normalizes CR/CRLF before the shared renderer sees it.
            node.innerHTML = HighlightJsLineNumbers.addLineNumbers(
                node.innerHTML.replace(/\r\n|\r|\n/g, () => breaks[index++]), data.windowId
            );
            node.addEventListener('copy', this.onCopy)
        }
    }

    /**
     * @param {Object} data
     */
    syntaxHighlightInit(data) {
        if (!this.isReady) {
            return this.cacheMethodCall({fn: 'syntaxHighlightInit', data})
        }

        let blocks = document.querySelectorAll('pre code:not(.hljs)');
        Array.prototype.forEach.call(blocks, hljs.highlightBlock)
    }

    /**
     * @summary Marks lines in a current code leaf; late requests for removed source DOM are no-ops.
     * @param {Object} data
     * @param {Number} data.addLine
     * @param {String} data.vnodeId
     * @param {Number} data.removeLine
     */
    syntaxHighlightLine(data) {
        if (!this.isReady) {
            return this.cacheMethodCall({fn: 'syntaxHighlightLine', data})
        }

        let parentEl = document.getElementById(data.vnodeId),
            cls      = 'neo-highlighted-line',
            el;

        if (!parentEl) {
            return
        }

        if (Neo.isNumber(data.addLine)) {
            el = parentEl.querySelector('[data-line-number="' + data.addLine + '"]');

            if (el) {
                el.parentNode.classList.add(cls);

                el.parentNode.scrollIntoView({
                    behavior: 'smooth',
                    block   : 'start',
                    inline  : 'nearest'
                })
            }
        }

        if (Neo.isNumber(data.removeLine)) {
            el = parentEl.querySelector('[data-line-number="' + data.removeLine + '"]');
            el?.parentNode.classList.remove(cls)
        }
    }
}

export default Neo.setupClass(HighlightJS);
