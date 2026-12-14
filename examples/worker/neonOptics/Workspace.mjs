import BenchCanvas    from './BenchCanvas.mjs';
import BenchCodec     from './BenchCodec.mjs';
import DockWorkspace  from '../../../src/dashboard/dock/Workspace.mjs';
import ElementsPane   from './ElementsPane.mjs';
import LayoutAdapter  from '../../../src/dashboard/dock/projection/LayoutAdapter.mjs';
import OpticsPhysics  from './OpticsPhysics.mjs';
import Presets        from './Presets.mjs';
import SpectrumCanvas from './SpectrumCanvas.mjs';

/**
 * @summary Multi-window DockWorkspace coordinating the WebGL2 Optical Bench, reactive Optical Elements Grid,
 * and live Spectral & Caustic Analyzer across windows over SharedWorker.
 *
 * Each pane is materialized once and keeps its shared `BenchState` store and live synchronization even
 * when popped out into separate OS browser windows.
 *
 * @class Neo.examples.worker.neonOptics.Workspace
 * @extends Neo.dashboard.dock.Workspace
 */
class OpticsWorkspace extends DockWorkspace {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.Workspace'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.Workspace',
        /**
         * Active declared dock perspective (`'desktop'` split or `'compact'` tabbed phone layout).
         * @member {String} activePerspective='desktop'
         * @reactive
         */
        activePerspective: 'desktop',
        /**
         * @member {String[]} cls=['neon-optics-workspace']
         * @reactive
         */
        cls: ['neon-optics-workspace'],
        /**
         * @member {Boolean} enableDockTearOutLifecycle=true
         */
        enableDockTearOutLifecycle: true,
        /**
         * @member {Object} panes
         */
        panes: {
            bench   : {module: BenchCanvas,    header: {text: 'Optical Bench'}, closable: false, pinnable: false},
            elements: {module: ElementsPane,   header: {text: 'Elements'},      closable: false, pinnable: false},
            spectrum: {module: SpectrumCanvas, header: {text: 'Spectrum'},      closable: false, pinnable: false}
        },
        /**
         * Named desktop and compact-viewport dock arrangements.
         * @member {Object} perspectives
         */
        perspectives: {
            compact: {
                center: {
                    items: ['bench', 'elements', 'spectrum']
                }
            },
            desktop: {
                center: {
                    orientation: 'horizontal',
                    sizes      : [0.64, 0.36],
                    children   : [{
                        items: ['bench']
                    }, {
                        orientation: 'vertical',
                        sizes      : [0.56, 0.44],
                        children   : [{
                            items: ['elements']
                        }, {
                            items: ['spectrum']
                        }]
                    }]
                }
            }
        }
    }

    /**
     * @summary Adds a new optical element with a collision-free id to the shared store, selects it, and updates the bench.
     * @param {String} kind
     * @returns {Object}
     */
    addElement(kind) {
        let me    = this,
            store = me.getElementsStore(),
            seq   = 1,
            item  = Presets.createElementTemplate(kind, seq);

        while (store.get(item.id)) {
            item = Presets.createElementTemplate(kind, ++seq)
        }

        store.add(item);
        me.selectElement(item.id);
        me.syncRenderers({writeHash: true});
        return item
    }

    /**
     * @summary Applies a decoded URL circuit or preset directly to the shared store.
     * @param {Object} circuit
     * @param {String} [circuit.presetId]
     * @param {Object[]} circuit.elements
     * @param {String} [circuit.subtitle]
     * @param {Boolean} [writeHash=false]
     */
    applyCircuit(circuit, writeHash=false) {
        let me       = this,
            provider = me.getStateProvider(),
            store    = me.getElementsStore(),
            first    = circuit.elements.find(e => e.kind !== 'emitter') || circuit.elements[0];

        store.data = circuit.elements.map(el => ({...el}));
        provider.setData({
            presetId   : circuit.presetId || 'custom',
            presetTitle: circuit.subtitle || 'Custom optical circuit loaded from share URL',
            selectedId : first?.id || null
        });
        me.getOpticsPane('elements')?.syncSelection(first?.id || null);
        me.syncRenderers({writeHash})
    }

    /**
     * @summary Deletes an element by id while keeping at least one beam emitter active on the bench.
     * @param {String} id
     */
    deleteElement(id) {
        let me    = this,
            store = me.getElementsStore(),
            rec   = store.get(id);

        if (!rec) {
            return
        }

        if (rec.kind === 'emitter') {
            let emitters = store.items.filter(item => item.kind === 'emitter');

            if (emitters.length <= 1) {
                return
            }
        }

        store.remove(rec);
        let next = store.items.find(item => item.kind !== 'emitter') || store.items[0] || null;
        me.selectElement(next?.id || null);
        me.syncRenderers({writeHash: true})
    }

    /**
     * @summary Keeps default tear-out routing and enables popped-out panes to return on close.
     * @returns {Object}
     */
    getDockProjectionOptions() {
        return {...super.getDockProjectionOptions(), crossWindowSortGroup: this.id}
    }

    /**
     * @summary Returns the shared `elements` store owned by `BenchState`.
     * @returns {Neo.examples.worker.neonOptics.Store}
     */
    getElementsStore() {
        return this.getStateProvider().getStore('elements')
    }

    /**
     * @summary Resolves a resident pane instance even when detached into another browser window.
     * @param {'bench'|'elements'|'spectrum'} key
     * @returns {Neo.component.Base|null}
     */
    getOpticsPane(key) {
        let declaration = this.getPaneDeclaration(key);
        return declaration && Neo.get(declaration.id)
    }

    /**
     * @summary Switches to a curated optical preset by id and syncs both canvases and URL hash.
     * @param {String} presetId
     */
    loadPreset(presetId) {
        let preset = Presets.getPreset(presetId);

        this.applyCircuit({
            presetId: preset.id,
            subtitle: preset.subtitle,
            elements: preset.elements
        }, true)
    }

    /**
     * @summary Mutates a single element record in the shared store and immediately updates both Canvas Workers.
     * @param {Object} data
     * @param {String} data.id
     * @param {Object} data.patch
     * @param {Boolean} [data.writeHash=true]
     */
    mutateElement({id, patch, writeHash=true}) {
        let me    = this,
            store = me.getElementsStore(),
            rec   = store.get(id);

        if (!rec) {
            return
        }

        rec.set(patch);
        me.getOpticsPane('elements')?.updateSummary(rec);
        me.syncRenderers({writeHash})
    }

    /**
     * @summary Nudges the selected element by `(dx, dy)` mm inside bench boundaries.
     * @param {Number} dx
     * @param {Number} dy
     */
    nudgeSelected(dx, dy) {
        let me  = this,
            id  = me.getStateProvider().getData('selectedId'),
            rec = id ? me.getElementsStore().get(id) : null;

        if (!rec) {
            return
        }

        me.mutateElement({
            id,
            patch: {
                x: Math.round(Math.max(24, Math.min(OpticsPhysics.BENCH_WIDTH  - 24, rec.x + dx))),
                y: Math.round(Math.max(24, Math.min(OpticsPhysics.BENCH_HEIGHT - 24, rec.y + dy)))
            },
            writeHash: true
        })
    }

    /**
     * @summary Materializes each resident pane once and binds cross-pane reactivity that survives tear-out.
     * @param {String} key
     * @param {Object} item
     * @returns {Neo.component.Base}
     */
    resolvePane(key, item) {
        let me          = this,
            declaration = super.resolvePane(key, item);

        if (!me.getPaneDeclaration(key) || Neo.typeOf(declaration) === 'NeoInstance') {
            return declaration
        }

        let config   = LayoutAdapter.decorateItemConfig(declaration, key, item),
            provider = me.getStateProvider(),
            store    = me.getElementsStore();

        if (key === 'bench') {
            let bench = Neo.create({...config});

            bench.on({
                benchDragEnd    : () => me.syncUrlHash(),
                benchElementEdit: ({id, patch}) => me.mutateElement({id, patch, writeHash: false}),
                benchNudge      : ({dx, dy}) => me.nudgeSelected(dx, dy),
                benchRotate     : ({deltaDeg}) => me.rotateSelected(deltaDeg),
                benchSelect     : ({id}) => me.selectElement(id),
                canvasReady     : () => me.syncRenderers({writeHash: false})
            });

            me.syncRenderers({benchOverride: bench, writeHash: false});
            return bench
        }

        if (key === 'elements') {
            let pane = Neo.create({...config, store});

            pane.on({
                elementAdd   : ({kind}) => me.addElement(kind),
                elementDelete: ({id}) => me.deleteElement(id),
                elementMutate: ({id, patch}) => me.mutateElement({id, patch, writeHash: true}),
                elementSelect: ({id}) => me.selectElement(id)
            });

            pane.syncSelection(provider.getData('selectedId'));
            return pane
        }

        if (key === 'spectrum') {
            let spec = Neo.create({...config});

            spec.on('canvasReady', () => me.syncRenderers({writeHash: false}));
            me.syncRenderers({spectrumOverride: spec, writeHash: false});
            return spec
        }

        return Neo.create(config)
    }

    /**
     * @summary Rotates the selected element by `deltaDeg` degrees.
     * @param {Number} deltaDeg
     */
    rotateSelected(deltaDeg) {
        let me  = this,
            id  = me.getStateProvider().getData('selectedId'),
            rec = id ? me.getElementsStore().get(id) : null;

        if (!rec) {
            return
        }

        me.mutateElement({
            id,
            patch: {
                angle: Math.round(((rec.angle || 0) + deltaDeg) * 10) / 10
            },
            writeHash: true
        })
    }

    /**
     * @summary Updates selected element id across the WebGL2 bench and Elements Grid.
     * @param {String|null} id
     */
    selectElement(id) {
        let me       = this,
            provider = me.getStateProvider();

        provider.setData('selectedId', id);
        me.getOpticsPane('elements')?.syncSelection(id);
        me.syncRenderers({writeHash: false})
    }

    /**
     * @summary Enables or disables continuous Canvas-Worker sweep animation.
     * @param {Boolean} enabled
     */
    setAutoSweep(enabled) {
        let me   = this,
            next = Boolean(enabled);

        me.getStateProvider().setData('autoSweep', next);
        me.getOpticsPane('bench')?.setAutoSweep(next)
    }

    /**
     * @summary Pushes the current store elements to both `BenchCanvas` and `SpectrumCanvas` (wherever windowed).
     * @param {Object} [data={}]
     * @param {Neo.examples.worker.neonOptics.BenchCanvas|null} [data.benchOverride=null]
     * @param {Neo.examples.worker.neonOptics.SpectrumCanvas|null} [data.spectrumOverride=null]
     * @param {Boolean} [data.writeHash=false]
     */
    syncRenderers({benchOverride=null, spectrumOverride=null, writeHash=false}={}) {
        let me         = this,
            provider   = me.getStateProvider(),
            store      = me.getElementsStore(),
            elements   = store.toPlainElements(),
            selectedId = provider.getData('selectedId'),
            bench      = benchOverride || me.getOpticsPane('bench'),
            spectrum   = spectrumOverride || me.getOpticsPane('spectrum');

        bench?.pushScene(elements, selectedId);

        if (spectrum) {
            let traced = OpticsPhysics.traceBench(elements);

            spectrum.pushSnapshot({
                angularBins: Array.from(traced.angularBins),
                spectrum   : traced.spectrum,
                stats      : traced.stats
            })
        }

        if (writeHash) {
            me.syncUrlHash()
        }
    }

    /**
     * @summary Encodes the active bench circuit into the browser URL hash without reloading the page.
     * @returns {String} The encoded `#bench=...` hash string
     */
    syncUrlHash() {
        let me       = this,
            provider = me.getStateProvider(),
            hash     = BenchCodec.encode({
                presetId: provider.getData('presetId'),
                elements: me.getElementsStore().toPlainElements()
            });

        Neo.Main.setRoute({replace: true, value: hash, windowId: me.windowId});
        return hash
    }
}

export default Neo.setupClass(OpticsWorkspace);
