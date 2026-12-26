import BaseViewport          from '../../../src/container/Viewport.mjs';
import Container             from '../../../src/container/Base.mjs';
import HeaderToolbar         from './HeaderToolbar.mjs';
import NeoArray              from '../../../src/util/Array.mjs';
import ViewportController    from './ViewportController.mjs';
import ViewportStateProvider from './ViewportStateProvider.mjs';

/**
 * @summary Hosts the Portal header and the route-controlled content cards.
 * @class Portal.view.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    /**
     * Valid values for size
     * @member {String[]} sizes=['large','medium','small','x-small',null]
     * @protected
     * @static
     */
    static sizes = ['large', 'medium', 'small', 'x-small', null]

    static config = {
        /**
         * @member {String} className='Portal.view.Viewport'
         * @protected
         */
        className: 'Portal.view.Viewport',
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         * @reactive
         */
        controller: ViewportController,
        /**
         * @member {Object[]} items
         */
        items: [{
            module   : HeaderToolbar,
            flex     : 'none',
            reference: 'header-toolbar'
        }, {
            module   : Container,
            cls      : ['portal-main-content'],
            reference: 'main-content',

            // The layout will get assigned inside ViewportController

            items: [
                {module: () => import('./home/MainContainer.mjs')},
                {module: () => import('./learn/MainContainer.mjs')},
                {module: () => import('./news/TabContainer.mjs')},
                {module: () => import('./services/Container.mjs')},
                {module: () => import('./examples/MainContainer.mjs')},
                {module: () => import('./about/Container.mjs')},
                {
                    module          : () => import('../../../docs/app/view/MainContainer.mjs'),
                    controller      : null,
                    exampleWindowUrl: './childapps/preview/index.html',
                    routePrefix     : '/docs/'
                }
            ]
        }],
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * @member {Boolean} monitorSize=true
         * @reactive
         */
        monitorSize: true,
        /**
         * Values are: large, medium, small, xSmall
         * @member {String|null} size_=null
         * @reactive
         */
        size_: null,
        /**
         * @member {Neo.state.Provider} stateProvider=ViewportStateProvider
         * @reactive
         */
        stateProvider: ViewportStateProvider
    }

    /**
     * @summary Seeds `size` from the boot-time viewport measure before the first ResizeObserver
     * report, so responsive consumers resolve before the first paint, then registers resize listening.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        // The first ResizeObserver report lands after the first paint. Seeding from the boot-time
        // main-thread measure lets `size` consumers (e.g. the examples environment filter) resolve
        // the correct responsive state before render. Each window keeps its own measure.
        let viewportWidth = (Neo.windowConfigs?.[me.windowId] || Neo.config).viewportWidth;

        if (me.size == null && viewportWidth > 0) {
            me.size = me.getSize(viewportWidth)
        }

        me.on('resize', me.onResize, me)
    }

    /**
     * Triggered after the size config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetSize(value, oldValue) {
        if (value) {
            let me  = this,
                cls = me.cls;

            NeoArray.remove(cls, 'portal-size-' + oldValue);
            NeoArray.add(   cls, 'portal-size-' + value);
            me.cls = cls;

            me.stateProvider.setData({size: value});

            me.controller.size = value
        }
    }

    /**
     * Triggered before the size config gets changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @returns {String|null}
     * @protected
     */
    beforeSetSize(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'size')
    }

    /**
     * @param {Number} width
     * @returns {String}
     */
    getSize(width) {
        if (width <=  640) return 'x-small';
        if (width <= 1024) return 'small';
        if (width <= 1296) return 'medium';
        return 'large'
    }

    /**
     * @param {Object} data
     */
    onResize(data) {
        let me = this;

        if (me.id === data.id) {
            me.size = me.getSize(data.borderBoxSize.inlineSize)
        }
    }
}

export default Neo.setupClass(Viewport);
