import Component     from '../../../../../src/component/Base.mjs';
import DockWorkspace from '../../../../../src/dashboard/dock/Workspace.mjs';
import Viewport      from '../../../../../src/container/Viewport.mjs';
import '../../../../../src/tab/Container.mjs';

const fixtureDocument = {
    schema: 'neo.dock.zone.v1',
    root  : 'root',
    items : {
        alpha    : {reference: 'alpha',     title: 'Alpha'},
        beta     : {reference: 'beta',      title: 'Beta'},
        delegated: {reference: 'delegated', title: 'Delegated'},
        railed   : {
            reference : 'railed',
            title     : 'Railed',
            autoHidden: true,
            locked    : true
        },
        reader: {
            reference : 'reader',
            title     : 'Reader',
            autoHidden: true,
            locked    : true
        }
    },
    nodes: {
        root       : {type: 'edge-zone', zones: {
            center: {nodeId: 'main-tabs'},
            right : {nodeId: 'edge-tabs', extent: 0.25}
        }},
        'main-tabs': {type: 'tabs', items: ['alpha', 'beta', 'delegated'], activeItemId: 'alpha'},
        'edge-tabs': {type: 'tabs', items: ['railed', 'reader'], activeItemId: 'railed'}
    }
};

/**
 * @summary A pane that owns its lock presentation through `dockLock(locked)`: it disables one of its
 * controls and leaves the other live, the read-only shape a form or grid would take.
 */
class DelegatingLockPane extends Component {
    static config = {
        /**
         * @member {String} className='Test.Playwright.Component.DockLock.DelegatingPane'
         * @protected
         */
        className: 'Test.Playwright.Component.DockLock.DelegatingPane',
        /**
         * @member {String[]} cls=['dock-lock-test-pane','dock-lock-delegating-pane']
         */
        cls: ['dock-lock-test-pane', 'dock-lock-delegating-pane']
    }

    /**
     * Spec-readable log of every value the engine handed to the hook, in order.
     * @member {Boolean[]} lockCalls=[]
     */
    lockCalls = []

    /**
     * Child ids derive from the pane id, so the in-flow and the rail-revealed instance never collide.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        const me = this;

        me.vdom.cn = [
            {tag: 'button', id: `${me.id}-control`, text: 'Delegated control'},
            {tag: 'button', id: `${me.id}-keep`,    text: 'Stays live'}
        ]
    }

    /**
     * The engine's lock delegation contract: `true` on lock, `false` on unlock, once per transition.
     * @param {Boolean} locked
     */
    dockLock(locked) {
        const me      = this,
              control = me.vdom.cn[0];

        me.lockCalls.push(locked);

        if (locked) {
            control.disabled = true
        } else {
            delete control.disabled
        }

        me.update()
    }
}

DelegatingLockPane = Neo.setupClass(DelegatingLockPane);

/**
 * @summary Rendered-browser fixture for committed dock lock, inert restoration, source suppression,
 * and rail-reveal composition.
 */
class LockFixtureWorkspace extends DockWorkspace {
    static config = {
        /**
         * @member {String} className='Test.Playwright.Component.DockLock.Workspace'
         * @protected
         */
        className: 'Test.Playwright.Component.DockLock.Workspace',
        /**
         * @member {Boolean} enableDockCloseAction=true
         */
        enableDockCloseAction: true,
        /**
         * @member {Boolean} enableDockLockAction=true
         */
        enableDockLockAction: true,
        /**
         * @member {String} id='dock-lock-workspace'
         */
        id: 'dock-lock-workspace',
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * Spec trigger: one JSON operation descriptor is reduced through the real model boundary.
         * @member {String|null} operationJson_=null
         * @reactive
         */
        operationJson_: null,
        /**
         * Spec trigger: awaits the live Workspace refresh chain and mirrors the settled value.
         * @member {Number} settleProbeCount_=0
         * @reactive
         */
        settleProbeCount_: 0
    }

    /**
     * Spec-readable committed-document mirror.
     * @member {String|null} docJson=null
     */
    docJson = null

    /**
     * Spec-readable result of the latest programmatic operation.
     * @member {String|null} operationResultJson=null
     */
    operationResultJson = null

    /**
     * Last refresh-chain settlement observed by {@link #settleProbeCount}.
     * @member {Number} settledProbeCount=0
     */
    settledProbeCount = 0

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetOperationJson(value, oldValue) {
        if (oldValue === undefined || !value) {
            return
        }

        const descriptor = JSON.parse(value),
              result     = this.applyDockZoneOperation(descriptor);

        if (result && !result.errors?.length && result.document) {
            this.onDockZoneDocumentChange({descriptor, document: result.document, source: this})
        }

        this.operationResultJson = JSON.stringify({
            errors  : result?.errors || [],
            document: result?.document || null
        })
    }

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    async afterSetSettleProbeCount(value, oldValue) {
        if (oldValue === undefined) {
            return
        }

        await this.refreshPromise;

        !this.isDestroyed && (this.settledProbeCount = value)
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        this.add(this.projectDockModel());
        this.onDockZoneDocumentChange({document: structuredClone(fixtureDocument)})
    }

    /**
     * @param {Object}      [data={}]
     * @param {Object|null} [data.descriptor=null]
     * @param {Object|null} [data.document=null]
     * @param {Object|null} [data.source=null]
     */
    onDockZoneDocumentChange({descriptor=null, document=null, source=null}={}) {
        super.onDockZoneDocumentChange({descriptor, document, source});
        this.docJson = JSON.stringify(this.dockModel)
    }

    /**
     * @summary Resolves one test pane. Beta deliberately owns inert before dock lock touches it;
     * delegated (in flow) and reader (on the rail) implement the `dockLock(locked)` hook.
     * @param {String} itemId
     * @param {Object} item
     * @returns {Object}
     */
    resolvePane(itemId, item) {
        const style = {
            alignItems    : 'center',
            display       : 'flex',
            justifyContent: 'center'
        };

        if (itemId === 'delegated' || itemId === 'reader') {
            return {
                module: DelegatingLockPane,
                id    : `dock-lock-pane-${itemId}`,
                style
            }
        }

        const vdom = {
            cn: [{
                tag : 'button',
                id  : `dock-lock-control-${itemId}`,
                text: `${item?.title || itemId} control`
            }]
        };

        itemId === 'beta' && (vdom.inert = true);

        return {
            cls  : ['dock-lock-test-pane'],
            id   : `dock-lock-pane-${itemId}`,
            ntype: 'component',
            style,
            vdom
        }
    }
}

LockFixtureWorkspace = Neo.setupClass(LockFixtureWorkspace);

export const onStart = () => Neo.app({
    mainView: {
        module: Viewport,
        items : [{module: LockFixtureWorkspace, flex: 1}]
    },
    name: 'Test.Playwright.DockLock'
});
