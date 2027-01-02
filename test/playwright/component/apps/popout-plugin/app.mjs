import Button        from '../../../../../src/button/Base.mjs';
import ChatContainer from '../../../../../src/chat/Container.mjs';
import Container     from '../../../../../src/container/Base.mjs';
import Popout        from '../../../../../src/plugin/Popout.mjs';
import ReplayAgent   from '../../../../../src/chat/agent/Replay.mjs';
import Session       from '../../../../../src/chat/Session.mjs';
import Toolbar       from '../../../../../src/toolbar/Base.mjs';
import Viewport      from '../../../../../src/container/Viewport.mjs';

/**
 * @summary SharedWorker E2E test viewport exercising {@link Neo.plugin.Popout} with two independent popout panes
 * and optional {@link Neo.chat.Container} owned/supplied session modes (`?mode=chat-owned` / `?mode=chat-supplied`).
 * @class PopoutPluginTest.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='PopoutPluginTest.MainContainer'
         * @protected
         */
        className: 'PopoutPluginTest.MainContainer',
        /**
         * @member {Object} layout={align:'stretch',ntype:'vbox'}
         */
        layout: {align: 'stretch', ntype: 'vbox'}
    }

    /**
     * Click counter for Pane A's movable button.
     * @member {Number} countA=0
     */
    countA = 0
    /**
     * Click counter for Pane B's movable button.
     * @member {Number} countB=0
     */
    countB = 0
    /**
     * App-supplied {@link Neo.chat.Session} instance when running in `?mode=chat-supplied`.
     * @member {Neo.chat.Session|null} suppliedSession=null
     */
    suppliedSession = null

    /**
     * @summary Builds either the two-pane Popout harness or the ChatContainer owned/supplied session harness based on `?mode=`.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me     = this,
            search = Neo.windowConfigs?.[me.windowId]?.url?.search || Neo.config?.url?.search || '',
            mode   = new URLSearchParams(search).get('mode') || 'panes';

        if (mode === 'chat-owned' || mode === 'chat-supplied') {
            let sessionConfig = {
                agent: {
                    module: ReplayAgent,
                    runs  : ['../../resources/examples/chat/long-answer.jsonl'],
                    speed : 1
                }
            };

            let session = mode === 'chat-supplied'
                ? (me.suppliedSession = Neo.create(Session, sessionConfig))
                : sessionConfig;

            me.add({
                module   : ChatContainer,
                flex     : 1,
                reference: 'chat',
                session,
                windowUrl: './child/index.html'
            });
            return
        }

        me.add([{
            module   : Toolbar,
            cls      : ['popout-test-toolbar'],
            flex     : 'none',
            reference: 'toolbar',
            items    : [{
                module   : Button,
                cls      : ['popout-a-trigger'],
                handler  : me.onPopoutA.bind(me),
                reference: 'popout-a-btn',
                text     : 'Pop out A'
            }, {
                module   : Button,
                cls      : ['popout-b-trigger'],
                handler  : me.onPopoutB.bind(me),
                reference: 'popout-b-btn',
                text     : 'Pop out B'
            }]
        }, {
            module   : Container,
            cls      : ['popout-panes'],
            flex     : 1,
            layout   : {align: 'stretch', ntype: 'hbox'},
            reference: 'panes',
            items    : [{
                module   : Container,
                cls      : ['popout-pane-a'],
                flex     : 1,
                layout   : {ntype: 'fit'},
                plugins  : [{module: Popout, url: './child/index.html'}],
                reference: 'pane-a',
                items    : [{
                    module   : Button,
                    cls      : ['pane-a-counter'],
                    handler  : me.onIncrementA.bind(me),
                    reference: 'counter-a',
                    text     : 'Pane A count: 0'
                }]
            }, {
                module   : Container,
                cls      : ['popout-pane-b'],
                flex     : 1,
                layout   : {ntype: 'fit'},
                plugins  : [{module: Popout, url: './child/index.html'}],
                reference: 'pane-b',
                items    : [{
                    module   : Button,
                    cls      : ['pane-b-counter'],
                    handler  : me.onIncrementB.bind(me),
                    reference: 'counter-b',
                    text     : 'Pane B count: 0'
                }]
            }]
        }])
    }

    /**
     * @summary Increments Pane A's stateful counter button whether docked or popped out.
     * @param {Object} data
     * @protected
     */
    onIncrementA({component}) {
        this.countA++;
        component.text = `Pane A count: ${this.countA}`
    }

    /**
     * @summary Increments Pane B's stateful counter button whether docked or popped out.
     * @param {Object} data
     * @protected
     */
    onIncrementB({component}) {
        this.countB++;
        component.text = `Pane B count: ${this.countB}`
    }

    /**
     * @summary Opens Pane A's popout window.
     * @protected
     */
    onPopoutA() {
        this.getReference('pane-a')?.getPlugin('popout')?.open()
    }

    /**
     * @summary Opens Pane B's popout window.
     * @protected
     */
    onPopoutB() {
        this.getReference('pane-b')?.getPlugin('popout')?.open()
    }
}

MainContainer = Neo.setupClass(MainContainer);

export const onStart = () => Neo.app({
    mainView: MainContainer,
    name    : 'PopoutPluginTest'
});
