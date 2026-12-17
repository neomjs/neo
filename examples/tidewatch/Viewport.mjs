import Bridge    from './Bridge.mjs';
import Button    from '../../src/button/Base.mjs';
import Container from '../../src/container/Base.mjs';
import Label     from '../../src/component/Label.mjs';
import Ledger    from './Ledger.mjs';
import Viewport  from '../../src/container/Viewport.mjs';

/**
 * @summary Hosts a watch only in its opener; tear-out windows accept existing panes, not a second copy.
 * @class Neo.examples.tidewatch.Viewport
 * @extends Neo.container.Viewport
 */
class DispatchViewport extends Viewport {
    static config = {
        /** @member {String} className='Neo.examples.tidewatch.Viewport' */
        className: 'Neo.examples.tidewatch.Viewport',
        /** @member {String[]} cls Scopes the example styling and browser assertions. */
        cls: ['tidewatch-viewport'],
        /** @member {Object} layout Stacks the example views vertically. */
        layout: {ntype: 'vbox', align: 'stretch'}
    }

    /**
     * @summary Simulates another dispatcher publishing an update while a previously staged draft stays open.
     */
    onAdvance() {
        Ledger.advance()
    }

    /**
     * @summary Keeps the tear-out host empty and uses one tab deck on a narrow opener.
     */
    async onConstructed() {
        super.onConstructed();
        let me                = this, {windowId} = me,
            [url, dimensions] = await Promise.all([
                Neo.Main.getByPath({path: 'document.URL', windowId}),
                Neo.Main.getWindowData({windowId})
            ]);
        if (me.isDestroyed || new URL(url).searchParams.has('tearout')) return;

        let compact = dimensions.innerWidth < 760;
        me.add([
            {module: Label, flex: 'none', cls: ['tidewatch-title'], text: 'Tidewatch Dispatch Bridge'},
            {
                module: Container,
                flex  : 'none',
                layout: {ntype: 'hbox', pack: 'end'},
                items : [{module: Button, flex: 'none', text: 'Simulate external update', handler: 'up.onAdvance'}]
            },
            {module: Bridge, flex: 1, ...(compact && {
                enableDockTearOutLifecycle: false,
                zones                     : {center: {items: ['schedule', 'routes', 'board']}}
            })}
        ])
    }


}

export default Neo.setupClass(DispatchViewport);
