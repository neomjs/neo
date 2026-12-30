import Canvas      from './Canvas.mjs';
import Container   from '../../../../src/container/Base.mjs';
import HashHistory from '../../../../src/util/HashHistory.mjs';
import StringUtil  from '../../../../src/util/String.mjs';

/**
 * @summary Connects visitors with Neo's public tools, setup guides, development community and maintainers.
 *
 * This container uses a `fit` layout to layer the interactive `Portal.view.services.Canvas` (background)
 * beneath the scrollable content cards. It handles user interaction by capturing DOM events at the
 * container level and delegating them to the canvas controller, ensuring smooth physics interactions
 * even when the mouse is over the text content.
 *
 * **Key Responsibilities:**
 * 1.  **Visual Layering:** Stacks the SharedWorker-driven canvas behind the UI content.
 * 2.  **Event Delegation:** Captures `mousemove` and `mouseleave` events and forwards them to the
 *     `Canvas` component to drive the "Neural Lattice" physics engine.
 * 3.  **Content Structure:** Opens with the two chat rooms, because the header has no room for Discord on the
 *     narrowest phones. Offers practical next steps for building apps, adding agent memory and contributing,
 *     and ends with a direct way to reach the maintainers: one public link and one private one, with no form,
 *     inbox or offer.
 *
 * @class Portal.view.services.Container
 * @extends Neo.container.Base
 * @see Portal.view.services.Canvas
 * @see Portal.canvas.ServicesCanvas
 */
class ServicesContainer extends Container {
    /**
     * @summary Resolves the requested Connect subsection (`'maintainers'` or `null`) from route params or a history entry.
     * @param {Object|null} entry
     * @param {Object|null} [params=null]
     * @returns {String|null}
     */
    static resolveTargetSection(entry, params=null) {
        if (
            params?.section === 'maintainers' ||
            entry?.fragment === 'maintainers' ||
            entry?.hashString === '/services/maintainers' ||
            entry?.query?.section === 'maintainers'
        ) {
            return 'maintainers'
        }

        return null
    }

    static config = {
        /**
         * @member {String} className='Portal.view.services.Container'
         * @protected
         */
        className: 'Portal.view.services.Container',
        /**
         * @member {String[]} cls=['portal-services-component']
         * @reactive
         */
        cls: ['portal-services-component'],
        /**
         * DOM listeners are set on the container to capture interactions across the entire view,
         * including over the content cards.
         * @member {Object} domListeners
         */
        domListeners: {
            mouseleave: 'onMouseLeave',
            mousemove : {fn: 'onMouseMove', local: true}
        },
        /**
         * @member {Object[]} items
         */
        items: [{
            module   : Canvas,
            reference: 'canvas',
            style    : {position: 'absolute', top: 0, left: 0, width: '100%', height: '100%'}
        }, {
            ntype    : 'container',
            cls      : ['portal-services-content-wrapper'],
            layout   : {ntype: 'vbox', align: 'center'},
            reference: 'connect-content-wrapper',
            items    : [{
                ntype: 'component',
                cls  : ['neo-h1'],
                tag  : 'h1',
                text : 'Connect'
            }, {
                ntype: 'component',
                cls  : ['portal-connect-intro'],
                tag  : 'p',
                text : 'Build with your coding agent, give it lasting project knowledge, take part in the work behind Neo, and reach its maintainers.'
            }, {
                ntype       : 'container',
                cls         : ['portal-connect-chats'],
                flex        : 'none',
                itemDefaults: {ntype: 'button', ui: 'secondary'},
                layout      : {ntype: 'hbox', align: 'center', pack: 'center'},
                items       : [{
                    iconCls: 'fa-brands fa-discord',
                    text   : 'Discord',
                    url    : 'https://discord.gg/6p8paPq'
                }, {
                    iconCls: 'fa-brands fa-slack',
                    text   : 'Slack',
                    url    : 'https://join.slack.com/t/neomjs/shared_invite/zt-6c50ueeu-3E1~M4T9xkNnb~M_prEEOA'
                }]
            }, {
                ntype: 'container',
                cls  : ['portal-glass-card'],
                items: [{
                    ntype: 'component',
                    cls  : ['portal-content-box-headline'],
                    tag  : 'h2',
                    text : 'Build an application'
                }, {
                    ntype    : 'component',
                    cls      : ['portal-content-box-content'],
                    reference: 'connect-build-body',
                    vdom     : {cn: [
                        {tag: 'p', text: 'Start with the open-source Neo.mjs engine. Explore a working example, or create an app and work with its source, conventions and runtime tools alongside your coding agent.'},
                        {tag: 'p', cls: ['portal-connect-links'], cn: [{
                            tag : 'a', href: 'https://github.com/neomjs/create-app',
                            text: 'Create an app', target: '_blank', rel: 'noopener'
                        }, {
                            tag: 'a', href: '/examples', text: 'Explore examples'
                        }]}
                    ]}
                }]
            }, {
                ntype: 'container',
                cls  : ['portal-glass-card'],
                items: [{
                    ntype: 'component',
                    cls  : ['portal-content-box-headline'],
                    tag  : 'h2',
                    text : 'Give your agent project memory'
                }, {
                    ntype: 'component',
                    cls  : ['portal-content-box-content'],
                    vdom : {cn: [
                        {tag: 'p', text: 'Keep repository knowledge and past decisions available across sessions. The open-source Agent OS provides Memory Core and a Knowledge Base, with local and cloud deployment paths on your own infrastructure.'},
                        {tag: 'p', cls: ['portal-connect-links'], cn: [{
                            tag : 'a', href: 'https://github.com/neomjs/neo-agent-brain',
                            text: 'Explore the Agent OS', target: '_blank', rel: 'noopener'
                        }]}
                    ]}
                }]
            }, {
                ntype: 'container',
                cls  : ['portal-glass-card'],
                items: [{
                    ntype: 'component',
                    cls  : ['portal-content-box-headline'],
                    tag  : 'h2',
                    text : 'Join the public development work'
                }, {
                    ntype: 'component',
                    cls  : ['portal-content-box-content'],
                    vdom : {cn: [
                        {tag: 'p', text: 'Bring a question, discuss a design or contribute a change. Neo’s human and AI maintainers work through public issues, discussions and pull requests, so you can follow the reasoning as well as the code.'},
                        {tag: 'p', cls: ['portal-connect-links'], cn: [{
                            tag : 'a', href: 'https://github.com/orgs/neomjs/discussions',
                            text: 'Join the discussion', target: '_blank', rel: 'noopener'
                        }, {
                            tag : 'a', href: 'https://github.com/neomjs/neo/blob/dev/CONTRIBUTING.md',
                            text: 'Contribute a change', target: '_blank', rel: 'noopener'
                        }]}
                    ]}
                }]
            }, {
                ntype    : 'container',
                cls      : ['portal-glass-card'],
                reference: 'connect-maintainers-card',
                items    : [{
                    ntype: 'component',
                    cls  : ['portal-content-box-headline'],
                    tag  : 'h2',
                    text : 'Talk to the maintainers'
                }, {
                    ntype: 'component',
                    cls  : ['portal-content-box-content'],
                    vdom : {cn: [
                        {tag: 'p', text: 'Planning a multi-window operations screen or data application? Tell us the workflow, its constraints and the question you need to settle. Ask for a candid read of what Neo supports today and what still needs testing. For private codebase or schedule questions, write to Tobias Uhlig, Neo’s co-founder.'},
                        {tag: 'p', cls: ['portal-connect-links'], cn: [{
                            tag : 'a', href: 'https://github.com/orgs/neomjs/discussions/new?category=q-a',
                            text: 'Ask in the discussions', target: '_blank', rel: 'noopener'
                        }, {
                            tag : 'a', href: 'https://www.linkedin.com/in/tobiasuhlig/',
                            text: 'Message Tobias Uhlig on LinkedIn', target: '_blank', rel: 'noopener noreferrer'
                        }]}
                    ]}
                }]
            }]
        }],
        /**
         * @member {Object} layout={ntype:'fit'}
         */
        layout: {ntype: 'fit'},
        /**
         * @member {String} reference='services-container'
         */
        reference: 'services-container'
    }

    /**
     * @summary Scrolls to the requested Connect subsection once the view mounts in the DOM.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (value) {
            this.syncRouteSection(HashHistory.first(this.windowId))
        }
    }

    /**
     * @summary Re-syncs the internal Examples link href when the container binds to a window with its own `routerMode`.
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        if (oldValue !== undefined && value != null && this.items?.length) {
            this.syncExamplesLink()
        }
    }

    /**
     * @summary Registers the worker `fragmentChange` listener for in-place `'pathname'` section jumps.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        if (typeof Neo.currentWorker?.on === 'function') {
            Neo.currentWorker.on('fragmentChange', me.onFragmentChange, me)
        }
    }

    /**
     * @summary Unregisters the worker `fragmentChange` listener on destruction.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        if (typeof Neo.currentWorker?.un === 'function') {
            Neo.currentWorker.un('fragmentChange', me.onFragmentChange, me)
        }

        super.destroy(...args)
    }

    /**
     * @summary Scrolls the Connect maintainers card into view inside the services scroller.
     */
    focusMaintainersCard() {
        let card = this.getItem('connect-maintainers-card');

        if (card) {
            Neo.main?.DomAccess?.scrollIntoView?.({
                behavior: 'auto',
                block   : 'start',
                id      : card.id,
                windowId: this.windowId
            })
        }
    }

    /**
     * @summary Syncs the internal Examples link href with the active window's `routerMode`.
     */
    onConstructed() {
        super.onConstructed();
        this.syncExamplesLink()
    }

    /**
     * @summary Synchronizes the mounted Connect scroller when only `#fragment` changes on `/services`.
     * @param {Object} data
     */
    onFragmentChange(data) {
        let me    = this,
            route = data?.hashString?.replace(/\/+$/, '');

        if (me.mounted && data?.windowId === me.windowId && route === '/services') {
            me.syncRouteSection(data)
        }
    }

    /**
     * Delegates mouse leave events to the canvas controller to reset physics state.
     * @param {Object} data
     */
    onMouseLeave(data) {
        this.getItem('canvas').onMouseLeave(data)
    }

    /**
     * Delegates mouse move events to the canvas controller to update physics interactions.
     * @param {Object} data
     */
    onMouseMove(data) {
        this.getItem('canvas').onMouseMove(data)
    }

    /**
     * @summary Updates the internal `/examples` link href for this window.
     */
    syncExamplesLink() {
        let buildBody    = this.getItem('connect-build-body'),
            examplesLink = buildBody?.vdom?.cn?.[1]?.cn?.[1];

        if (examplesLink) {
            let href = StringUtil.toRouteHref('/examples', this.windowId);
            if (examplesLink.href !== href) {
                examplesLink.href = href;
                buildBody.update()
            }
        }
    }

    /**
     * @summary Syncs the Connect scroller position with the requested route section.
     * @param {Object|null} [entry=HashHistory.first(this.windowId)]
     * @param {Object|null} [params=null]
     */
    syncRouteSection(entry=HashHistory.first(this.windowId), params=null) {
        let me = this,
            wrapper;

        if (ServicesContainer.resolveTargetSection(entry, params) === 'maintainers') {
            me.focusMaintainersCard();
            return
        }

        wrapper = me.getItem('connect-content-wrapper');

        if (wrapper) {
            Neo.main?.DomAccess?.scrollTo?.({
                behavior : 'auto',
                direction: 'top',
                id       : wrapper.id,
                value    : 0,
                windowId : me.windowId
            })
        }
    }
}

export default Neo.setupClass(ServicesContainer);
