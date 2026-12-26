import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'DashboardDockSplitterTest'
    }
});

import {test, expect}    from '@playwright/test';
import Neo               from '../../../../src/Neo.mjs';
import * as core         from '../../../../src/core/_export.mjs';
import DockLayoutAdapter from '../../../../src/dashboard/dock/projection/LayoutAdapter.mjs';
import DockSplitter      from '../../../../src/dashboard/dock/interaction/DockSplitter.mjs';

const createDocument = () => ({
    schema: 'neo.dock.zone.v1',
    root  : 'root',
    items : {
        left : {reference: 'left', title: 'Left'},
        right: {reference: 'right', title: 'Right'}
    },
    nodes: {
        root: {
            type       : 'split',
            orientation: 'horizontal',
            children   : ['left-tabs', 'right-tabs'],
            sizes      : [0.7, 0.3]
        },
        'left-tabs': {
            type        : 'tabs',
            items       : ['left'],
            activeItemId: 'left'
        },
        'right-tabs': {
            type        : 'tabs',
            items       : ['right'],
            activeItemId: 'right'
        }
    }
});

const createParent = () => ({
    disabled: false,
    id      : 'dock-parent',
    items   : [
        {dockNodeType: 'tabs', flex: 0.7, id: 'left-component'},
        {dockNodeType: 'splitter', id: 'dock-splitter-placeholder'},
        {dockNodeType: 'tabs', flex: 0.3, id: 'right-component'}
    ],
    getLayoutRect(ids) {
        return Promise.resolve(ids.map(id => {
            if (id === 'dock-parent') {
                return {height: 500, width: 1000, x: 0, y: 0}
            }

            if (id === 'left-component') {
                return {height: 500, width: 700, x: 0, y: 0}
            }

            return {height: 500, width: 300, x: 700, y: 0}
        }))
    }
});

const createEdgeDocument = () => ({
    schema: 'neo.dock.zone.v1',
    root  : 'root',
    items : {
        center: {reference: 'center', title: 'Center'},
        left  : {reference: 'left', title: 'Left'}
    },
    nodes: {
        root: {
            type : 'edge-zone',
            zones: {
                center: {nodeId: 'center-tabs'},
                left  : {nodeId: 'left-tabs', extent: 0.2, resizable: true}
            }
        },
        'center-tabs': {type: 'tabs', items: ['center'], activeItemId: 'center'},
        'left-tabs'  : {type: 'tabs', items: ['left'], activeItemId: 'left'}
    }
});

const createEdgeParent = () => ({
    disabled: false,
    id      : 'edge-parent',
    items   : [
        {dockNodeType: 'tabs', id: 'left-component', vdom: {id: 'left-wrapper'}},
        {dockNodeType: 'splitter', id: 'edge-splitter-placeholder'},
        {dockNodeType: 'tabs', flex: 1, id: 'center-component', vdom: {id: 'center-wrapper'}}
    ],
    getLayoutRect(ids) {
        return Promise.resolve(ids.map(id => {
            if (id === 'edge-parent') return {height: 600, width: 1000, x: 0, y: 0};
            if (id === 'left-component') return {height: 600, width: 200, x: 0, y: 0};
            return {height: 600, width: 794, x: 206, y: 0}
        }))
    },
    indexOf(item) {
        return this.items.indexOf(item)
    }
});

const createEdgeSplitter = config => {
    const instance = Neo.create(DockSplitter, {
        data: {
            dockNodeId: 'root',
            edge      : 'left',
            edgeZoneId: 'root',
            operation : 'resizeEdgeZone'
        },
        dockZoneDocument: createEdgeDocument(),
        edge            : 'left',
        edgeZoneId      : 'root',
        liveResize      : true,
        orientation     : 'horizontal',
        parentComponent : createEdgeParent(),
        resizeTarget    : 'previous',
        ...config
    });

    instance.dragZone = {
        destroy     : () => {}, dragEnd: () => {}, isDestroyed: false, registerZone: async () => {}, set: () => {},
        settleResize: () => {}
    };
    instance.dockNodeType    = 'splitter';
    instance.parent.items[1] = instance;

    return instance
};

test.describe('Neo.dashboard.dock.interaction.DockSplitter', () => {
    let splitter;

    test.afterEach(() => {
        splitter?.destroy();
        splitter = null
    });

    test('commits drag completion through resizeSplit without mutating sibling styles', async () => {
        let parent     = createParent(),
            document   = createDocument(),
            events     = [],
            original   = DockLayoutAdapter.createResizeSplitOperation,
            operations = [];

        DockLayoutAdapter.createResizeSplitOperation = function(splitterInstance, sizes) {
            operations.push({sizes: sizes?.slice?.() || sizes, splitter: splitterInstance});

            return original.call(this, splitterInstance, sizes)
        };

        try {
            splitter = Neo.create(DockSplitter, {
                boundaryIndex   : 0,
                dockZoneDocument: document,
                id              : 'dock-splitter-commit',
                orientation     : 'horizontal',
                parentComponent : parent,
                splitNodeId     : 'root'
            });

            splitter.dragZone = {
                destroy: () => {}, dragEnd: () => {}, isDestroyed: false, registerZone: async () => {}, set: () => {}
            };
            splitter.on('dockSplitterResize', data => events.push(data));

            await splitter.captureDragStart({clientX: 100, clientY: 0});
            const result = splitter.onDragEnd({clientX: 0, clientY: 0});

            expect(operations).toHaveLength(1);
            expect(operations[0].splitter).toBe(splitter);
            expect(operations[0].sizes).toEqual([600, 400]);
            expect(result.errors).toEqual([]);
            expect(result.document.nodes.root.sizes).toEqual([0.6, 0.4]);
            expect(splitter.dockZoneDocument.nodes.root.sizes).toEqual([0.6, 0.4]);
            expect(document.nodes.root.sizes).toEqual([0.7, 0.3]);
            expect(splitter.parent.items[0].style).toBeUndefined();
            expect(splitter.parent.items[2].style).toBeUndefined();
            expect(splitter.parent.disabled).toBe(false);
            expect(events).toHaveLength(1);
            expect(events[0].descriptor).toEqual({
                operation  : 'resizeSplit',
                sizes      : [600, 400],
                splitNodeId: 'root'
            })
        } finally {
            DockLayoutAdapter.createResizeSplitOperation = original
        }
    });

    test('leaves the document unchanged when the resolved size vector is rejected', async () => {
        let parent   = createParent(),
            document = createDocument(),
            rejected = [];

        splitter = Neo.create(DockSplitter, {
            boundaryIndex   : 0,
            dockZoneDocument: document,
            id              : 'dock-splitter-reject',
            orientation     : 'horizontal',
            parentComponent : parent,
            splitNodeId     : 'root'
        });

        splitter.dragZone = {
            destroy: () => {}, dragEnd: () => {}, isDestroyed: false, registerZone: async () => {}, set: () => {}
        };
        splitter.on('dockSplitterResizeRejected', data => rejected.push(data));

        await splitter.captureDragStart({clientX: 100, clientY: 0});
        const result = splitter.onDragEnd({clientX: 900, clientY: 0});

        expect(result.errors.join(' ')).toContain('must be greater than 0');
        expect(result.document.nodes.root.sizes).toEqual([0.7, 0.3]);
        expect(splitter.dockZoneDocument.nodes.root.sizes).toEqual([0.7, 0.3]);
        expect(document.nodes.root.sizes).toEqual([0.7, 0.3]);
        expect(rejected).toHaveLength(1);
        expect(rejected[0].descriptor.sizes).toEqual([1500, -500])
    });

    test('commits through an owning applyDockZoneOperation reducer and notifies onDockZoneDocumentChange', async () => {
        let parent       = createParent(),
            committedDoc = {marker: 'from-reducer'},
            reducerCalls = [],
            notifyCalls  = [];

        // No dockZoneDocument supplied: the reducer path must be preferred over the local-document fallback.
        splitter = Neo.create(DockSplitter, {
            applyDockZoneOperation(descriptor, instance) {
                reducerCalls.push({descriptor, instance});
                return {document: committedDoc, errors: []}
            },
            boundaryIndex: 0,
            id           : 'dock-splitter-reducer',
            onDockZoneDocumentChange({descriptor, document, source}) {
                notifyCalls.push({document, descriptor, instance: source})
            },
            orientation    : 'horizontal',
            parentComponent: parent,
            splitNodeId    : 'root'
        });

        splitter.dragZone = {
            destroy: () => {}, dragEnd: () => {}, isDestroyed: false, registerZone: async () => {}, set: () => {}
        };

        await splitter.captureDragStart({clientX: 100, clientY: 0});
        const result = splitter.onDragEnd({clientX: 0, clientY: 0});

        // the owning reducer is consulted with the resize descriptor + the splitter instance
        expect(reducerCalls).toHaveLength(1);
        expect(reducerCalls[0].instance).toBe(splitter);
        expect(reducerCalls[0].descriptor).toEqual({operation: 'resizeSplit', sizes: [600, 400], splitNodeId: 'root'});

        // the reducer's returned document is adopted as the splitter's doc + handed to the notify callback
        expect(result.errors).toEqual([]);
        expect(result.document).toBe(committedDoc);
        expect(splitter.dockZoneDocument).toEqual(committedDoc); // adopted (the dockZoneDocument_ config clones on set)
        expect(notifyCalls).toHaveLength(1);
        expect(notifyCalls[0].document).toBe(committedDoc);
        expect(notifyCalls[0].descriptor).toEqual({operation: 'resizeSplit', sizes: [600, 400], splitNodeId: 'root'});
        expect(notifyCalls[0].instance).toBe(splitter)
    });

    test('does not adopt or notify when the owning reducer rejects the resize', async () => {
        let parent       = createParent(),
            reducerCalls = [],
            notified     = false,
            rejected     = [];

        splitter = Neo.create(DockSplitter, {
            applyDockZoneOperation(descriptor) {
                reducerCalls.push(descriptor);
                return {document: createDocument(), errors: ['rejected by reducer']}
            },
            boundaryIndex   : 0,
            dockZoneDocument: createDocument(),
            id              : 'dock-splitter-reducer-reject',
            onDockZoneDocumentChange() {
                notified = true
            },
            orientation    : 'horizontal',
            parentComponent: parent,
            splitNodeId    : 'root'
        });

        splitter.dragZone = {
            destroy: () => {}, dragEnd: () => {}, isDestroyed: false, registerZone: async () => {}, set: () => {}
        };
        splitter.on('dockSplitterResizeRejected', data => rejected.push(data));

        await splitter.captureDragStart({clientX: 100, clientY: 0});
        const result = splitter.onDragEnd({clientX: 0, clientY: 0});

        expect(reducerCalls).toHaveLength(1);                                    // the reducer WAS consulted
        expect(result.errors).toEqual(['rejected by reducer']);
        expect(notified).toBe(false);                                            // notify is gated on success — NOT fired
        expect(splitter.dockZoneDocument.nodes.root.sizes).toEqual([0.7, 0.3]);  // the local doc is left untouched
        expect(rejected).toHaveLength(1)                                         // the rejection event fired instead
    });

    test('edge terminal normalizes the bounded pixel preview into one resizeEdgeZone commit', async () => {
        let document   = createEdgeDocument(),
            operations = [];

        splitter = createEdgeSplitter({
            applyDockZoneOperation(descriptor) {
                operations.push(descriptor);
                return Neo.dashboard.dock.model.Operations.applyOperation(document, descriptor)
            },
            dockZoneDocument: document,
            id              : 'dock-edge-splitter-commit'
        });

        await splitter.captureDragStart({clientX: 200, clientY: 0});

        const result = splitter.onDragEnd({
            clientX         : 240,
            clientY         : 0,
            resizeAxis      : 'width',
            resizeGeneration: 7,
            resizeSize      : 240,
            resizeTargetId  : 'left-wrapper'
        });

        expect(operations).toEqual([{
            operation : 'resizeEdgeZone',
            edgeZoneId: 'root',
            edge      : 'left',
            extent    : 0.24
        }]);
        expect(result.errors).toEqual([]);
        expect(result.document.nodes.root.zones.left.extent).toBe(0.24);
        // minSize: 1 is the commit-domain floor — resizeEdgeZone validates extent on the OPEN
        // interval (0,1), so the registered preview window must exclude the 0px frame even when
        // a consumer's CSS zeroes the band's own minimum.
        expect(splitter.getResizeConfig()).toEqual({
            axis                 : 'width',
            awaitWorkerSettlement: true,
            minSize              : 1,
            parentId             : 'edge-parent',
            preview              : true,
            resizeNext           : false,
            splitterSize         : 6,
            targetId             : 'left-wrapper'
        })
    });

    test('instance edge identity cannot be hijacked by colliding StateProvider data', () => {
        splitter = createEdgeSplitter({id: 'dock-edge-splitter-provider-collision'});

        splitter.getStateProvider = () => ({
            getHierarchyData: () => ({
                dockNodeId: 'provider-root',
                edge      : 'right',
                edgeZoneId: 'provider-root',
                operation : 'resizeEdgeZone'
            })
        });

        expect(DockLayoutAdapter.createResizeEdgeZoneOperation(splitter, 0.25)).toEqual({
            operation : 'resizeEdgeZone',
            edgeZoneId: 'root',
            edge      : 'left',
            extent    : 0.25
        });

        splitter.edge       = null;
        splitter.edgeZoneId = null;

        expect(splitter.isEdgeZoneResize(), 'provider data cannot reclassify a split affordance as an edge affordance')
            .toBe(false)
    });

    test('a cancelled edge terminal restores presentation and commits zero operations', async () => {
        const operations = [];

        splitter = createEdgeSplitter({
            applyDockZoneOperation(descriptor) {
                operations.push(descriptor);
                return {document: createEdgeDocument(), errors: []}
            },
            id: 'dock-edge-splitter-cancel'
        });

        await splitter.captureDragStart({clientX: 200, clientY: 0});
        splitter.onDragEnd({cancelled: true, clientX: 240, clientY: 0, resizeSize: 240});

        expect(operations).toEqual([]);
        expect(splitter.dragStartState).toBeNull()
    });

    test('Escape cancel retires the dock geometry snapshot without waiting for drag:end', async () => {
        const operations = [];

        splitter = createEdgeSplitter({
            applyDockZoneOperation(descriptor) {
                operations.push(descriptor);
                return {document: createEdgeDocument(), errors: []}
            },
            id: 'dock-edge-splitter-escape'
        });

        await splitter.captureDragStart({clientX: 200, clientY: 0});
        expect(splitter.dragStartState).not.toBeNull();

        splitter.onDragCancel({key: 'Escape'});

        expect(operations).toEqual([]);
        expect(splitter.dragStartState).toBeNull()
    });

    test('a rejected edge terminal restores the exact pending main-thread preview', async () => {
        const document    = createEdgeDocument(),
              notifies    = [],
              settlements = [];

        splitter = createEdgeSplitter({
            applyDockZoneOperation() {
                return {document, errors: ['rejected edge extent']}
            },
            dockZoneDocument: document,
            id              : 'dock-edge-splitter-reject',
            onDockZoneDocumentChange({descriptor, document, source}) {
                notifies.push({current: document, descriptor, instance: source})
            }
        });

        splitter.dragZone.settleResize = data => settlements.push(data);

        await splitter.captureDragStart({clientX: 200, clientY: 0});
        const result = splitter.onDragEnd({
            clientX         : 240,
            clientY         : 0,
            resizeGeneration: 9,
            resizeSize      : 240,
            resizeTargetId  : 'left-wrapper'
        });

        expect(result.errors).toEqual(['rejected edge extent']);
        expect(notifies, 'unchanged projection is not a presentation rollback mechanism').toEqual([]);
        expect(settlements).toEqual([{
            resizeGeneration: 9,
            resizeTargetId  : 'left-wrapper',
            restore         : true
        }]);
        expect(document.nodes.root.zones.left.extent).toBe(0.2)
    });

    test('a zero-pixel terminal lands outside the open extent interval: refused, restored, uncommitted', async () => {
        // The exact fingerprint the descriptor's minSize floor exists to prevent: a consumer
        // whose CSS zeroes the band minimum lets the preview collapse to 0px, and 0 / parentSize
        // is an extent the model refuses on the OPEN interval (0,1). The worker half must refuse
        // loudly and settle a restore — never commit a vanished band.
        const document    = createEdgeDocument(),
              settlements = [];

        splitter = createEdgeSplitter({
            dockZoneDocument: document,
            id              : 'dock-edge-splitter-zero-extent'
        });

        splitter.dragZone.settleResize = data => settlements.push(data);

        await splitter.captureDragStart({clientX: 200, clientY: 0});
        const result = splitter.onDragEnd({
            clientX         : 0,
            clientY         : 0,
            resizeGeneration: 11,
            resizeSize      : 0,
            resizeTargetId  : 'left-wrapper'
        });

        expect(result.errors).toEqual(['extent must be a finite number between 0 and 1']);
        expect(settlements).toEqual([{
            resizeGeneration: 11,
            resizeTargetId  : 'left-wrapper',
            restore         : true
        }]);
        expect(splitter.dockZoneDocument.nodes.root.zones.left.extent).toBe(0.2)
    });

    test('edge DockSplitter preserves sibling and active-card minSize above 1px instead of clobbering to 1', () => {
        splitter = createEdgeSplitter({
            id: 'dock-edge-splitter-preserve-min-size'
        });

        splitter.parent.items[0].style         = {minHeight: 0, minWidth: 0};
        splitter.parent.items[0].getActiveCard = () => ({minWidth: 185});

        expect(splitter.getResizeConfig()).toEqual({
            axis                 : 'width',
            awaitWorkerSettlement: true,
            minSize              : 185,
            parentId             : 'edge-parent',
            preview              : true,
            resizeNext           : false,
            splitterSize         : 6,
            targetId             : 'left-wrapper'
        })
    });

    test('split-boundary DockSplitter forwards aggregated multi-sibling minSize and counterMinSize onto the conserved-pair descriptor', () => {
        const parent = {
            disabled: false,
            id      : 'dock-nested-parent',
            layout  : {align: 'stretch', ntype: 'hbox'},
            items   : [{
                dockNodeType: 'split',
                flex        : 0.5,
                id          : 'left-vertical-split',
                layout      : {align: 'stretch', ntype: 'vbox'},
                orientation : 'vertical',
                style       : {minHeight: 0, minWidth: 0},
                items       : [
                    {dockNodeType: 'tabs', getActiveCard: () => ({minWidth: 140}), id: 'left-top-tabs', layout: {ntype: 'card'}},
                    {dockNodeType: 'splitter', id: 'left-inner-splitter', ntype: 'dashboard-dock-splitter', size: 6},
                    {dockNodeType: 'tabs', getActiveCard: () => ({minWidth: 220}), id: 'left-bottom-tabs', layout: {ntype: 'card'}}
                ]
            }, {
                dockNodeType: 'splitter',
                id          : 'dock-nested-splitter-placeholder',
                ntype       : 'dashboard-dock-splitter'
            }, {
                dockNodeType: 'split',
                flex        : 0.5,
                id          : 'right-horizontal-split',
                layout      : {align: 'stretch', ntype: 'hbox'},
                orientation : 'horizontal',
                style       : {minHeight: 0, minWidth: 0},
                items       : [
                    {dockNodeType: 'tabs', id: 'right-a-tabs', layout: {ntype: 'card'}, minWidth: 110},
                    {dockNodeType: 'splitter', id: 'right-inner-splitter', ntype: 'dashboard-dock-splitter', size: 6},
                    {dockNodeType: 'tabs', id: 'right-b-tabs', layout: {ntype: 'card'}, minWidth: 130}
                ]
            }]
        };

        splitter = Neo.create(DockSplitter, {
            boundaryIndex   : 0,
            dockZoneDocument: createDocument(),
            id              : 'dock-nested-splitter',
            orientation     : 'horizontal',
            parentComponent : parent,
            splitNodeId     : 'root'
        });

        splitter.dockNodeType    = 'splitter';
        splitter.parent.items[1] = splitter;

        expect(splitter.getResizeConfig()).toEqual({
            awaitWorkerSettlement: true,
            axis                 : 'width',
            counterMinSize       : 246,
            counterTargetId      : 'right-horizontal-split',
            minSize              : 220,
            parentId             : 'dock-nested-parent',
            preview              : true,
            resizeNext           : false,
            splitterSize         : 6,
            targetId             : 'left-vertical-split'
        })
    });

    test('Resize conserved-pair (counterTargetId) branch honors minSize and counterMinSize inside [1, pairTotal - 1]', async () => {
        const originalDocument  = globalThis.document,
              originalDomAccess = Neo.main.DomAccess,
              originalWindow    = globalThis.window;

        globalThis.document = new EventTarget();
        globalThis.window   = new EventTarget();
        delete Neo.main.DomAccess;

        const {default: DomAccess} = await import('../../../../src/main/DomAccess.mjs'),
              {default: Resize}    = await import('../../../../src/main/draggable/Resize.mjs');

        const createStyle = initial => {
            const values = new Map(Object.entries(initial));

            return {
                getPropertyPriority: () => '',
                getPropertyValue   : key => values.get(key) || '',
                removeProperty     : key => values.delete(key),
                setProperty        : (key, value) => values.set(key, value)
            }
        };

        const originalGetElement       = DomAccess.getElement,
              originalGetLayoutRect    = DomAccess.getLayoutRect,
              originalGetComputedStyle = globalThis.getComputedStyle,
              parent                   = {},
              targetStyle              = createStyle({flex: '0.5 1 0%'}),
              counterStyle             = createStyle({flex: '0.5 1 0%'}),
              target                   = {style: targetStyle},
              counter                  = {style: counterStyle};

        DomAccess.getElement    = id => ({counter, parent, target})[id] || null;
        DomAccess.getLayoutRect = element => {
            if (element === parent) return {height: 500, width: 606};
            return {height: 500, width: 300}
        };
        globalThis.getComputedStyle = () => ({
            getPropertyValue: key => key === 'min-width' ? '0px' : 'none'
        });

        try {
            const resize = new Resize(),
                  state  = resize.createState({
                      awaitWorkerSettlement: true,
                      axis                 : 'width',
                      counterMinSize       : 240,
                      counterTargetId      : 'counter',
                      minSize              : 220,
                      parentId             : 'parent',
                      preview              : true,
                      resizeNext           : false,
                      splitterSize         : 6,
                      targetId             : 'target'
                  }, {clientX: 300});

            resize.state = state;

            expect(state.pairTotal).toBe(600);
            expect(state.minSize).toBe(220);
            expect(state.maxSize).toBe(360);

            expect(resize.apply({clientX: 50, clientY: 0})).toBe(220);
            expect(targetStyle.getPropertyValue('width')).toBe('220px');
            expect(counterStyle.getPropertyValue('width')).toBe('380px');

            expect(resize.apply({clientX: 550, clientY: 0})).toBe(360);
            expect(targetStyle.getPropertyValue('width')).toBe('360px');
            expect(counterStyle.getPropertyValue('width')).toBe('240px');

            const unconstrained = resize.createState({
                awaitWorkerSettlement: true,
                axis                 : 'width',
                counterTargetId      : 'counter',
                parentId             : 'parent',
                preview              : true,
                resizeNext           : false,
                splitterSize         : 6,
                targetId             : 'target'
            }, {clientX: 300});

            expect(unconstrained.minSize).toBe(1);
            expect(unconstrained.maxSize).toBe(599)
        } finally {
            DomAccess.getElement    = originalGetElement;
            DomAccess.getLayoutRect = originalGetLayoutRect;
            originalDomAccess === undefined
                ? delete Neo.main.DomAccess
                : Neo.main.DomAccess = originalDomAccess;
            originalDocument === undefined
                ? delete globalThis.document
                : globalThis.document = originalDocument;
            originalWindow === undefined
                ? delete globalThis.window
                : globalThis.window = originalWindow;
            originalGetComputedStyle === undefined
                ? delete globalThis.getComputedStyle
                : globalThis.getComputedStyle = originalGetComputedStyle
        }
    });
});

test.describe('Neo.dashboard.dock.interaction.DockSplitter — drag-proxy token projection', () => {
    /**
     * The projection restates the `--neo-dock-splitter-*` contract in JS, and a restatement drifts.
     * This is the guard that makes the restatement safe: it parses the engine's own `.neo-dashboard`
     * block and fails when the two sets diverge, so a token added to the stylesheet without a line
     * in `proxyProjectedTokens` turns this red instead of silently vanishing from every drag proxy.
     *
     * Parsing the SSOT rather than pinning a count on purpose — a count arm would pass whenever an
     * addition and a removal cancelled out.
     */
    test('the projected token list matches the engine stylesheet exactly, in both directions', async () => {
        const fs   = await import('node:fs/promises'),
              path = await import('node:path'),
              url  = await import('node:url');

        const cssPath = path.resolve(
            path.dirname(url.fileURLToPath(import.meta.url)),
            '../../../../resources/css/src/dashboard/Container.css'
        );

        const source = await fs.readFile(cssPath, 'utf8'),
              open   = source.indexOf('.neo-dashboard {'),
              block  = source.slice(open, source.indexOf('\n}', open));

        expect(open, 'the .neo-dashboard token block must be locatable').toBeGreaterThan(-1);

        const declared = [...new Set(
            [...block.matchAll(/(--neo-dock-splitter-[a-z-]+)\s*:/g)].map(match => match[1])
        )].sort();

        // Non-vacuity: a regex that matched nothing would make the comparison below trivially
        // satisfiable by an empty projection list.
        expect(declared.length, 'the parse must find the engine tokens, not silently match nothing')
            .toBeGreaterThan(5);

        expect([...DockSplitter.proxyProjectedTokens].sort(),
            'every engine splitter token is projected, and nothing is projected that the engine does not declare'
        ).toEqual(declared)
    })
});
