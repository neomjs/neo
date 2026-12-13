import Component from '../component/Base.mjs';

/**
 * @summary Renders the active-tab indicator strip positioned beneath a Neo.tab.Container header.
 *
 * @class Neo.tab.Strip
 * @extends Neo.component.Base
 */
class Strip extends Component {
    static config = {
        /**
         * @member {String} className='Neo.tab.Strip'
         * @protected
         */
        className: 'Neo.tab.Strip',
        /**
         * @member {String} ntype='tab-strip'
         * @protected
         */
        ntype: 'tab-strip',
        /**
         * @member {String[]} baseCls=['neo-tab-strip']
         */
        baseCls: ['neo-tab-strip'],
        /**
         * @member {String|null} tabContainerId=null
         */
        tabContainerId: null,
        /**
         * @member {Boolean} useActiveTabIndicator_=true
         * @reactive
         */
        useActiveTabIndicator_: true,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {cls: ['neo-active-tab-indicator']}
        ]}
    }

    /**
     * @member {Number} activeIndicatorGeneration=0
     * @protected
     */
    activeIndicatorGeneration = 0

    /**
     * Triggered after the useActiveTabIndicator config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseActiveTabIndicator(value, oldValue) {
        this.vdom.cn[0].removeDom = !value;
        this.update()
    }

    /**
     * @summary Detaches the tab container listener before the component tears down.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.activeIndicatorGeneration++;
        me.getTabContainer()?.un({
            activeIndexChange: me.getActiveTabRectThenMove,
            scope            : me
        });

        super.destroy(...args)
    }

    /**
     * @summary Gets the DomRect of the active tab and then moves the indicator.
     * @param {Object|null} opts
     * @param {Number|null} opts.oldValue
     * @param {Number|null} opts.value
     */
    getActiveTabRectThenMove(opts) {
        let me           = this,
            generation   = ++me.activeIndicatorGeneration,
            tabContainer = me.getTabContainer(),
            newTab, oldTab;

        if (!me.useActiveTabIndicator || !me.vnode || !tabContainer || tabContainer.isDestroyed) {
            return
        }

        if (!Neo.isNumber(opts?.oldValue) || !Neo.isNumber(opts?.value)) {
            return
        }

        oldTab = tabContainer.getTabAtIndex(opts.oldValue);
        newTab = tabContainer.getTabAtIndex(opts.value);

        if (!oldTab || !newTab) {
            return
        }

        me.getDomRect([me.id, newTab.id, oldTab.id]).then(data => {
            me.moveActiveIndicator(data, generation)
        }).catch(error => {
            if (error !== Neo.isDestroyed) {
                throw error
            }
        })
    }

    /**
     * @summary Returns the owning tab container.
     * @returns {Neo.tab.Container|null}
     */
    getTabContainer() {
        return Neo.getComponent(this.tabContainerId)
    }

    /**
     * @summary Moves the indicator to the target rect for the current generation.
     * @param {Object[]} rects
     * @param {Number} [generation]
     */
    moveActiveIndicator(rects, generation) {
        let me               = this,
            tabContainer     = me.getTabContainer(),
            tabStripRect     = rects?.shift(),
            rect             = rects?.[1] || rects?.[0],
            activeTabIndicator;

        generation ??= me.activeIndicatorGeneration;

        if (me.isDestroyed || me.isDestroying || !me.useActiveTabIndicator) {
            return
        }

        if (generation !== me.activeIndicatorGeneration) {
            return
        }

        if (!tabContainer || tabContainer.isDestroyed || !tabStripRect || !rects[0]) {
            return
        }

        if (rects.length > 1 && !rects[1]) {
            return
        }

        activeTabIndicator = me.vdom.cn[0];

        switch (tabContainer.tabBarPosition) {
            case 'bottom':
            case 'top':
                activeTabIndicator.style = {
                    height: null,
                    left  : `${rect.left - tabStripRect.left}px`,
                    top   : null,
                    width : `${rect.width}px`
                };
                break
            case 'left':
            case 'right':
                activeTabIndicator.style = {
                    height: `${rect.height}px`,
                    left  : null,
                    top   : `${rect.top - tabStripRect.top}px`,
                    width : null
                };
                break
        }

        if (rects[1]) {
            activeTabIndicator.style.opacity = 0;
            me.update();

            me.timeout(50).then(() => {
                if (!me.isDestroyed && generation === me.activeIndicatorGeneration) {
                    me.moveActiveIndicator([tabStripRect, rects[0]], generation)
                }
            }).catch(error => {
                if (error !== Neo.isDestroyed) {
                    throw error
                }
            })
        } else {
            activeTabIndicator.style.opacity = 1;
            me.update();

            me.timeout(300).then(() => {
                if (!me.isDestroyed && generation === me.activeIndicatorGeneration) {
                    activeTabIndicator.style.opacity = 0;
                    me.update()
                }
            }).catch(error => {
                if (error !== Neo.isDestroyed) {
                    throw error
                }
            })
        }
    }

    /**
     * @summary Subscribes to active index changes on the tab container.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.getTabContainer()?.on({
            activeIndexChange: me.getActiveTabRectThenMove,
            scope            : me
        })
    }
}

export default Neo.setupClass(Strip);
