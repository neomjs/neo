import Button        from '../../../src/button/Base.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import GridContainer from '../../../src/grid/Container.mjs';
import OpticsPhysics from './OpticsPhysics.mjs';
import RowModel      from '../../../src/selection/grid/RowModel.mjs';

/**
 * @summary Interactive Optical Elements Grid and Inspector pane bound to the shared `elements` store.
 *
 * Designed to stay live whether docked beside the WebGL2 bench or torn out into its own OS browser window
 * via `Neo.dashboard.dock.Workspace`: selecting a row highlights its optical element on the bench, and
 * material, angle, refractive-index, dispersion, add, toggle, and delete controls mutate the shared store
 * directly across windows.
 *
 * @class Neo.examples.worker.neonOptics.ElementsPane
 * @extends Neo.container.Base
 */
class ElementsPane extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.ElementsPane'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.ElementsPane',
        /**
         * @member {String[]} cls=['neon-optics-elements-pane']
         * @reactive
         */
        cls: ['neon-optics-elements-pane'],
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * Shared element store injected by the owning workspace.
         * @member {Neo.data.Store|null} store=null
         */
        store: null
    }

    /**
     * Currently selected element id mirrored from the workspace.
     * @member {String|null} selectedId=null
     * @protected
     */
    selectedId = null

    /**
     * @summary Forwards an Add Element toolbar click to the owning workspace.
     * @param {Object} data Click payload
     */
    onAddElementClick(data) {
        this.fire('elementAdd', {kind: data.component.kind})
    }

    /**
     * @summary Builds the add-element strip, reactive `Neo.grid.Container`, and selected-element inspector.
     */
    onConstructed() {
        let me = this,
            grid;

        me.items = [{
            module: Container,
            cls   : ['neon-optics-add-bar'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items : [{
                module : Button,
                cls    : ['neon-optics-chip-btn'],
                handler: 'up.onAddElementClick',
                iconCls: 'fa-solid fa-play',
                kind   : 'prism',
                text   : '+ Prism'
            }, {
                module : Button,
                cls    : ['neon-optics-chip-btn'],
                handler: 'up.onAddElementClick',
                iconCls: 'fa-solid fa-circle-half-stroke',
                kind   : 'lens',
                text   : '+ Lens'
            }, {
                module : Button,
                cls    : ['neon-optics-chip-btn'],
                handler: 'up.onAddElementClick',
                iconCls: 'fa-solid fa-slash',
                kind   : 'mirror',
                text   : '+ Mirror'
            }, {
                module : Button,
                cls    : ['neon-optics-chip-btn'],
                handler: 'up.onAddElementClick',
                iconCls: 'fa-solid fa-bullseye',
                kind   : 'well',
                text   : '+ Geodesic'
            }, {
                module : Button,
                cls    : ['neon-optics-chip-btn'],
                handler: 'up.onAddElementClick',
                iconCls: 'fa-solid fa-bolt',
                kind   : 'emitter',
                text   : '+ Beam'
            }]
        }, {
            module   : GridContainer,
            cls      : ['neon-optics-grid'],
            flex     : 1,
            reference: 'elements-grid',
            rowHeight: 34,
            store    : me.store,
            view     : {
                selectionModel: {module: RowModel, singleSelect: true}
            },
            columns: [{
                dataField : 'label',
                flex      : 1,
                minWidth  : 120,
                text      : 'Element',
                columnMenu: false
            }, {
                dataField : 'kind',
                width     : 76,
                text      : 'Kind',
                columnMenu: false
            }, {
                dataField : 'angle',
                width     : 64,
                text      : 'Deg',
                columnMenu: false,
                renderer  : ({value}) => `${Math.round(Number(value || 0))}°`
            }, {
                dataField : 'materialLabel',
                width     : 124,
                text      : 'Optics',
                columnMenu: false
            }, {
                dataField : 'active',
                width     : 64,
                text      : 'On',
                columnMenu: false,
                renderer  : ({value}) => value === false ? 'Off' : 'On'
            }]
        }, {
            module: Container,
            cls   : ['neon-optics-inspector'],
            flex  : 'none',
            layout: {ntype: 'vbox', align: 'stretch'},
            items : [{
                module   : Component,
                cls      : ['neon-optics-inspector-title'],
                reference: 'inspector-summary',
                text     : 'Select an element to tune angle, glass index, or curvature'
            }, {
                module: Container,
                cls   : ['neon-optics-inspector-row'],
                flex  : 'none',
                layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                items : [{
                    module : Button,
                    cls    : ['neon-optics-mini-btn'],
                    delta  : -10,
                    handler: 'up.onRotateClick',
                    text   : '−10°'
                }, {
                    module : Button,
                    cls    : ['neon-optics-mini-btn'],
                    delta  : -2,
                    handler: 'up.onRotateClick',
                    text   : '−2°'
                }, {
                    module : Button,
                    cls    : ['neon-optics-mini-btn'],
                    delta  : 2,
                    handler: 'up.onRotateClick',
                    text   : '+2°'
                }, {
                    module : Button,
                    cls    : ['neon-optics-mini-btn'],
                    delta  : 10,
                    handler: 'up.onRotateClick',
                    text   : '+10°'
                }, {
                    module : Button,
                    cls    : ['neon-optics-mini-btn'],
                    delta  : -0.08,
                    handler: 'up.onIndexStepClick',
                    text   : 'n −'
                }, {
                    module : Button,
                    cls    : ['neon-optics-mini-btn'],
                    delta  : 0.08,
                    handler: 'up.onIndexStepClick',
                    text   : 'n +'
                }, {
                    module : Button,
                    cls    : ['neon-optics-mini-btn'],
                    delta  : -0.008,
                    handler: 'up.onDispersionStepClick',
                    text   : 'Disp −'
                }, {
                    module : Button,
                    cls    : ['neon-optics-mini-btn'],
                    delta  : 0.008,
                    handler: 'up.onDispersionStepClick',
                    text   : 'Disp +'
                }]
            }, {
                module   : Container,
                cls      : ['neon-optics-inspector-row'],
                flex     : 'none',
                layout   : {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                reference: 'material-row',
                items    : [{
                    module  : Button,
                    cls     : ['neon-optics-mat-btn'],
                    handler : 'up.onMaterialClick',
                    material: 'crown',
                    text    : 'Crown'
                }, {
                    module  : Button,
                    cls     : ['neon-optics-mat-btn'],
                    handler : 'up.onMaterialClick',
                    material: 'flint',
                    text    : 'Flint'
                }, {
                    module  : Button,
                    cls     : ['neon-optics-mat-btn'],
                    handler : 'up.onMaterialClick',
                    material: 'sapphire',
                    text    : 'Sapphire'
                }, {
                    module  : Button,
                    cls     : ['neon-optics-mat-btn'],
                    handler : 'up.onMaterialClick',
                    material: 'diamond',
                    text    : 'Diamond'
                }, {
                    module : Button,
                    cls    : ['neon-optics-mini-btn'],
                    handler: 'up.onToggleActiveClick',
                    text   : 'Toggle On/Off'
                }, {
                    module : Button,
                    cls    : ['neon-optics-mini-btn', 'neon-optics-danger-btn'],
                    handler: 'up.onDeleteClick',
                    text   : 'Remove'
                }]
            }]
        }];

        super.onConstructed();

        grid = me.getReference('elements-grid');
        grid?.view?.on('select', ({record}) => {
            if (record?.id && record.id !== me.selectedId) {
                me.selectedId = record.id;
                me.updateSummary(record);
                me.fire('elementSelect', {id: record.id})
            }
        })
    }

    /**
     * @summary Deletes the selected optical element (retaining at least one emitter).
     */
    onDeleteClick() {
        let me = this;

        if (me.selectedId) {
            me.fire('elementDelete', {id: me.selectedId})
        }
    }

    /**
     * @summary Steps Cauchy dispersion `B` on the selected refractive element or GRIN well.
     * @param {Object} data Click payload
     */
    onDispersionStepClick(data) {
        let me  = this,
            rec = me.store?.get(me.selectedId),
            next;

        if (!rec) {
            return
        }

        next = Math.round(Math.max(0, Math.min(0.10, (rec.dispersion || 0) + data.component.delta)) * 10000) / 10000;
        me.fire('elementMutate', {id: rec.id, patch: {dispersion: next}})
    }

    /**
     * @summary Steps refractive index `n0` (or GRIN `strength` / mirror `curvature`) on the selected element.
     * @param {Object} data Click payload
     */
    onIndexStepClick(data) {
        let me    = this,
            rec   = me.store?.get(me.selectedId),
            delta = data.component.delta,
            curvature, n0, strength;

        if (!rec) {
            return
        }

        if (rec.kind === 'well') {
            strength = Math.round(Math.max(0.15, Math.min(2.2, (rec.strength || 0.95) + delta * 1.5)) * 100) / 100;
            me.fire('elementMutate', {id: rec.id, patch: {n0: Math.round((1 + strength) * 100) / 100, strength}})
        } else if (rec.kind === 'mirror') {
            curvature = Math.round(Math.max(-0.006, Math.min(0.006, (rec.curvature || 0) + delta * 0.008)) * 10000) / 10000;
            me.fire('elementMutate', {id: rec.id, patch: {curvature}})
        } else {
            n0 = Math.round(Math.max(1.10, Math.min(2.80, (rec.n0 || 1.52) + delta)) * 100) / 100;
            me.fire('elementMutate', {id: rec.id, patch: {n0}})
        }
    }

    /**
     * @summary Applies one of the physical optical glass presets (Crown, Flint, Sapphire, Diamond) to the selected element.
     * @param {Object} data Click payload
     */
    onMaterialClick(data) {
        let me  = this,
            mat = OpticsPhysics.MATERIALS[data.component.material],
            rec = me.store?.get(me.selectedId),
            strength;

        if (!mat || !rec) {
            return
        }

        if (rec.kind === 'well') {
            strength = Math.round((mat.n0 - 1) * 100) / 100;
            me.fire('elementMutate', {id: rec.id, patch: {dispersion: mat.dispersion, n0: mat.n0, strength}})
        } else {
            me.fire('elementMutate', {id: rec.id, patch: {dispersion: mat.dispersion, n0: mat.n0}})
        }
    }

    /**
     * @summary Rotates the selected optical element by the button's `delta` degrees.
     * @param {Object} data Click payload
     */
    onRotateClick(data) {
        let me  = this,
            rec = me.store?.get(me.selectedId),
            angle;

        if (!rec) {
            return
        }

        angle = Math.round(((rec.angle || 0) + data.component.delta) * 10) / 10;
        me.fire('elementMutate', {id: rec.id, patch: {angle}})
    }

    /**
     * @summary Toggles the selected optical element active/inactive on the bench.
     */
    onToggleActiveClick() {
        let me  = this,
            rec = me.store?.get(me.selectedId);

        if (!rec) {
            return
        }

        me.fire('elementMutate', {id: rec.id, patch: {active: rec.active === false}})
    }

    /**
     * @summary Syncs row highlight and inspector summary text with the workspace's selected element.
     * @param {String|null} id Selected element id
     */
    syncSelection(id) {
        let me   = this,
            rec  = id ? me.store?.get(id) : null,
            grid = me.getReference('elements-grid'),
            view = grid?.view,
            sm   = view?.selectionModel,
            recordId;

        me.selectedId = id;
        me.updateSummary(rec);

        if (sm) {
            if (rec) {
                recordId = view.getRecordId(rec);

                if (recordId != null && !sm.isSelectedRow(recordId)) {
                    sm.selectRow(recordId)
                }
            } else if (sm.selectedRows?.length) {
                sm.deselectAllRows?.()
            }
        }
    }

    /**
     * @summary Updates the compact inspector readout line for the selected element.
     * @param {Object|null} rec Selected element record
     * @protected
     */
    updateSummary(rec) {
        let label = this.getReference('inspector-summary'),
            matRow, off, refractive;

        if (!label) {
            return
        }

        refractive = Boolean(rec && (rec.kind === 'prism' || rec.kind === 'lens' || rec.kind === 'well'));
        matRow     = this.getReference('material-row');

        for (let item of (matRow?.items || [])) {
            if (item.material) {
                item.disabled = !refractive
            }
        }

        if (!rec) {
            label.text = 'Select an element on the bench or grid to tune it';
            return
        }

        off        = rec.active === false ? ' [OFF]' : '';
        label.text = `${rec.label} · (${Math.round(rec.x)}, ${Math.round(rec.y)}) · ${Math.round(rec.angle || 0)}° · ${rec.materialLabel}${off}`
    }
}

export default Neo.setupClass(ElementsPane);
