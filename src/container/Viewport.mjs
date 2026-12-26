import Container from './Base.mjs';

/**
 * @summary The outermost container of an app, which mounts itself on the page.
 *
 * Use it as the `mainView` of your app. On `document.body` it also sets the class `neo-body-viewport` and its
 * {@link #theme}, so the page around it matches. {@link #monitorSize} makes it fire `resize`.
 *
 * @class Neo.container.Viewport
 * @extends Neo.container.Base
 */
class Viewport extends Container {
    static config = {
        /**
         * @member {String} className='Neo.container.Viewport'
         * @protected
         */
        className: 'Neo.container.Viewport',
        /**
         * @member {String} ntype='viewport'
         * @protected
         */
        ntype: 'viewport',
        /**
         * true applies 'neo-body-viewport' to the document.body
         * @member {Boolean} applyBodyCls=true
         */
        applyBodyCls: true,
        /**
         * Assuming that a Viewport is the top level view of your app, and you want to mount it right away.
         * Could be without any items. Use false otherwise.
         * @member {Boolean} autoMount=true
         */
        autoMount: true,
        /**
         * @member {String[]} baseCls=['neo-viewport']
         */
        baseCls: ['neo-viewport'],
        /**
         * true applies a main.addon.ResizeObserver and fires a custom resize event
         * which other instances can subscribe to.
         * @member {Boolean} monitorSize_=false
         * @reactive
         */
        monitorSize_: false
    }

    /**
     * @summary True when this viewport mounts directly on `document.body` and owns body-level classes.
     * @returns {Boolean}
     * @protected
     */
    get ownsBodySurface() {
        return Boolean(this.applyBodyCls && this.parentId === 'document.body')
    }

    /**
     * Triggered after the monitorSize config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMonitorSize(value, oldValue) {
        if (oldValue !== undefined && this.mounted) {
            this[value ? 'addDomListeners' : 'removeDomListeners']([{resize: this.onDomResize, scope: this}])
        }
    }

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        if (value && me.monitorSize) {
            me.addDomListeners([{resize: me.onDomResize, scope: me}])
        }
    }

    /**
     * Triggered after the theme config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);

        // `oldValue` is what makes a reset publishable. `theme_: null` is a supported state meaning
        // "inherit", and after this method has already published an explicit theme the body cannot be
        // left carrying it — `getTheme()` has moved on and the two surfaces would disagree again, which
        // is the whole defect. A viewport that never had a theme is a different case and stays silent.
        this.isConstructed && (value || oldValue) && this.syncBodyTheme(oldValue)
    }

    /**
     * @summary Applies `neo-body-viewport` and any explicit initial `theme` when mounted on `document.body`.
     */
    onConstructed() {
        super.onConstructed();

        let me         = this,
            {windowId} = me;

        if (me.ownsBodySurface) {
            Neo.main.DomAccess.applyBodyCls({
                cls: ['neo-body-viewport'],
                windowId
            });

            // Only when this viewport carries an explicit theme. An untouched default already agrees with the
            // body, and publishing it here would make that path depend on this method.
            me.theme && me.syncBodyTheme()
        }
    }

    /**
     * @summary Mirrors this viewport's theme onto `document.body`, so both surfaces name one theme.
     *
     * `worker.App#initWindowThemes` sends the resolved start theme to `main.addon.Stylesheet#setThemeMap`, which
     * stamps it onto the body once — and nothing else in the theme path rewrites it afterwards. A root viewport
     * (`parentId === 'document.body'`) that owns `neo-body-viewport` owns this class too; the alternative is
     * a second publisher per app, which is what `apps/shareddialog` had to become as the only `setBodyCls` caller in `src/`.
     *
     * The disagreement this prevents is not cosmetic. `background-color` resolves from the theme class on
     * the viewport while `color` INHERITS from the body's, so a stored light preference against a
     * dark-booted body renders a light background carrying the dark theme's text — measured at 1.13:1
     * contrast, effectively invisible.
     *
     * Every theme the window admits is removed rather than only `oldValue`, the theme it paints first and those it
     * loaded at runtime ({@link Neo.worker.App#getWindowThemes}): the class the body carries at boot came from
     * `Neo.util.Theme#getStartTheme`, and a runtime one from another writer or an earlier viewport, so `oldValue`
     * cannot name what is actually there.
     *
     * What is published is the EFFECTIVE theme from `getTheme()`, never the `theme` config. The two differ
     * exactly when the config is reset to `null` to return to inheritance: the config says nothing, while
     * `getTheme()` resolves the ancestor's or the window default. Publishing the config there would leave
     * the body on the last explicit theme forever. The callers decide WHETHER to publish; this decides WHAT,
     * and adds nothing when no theme resolves (`themes: []`).
     * @param {String} [oldValue] The previous theme, removed even if the window no longer admits it
     * @protected
     */
    syncBodyTheme(oldValue) {
        let me         = this,
            {windowId} = me;

        if (!me.ownsBodySurface) {
            return
        }

        let theme  = me.getTheme(),
            remove = new Set(Neo.currentWorker.getWindowThemes(windowId));

        oldValue && remove.add(oldValue);
        remove.delete(theme);
        // The window's record, not this viewport's: a second app's viewport may publish onto the same body
        Neo.currentWorker.bodyThemes.set(windowId, theme);

        // The dispatch owns its terminal outcome, and this call has no caller to propagate to, so the
        // console is the honest terminal surface. Without a handler the teardown case surfaces as an
        // unhandled rejection in the App Worker instead, naming the wrong subsystem.
        //
        // A body class for a window that closed is moot; an unreachable one that never departed is a
        // failure worth seeing, which is why silence asks `worker.Base#isDeparture` for both halves.
        Neo.main.DomAccess.setBodyCls({add: theme ? [theme] : [], remove: [...remove], windowId})
            .catch(reason => {
                Neo.currentWorker?.isDeparture?.(reason, windowId) ||
                    console.error('container.Viewport: body-theme publication failed', {reason, windowId})
            })
    }

    /**
     * @param {Object} data
     */
    onDomResize(data) {
        this.fire('resize', data)
    }
}

/**
 * Fires when the viewport gets a new size. Needs {@link #monitorSize}.
 * @event resize
 * @param {Object} data
 * @param {Object} data.contentRect The size without padding and border
 * @param {Object} data.rect        The outer box
 */

export default Neo.setupClass(Viewport);
