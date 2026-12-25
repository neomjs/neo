import Base       from '../../../../src/component/Base.mjs';
import StringUtil from '../../../../src/util/String.mjs';

/**
 * @summary Reusable home page box combining a header, content and optional route link.
 * @class Portal.view.home.ContentBox
 * @extends Neo.component.Base
 */
class ContentBox extends Base {
    static config = {
        /**
         * @member {String} className='Portal.view.home.ContentBox'
         * @protected
         */
        className: 'Portal.view.home.ContentBox',
        /**
         * The shared glass card chrome: a hover or keyboard focus lights the card and never moves it.
         * @member {String[]} baseCls=['portal-content-box', 'portal-glass-card']
         * @protected
         */
        baseCls: ['portal-content-box', 'portal-glass-card'],
        /**
         * @member {String[]|null} content_=null
         * @reactive
         */
        content_: null,
        /**
         * @member {String|null} header_=null
         * @reactive
         */
        header_: null,
        /**
         * A hash route, or an absolute URL, which opens in a new tab
         * @member {String|null} route_=null
         * @reactive
         */
        route_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'a', cn: [
            {tag: 'h4', cls: ['portal-content-box-headline']},
            {cls: ['portal-content-box-content'], cn: [
                {tag: 'ul', cn: []}
            ]}
        ]}
    }

    /**
     * Triggered after the content config got changed
     * @param {String[]|null} value
     * @param {String[]|null} oldValue
     * @protected
     */
    afterSetContent(value, oldValue) {
        let list = this.vdom.cn[1].cn[0];

        list.cn = [];

        value?.forEach(item => {
            list.cn.push({tag: 'li', text: item})
        });

        this.update()
    }

    /**
     * Triggered after the header config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetHeader(value, oldValue) {
        this.vdom.cn[0].text = value;
        this.update()
    }

    /**
     * Triggered after the route config got changed.
     * An absolute URL gets `target: '_blank'`, the way `Neo.button.Base` applies its `urlTarget` to a `url`.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetRoute(value, oldValue) {
        let {vdom} = this;

        if (value?.startsWith('http')) {
            vdom.href   = value;
            vdom.target = '_blank'
        } else {
            vdom.href = value ? StringUtil.toRouteHref(value, this.windowId) : value;
            delete vdom.target
        }

        this.update()
    }

    /**
     * Re-evaluates internal route hrefs when the component binds or moves to a window with a distinct `routerMode`.
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        if (value != null && this.route && !this.route.startsWith('http')) {
            let nextHref = StringUtil.toRouteHref(this.route, value);

            if (this.vdom.href !== nextHref) {
                this.vdom.href = nextHref;
                this.update()
            }
        }
    }
}

export default Neo.setupClass(ContentBox);
