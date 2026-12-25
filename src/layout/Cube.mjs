import Card     from './Card.mjs';
import NeoArray from '../util/Array.mjs';

const configSymbol = Symbol.for('configSymbol');

/**
 * @summary A CSS 3D cube layout, demoed by examples/layout.Cube.
 *
 * See: examples/layout.Cube for a demo.
 * Strongly inspired by https://www.mobzystems.com/code/3d-css-and-custom-properties/
 * @class Neo.layout.Cube
 * @extends Neo.layout.Card
 */
class Cube extends Card {
    /**
     * @member {Object} faces
     * @static
     */
    static faces = {
        front : [  0,   0, 0],
        back  : [  0, 180, 0],
        left  : [  0,  90, 0],
        right : [  0, 270, 0],
        top   : [270,   0, 0],
        bottom: [ 90,   0, 0]
    }

    static config = {
        /**
         * @member {String} className='Neo.layout.Cube'
         * @protected
         */
        className: 'Neo.layout.Cube',
        /**
         * @member {String} ntype='layout-cube'
         * @protected
         */
        ntype: 'layout-cube',
        /**
         * @member {String|null} activeFace_=null
         * @reactive
         */
        activeFace_: null,
        /**
         * @member {Number|null} activeIndex=null
         */
        activeIndex: null,
        /**
         * @member {String|null} containerCls='neo-layout-fit'
         * @protected
         * @reactive
         */
        containerCls: 'neo-layout-cube',
        /**
         * Updates the cube size to fit the owner container dimensions
         * @member {Boolean} fitContainer_=false
         * @reactive
         */
        fitContainer_: false,
        /**
         * Important for dynamically switching from a cube to a card layout
         * @member {Boolean} hideInactiveCardsOnDestroy=false
         */
        hideInactiveCardsOnDestroy: false,
        /**
         * @member {Number} perspective_=600
         * @reactive
         */
        perspective_: 600,
        /**
         * @member {Number} rotateX_=0
         * @reactive
         */
        rotateX_: 0,
        /**
         * @member {Number} rotateY_=0
         * @reactive
         */
        rotateY_: 0,
        /**
         * @member {Number} rotateZ_=0
         * @reactive
         */
        rotateZ_: 0,
        /**
         * @member {Number} sideX_=300
         * @reactive
         */
        sideX_: 300,
        /**
         * @member {Number} sideY_=300
         * @reactive
         */
        sideY_: 300,
        /**
         * @member {Number} sideZ_=300
         * @reactive
         */
        sideZ_: 300
    }

    /**
     * @member {Function|null} #cachedVdomItemsRoot=null
     * @private
     */
    #cachedVdomItemsRoot = null

    /**
     * @summary Wraps the container's VDOM for 3D projection and enables animation once mounted.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me          = this,
            {container} = me;

        me.nestVdom();

        me.observeConfig(container, 'mounted', value => {
            value && !me.isDestroyed && container.layout === me && container.addCls('neo-animate')
        })

        if (container.mounted) {
            container.promiseUpdate().then(() => {
                !me.isDestroyed && !container.isDestroyed && container.layout === me && container.addCls('neo-animate')
            })
        }
    }

    /**
     * @summary Maps a valid cube face name to its corresponding `activeIndex`.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetActiveFace(value, oldValue) {
        if (value) {
            let index = Object.keys(Cube.faces).indexOf(value);

            index !== -1 && (this.activeIndex = index)
        }
    }

    /**
     * @summary Activates a cube face by index (0–5), lazy-loading its module when needed, and rotates to it.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    async afterSetActiveIndex(value, oldValue) {
        if (Neo.isNumber(value) && value >= 0 && value < 6) {
            let me          = this,
                {container} = me,
                item        = container?.items?.[value];

            if (!container || container.isDestroyed || !item) return;

            // Since activeFace & activeIndex are optional, we need to clear out default values
            if (!Neo.isNumber(oldValue)) {
                delete me[configSymbol].rotateX;
                delete me[configSymbol].rotateY;
                delete me[configSymbol].rotateZ;
            }

            if (Neo.typeOf(item.module) === 'Function') {
                await me.loadModule(item, value);
                if (me.isDestroyed || container.isDestroyed || container.layout !== me) return;

                container.updateDepth = -1;
                container.update();

                await me.timeout(100); // wait for the view to get painted first
                if (me.isDestroyed || container.isDestroyed || container.layout !== me) return
            }

            me.rotateTo(...Object.values(Cube.faces)[value])
        }
    }

    /**
     * @summary Syncs cube dimensions to the container immediately when mounted, or listens for `mounted`.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetFitContainer(value, oldValue) {
        let me          = this,
            {container} = me;

        if (!container) return;

        if (value) {
            container.mounted ? me.updateContainerSize() : container.on('mounted', {delay: 50, fn: me.updateContainerSize, scope: me})
        } else if (oldValue) {
            container.un('mounted', me.updateContainerSize, me)
        }
    }

    /**
     * Triggered after the perspective config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetPerspective(value, oldValue) {
        this.updateContainerCssVar('--neo-layout-cube-perspective', value + 'px')
    }

    /**
     * Triggered after the rotateX config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetRotateX(value, oldValue) {
        this.rotateTo(value)
    }

    /**
     * Triggered after the rotateY config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetRotateY(value, oldValue) {
        this.rotateTo(null, value)
    }

    /**
     * Triggered after the rotateZ config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetRotateZ(value, oldValue) {
        this.rotateTo(null, null, value)
    }

    /**
     * Triggered after the sideX config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetSideX(value, oldValue) {
        this.updateContainerCssVar('--neo-layout-cube-side-x', value + 'px')
    }

    /**
     * Triggered after the sideX config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetSideY(value, oldValue) {
        this.updateContainerCssVar('--neo-layout-cube-side-y', value + 'px')
    }

    /**
     * Triggered after the sideX config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetSideZ(value, oldValue) {
        this.updateContainerCssVar('--neo-layout-cube-side-z', value + 'px')
    }

    /**
     * Initially sets the CSS classes of the container items this layout is bound to.
     * @param {Neo.component.Base} item
     * @param {Number} index
     */
    applyChildAttributes(item, index) {
        let {wrapperCls} = item;

        if (index < 6) {
            wrapperCls = NeoArray.union(wrapperCls, 'neo-face', Object.keys(Cube.faces)[index]);

            switch (index) {
                case 0:
                case 1:
                    wrapperCls = NeoArray.union(wrapperCls, 'neo-face-z');
                    break;
                case 2:
                case 3:
                    wrapperCls = NeoArray.union(wrapperCls, 'neo-face-x');
                    break;
                case 4:
                case 5:
                    wrapperCls = NeoArray.union(wrapperCls, 'neo-face-y');
                    break;
            }

            item.wrapperCls = wrapperCls
        }
    }

    /**
     * @protected
     */
    applyRenderAttributes() {
        this.container.updateDepth = -1;
        super.applyRenderAttributes()
    }

    /**
     * @summary Unsubscribes the container `mounted` listener before destroying the layout.
     */
    destroy() {
        let me = this;
        me.container?.un('mounted', me.updateContainerSize, me);
        super.destroy()
    }

    /**
     * @returns {Object}
     * @protected
     */
    getContainerVdomItemsRoot() {
        return this.container.vdom.cn[0].cn[0]
    }

    /**
     * @returns {String}
     */
    getPlaneId() {
        return this.id + '__plane'
    }

    /**
     * @summary Wraps container VDOM children in the 3D plane/box structure and schedules face unhiding.
     */
    nestVdom() {
        let me          = this,
            {container} = me,
            {vdom}      = container,
            {cn}        = vdom;

        vdom.cn = [
            {cls: ['neo-plane'], id: me.getPlaneId(), cn: [
                {cls: ['neo-box'], cn}
            ]}
        ];

        // Cache the original method for run-time container layout changes
        me.#cachedVdomItemsRoot = container.getVdomItemsRoot;

        // Override
        container.getVdomItemsRoot = me.getContainerVdomItemsRoot.bind(me);

        me.timeout(50).then(() => {
            if (me.isDestroyed || container.isDestroyed || container.layout !== me) return;

            // Important when switching from a card layout to this one
            container.items.forEach((item, index) => {
                if (index < 6) {
                    delete item.vdom.removeDom
                }
            });

            container.updateDepth = -1;
            container.update()
        })
    }

    /**
     * @summary Removes cube face CSS classes from a container item when switching to another layout.
     * @param {Neo.component.Base} item
     * @param {Number} index
     * @protected
     */
    removeChildAttributes(item, index) {
        let {wrapperCls} = item;

        if (index < 6 && wrapperCls) {
            NeoArray.remove(wrapperCls, ['neo-face', Object.keys(Cube.faces)[index]]);

            switch (index) {
                case 0:
                case 1:
                    NeoArray.remove(wrapperCls, 'neo-face-z');
                    break;
                case 2:
                case 3:
                    NeoArray.remove(wrapperCls, 'neo-face-x');
                    break;
                case 4:
                case 5:
                    NeoArray.remove(wrapperCls, 'neo-face-y');
                    break;
            }

            item.wrapperCls = wrapperCls
        }
    }

    /**
     * @summary Strips cube CSS classes, custom properties, VDOM nesting, and the mounted listener.
     * @protected
     */
    removeRenderAttributes() {
        super.removeRenderAttributes();

        let me          = this,
            {container} = me;

        if (!container) return;

        let {cls, style, vdom} = container;

        container.un('mounted', me.updateContainerSize, me);
        NeoArray.remove(cls, 'neo-animate');

        Object.assign(style, {
            '--neo-layout-cube-perspective': null,
            '--neo-layout-cube-rot-x'      : null,
            '--neo-layout-cube-rot-y'      : null,
            '--neo-layout-cube-rot-z'      : null,
            '--neo-layout-cube-side-x'     : null,
            '--neo-layout-cube-side-y'     : null,
            '--neo-layout-cube-side-z'     : null
        });

        container.set({cls, style});

        vdom.cn = container.getVdomItemsRoot().cn;

        if (me.hideInactiveCardsOnDestroy) {
            container.items.forEach((item, index) => {
                if (index < 6 && index !== me.activeIndex) {
                    item.vdom.removeDom = true
                }
            })
        }

        // override
        container.getVdomItemsRoot = me.#cachedVdomItemsRoot;

        container.updateDepth = -1;
        container.update();
    }

    /**
     * @param {Number|null} [x]
     * @param {Number|null} [y]
     * @param {Number|null} [z]
     */
    rotateTo(x, y, z) {
        let me          = this,
            {container} = me,
            {style}     = container;

        if (Neo.isNumber(x)) {me._rotateX = x; style['--neo-layout-cube-rot-x'] = x + 'deg'}
        if (Neo.isNumber(y)) {me._rotateY = y; style['--neo-layout-cube-rot-y'] = y + 'deg'}
        if (Neo.isNumber(z)) {me._rotateZ = z; style['--neo-layout-cube-rot-z'] = z + 'deg'}

        container.style = style
    }

    /**
     * Serializes the instance into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            activeFace                : me.activeFace,
            activeIndex               : me.activeIndex,
            fitContainer              : me.fitContainer,
            hideInactiveCardsOnDestroy: me.hideInactiveCardsOnDestroy,
            perspective               : me.perspective,
            rotateX                   : me.rotateX,
            rotateY                   : me.rotateY,
            rotateZ                   : me.rotateZ,
            sideX                     : me.sideX,
            sideY                     : me.sideY,
            sideZ                     : me.sideZ
        }
    }

    /**
     * @param {String} name
     * @param {String} value
     */
    updateContainerCssVar(name, value) {
        let {container} = this,
            {style}     = container;

        style[name] = value;

        container.style = style
    }

    /**
     * @summary Measures the container's DOM rect and syncs `sideX`, `sideY`, and `sideZ` while still active.
     */
    async updateContainerSize() {
        let me          = this,
            {container} = me;

        if (me.isDestroyed || !container || container.isDestroyed || (!me.isConfiguring && container.layout !== me)) return;

        let rect = await container.getDomRect(container.id);

        if (rect && !me.isDestroyed && !container.isDestroyed && container.layout === me) {
            me.set({sideX: rect.width, sideY: rect.height, sideZ: rect.width})
        }
    }
}

export default Neo.setupClass(Cube);
