import Component from '../../../src/component/Base.mjs'
import {size}    from './sculpture.mjs'

export const directions = ['Front', 'Right', 'Top']

/**
 * @class Neo.examples.worker.threeShadows.CarvingDesk
 * @extends Neo.component.Base
 * @summary An editable silhouette at hand size, with three small contact prints of the actual cast shadows.
 */
class CarvingDesk extends Component {
    static config = {
        /** @member {String} className='Neo.examples.worker.threeShadows.CarvingDesk' */
        className: 'Neo.examples.worker.threeShadows.CarvingDesk',
        /**
         * @member {String[]} cls=['ts-desk']
         */
        cls: ['ts-desk'],
        /** @member {String} tag='section' */
        tag: 'section'
    }

    /** @summary A native button keeps click, tap and keyboard activation on one path. */
    button(text, action, attrs = {}) {
        const key = attrs.data?.index ?? action
        return {id: this.id+'-control-'+key, tag: 'button', type: 'button', text, data: {shadowAction: action}, ...attrs}
    }

    /** @summary Renders a projected mask from occupied cells, always in reading order. */
    proofPixels(rows) {
        return rows.flatMap((row) =>
            Array.from({length: size}, (_, x) => ({
                tag: 'i',
                cls: [row & (1 << x) ? 'ts-ink' : 'ts-paper']
            }))
        )
    }

    /** @summary Updates the mask without changing the order or identity of its native editing controls. */
    display({axis, masks, model, shareHref, objHref, canUndo, printReady}) {
        const cells = masks[axis].flatMap((row, y) =>
            Array.from({length: size}, (_, x) => {
                const requested = Boolean(row & (1 << x)),
                    cast        = Boolean(model.projections[axis][y] & (1 << x))
                const name = directions[axis] + ', row ' + (y + 1) + ', column ' + (x + 1)
                return this.button('', 'cell', {
                    cls           : ['ts-cell', cast ? 'ts-ink' : requested ? 'ts-missing' : 'ts-paper'],
                    data          : {shadowAction: 'cell', index: y * size + x},
                    'aria-label'  : name + (requested && !cast ? ', missing from cast' : ''),
                    'aria-pressed': String(requested)
                })
            })
        )
        const proofs = directions.map((name, index) => {
            const incomplete = masks[index].some((row, y) => row !== model.projections[index][y])
            return {
                id            : this.id+'-proof-'+index,
                tag           : 'button',
                type          : 'button',
                cls           : ['ts-proof'],
                'aria-label'  : 'Sight and edit ' + name.toLowerCase(),
                'aria-pressed': String(axis === index),
                data          : {shadowAction: 'axis', index},
                cn            : [
                    {cls: ['ts-mini'], 'aria-hidden': 'true', cn: this.proofPixels(model.projections[index])},
                    {tag: 'span', text: incomplete ? name + ' · gap' : name}
                ]
            }
        })
        const desk = this.getVdomRoot()
        desk.cn = [
            {tag: 'h2', text: 'Shadow plates'},
            {id:this.id+'-proofs', cls: ['ts-proofs'], cn: proofs},
            {
                cls: ['ts-edit-head'],
                cn : [
                    {tag: 'h3', text: directions[axis] + ' stencil'},
                    {tag: 'span', text: size + ' × ' + size}
                ]
            },
            {tag: 'p', cls: ['ts-help'], text: 'Toggle a square to recarve all three shadows.'},
            {id:this.id+'-stencil', cls: ['ts-stencil'], role: 'group', 'aria-label': directions[axis] + ' stencil', cn: cells},
            {
                tag        : 'p',
                cls        : ['ts-result'],
                role       : 'status',
                'aria-live': 'polite',
                text       : model.missing
                    ? model.missing +
                      ' requested ' +
                      (model.missing === 1 ? 'square cannot' : 'squares cannot') +
                      ' cast. Stripes mark gaps.'
                    : model.cells.length
                      ? 'Every filled square casts a shadow.'
                      : 'The masks leave no solid.'
            },
            {
                id: this.id+'-actions', cls: ['ts-actions'],
                cn: [
                    this.button('Undo', 'undo', {disabled: !canUndo}),
                    this.button('Clear stencil', 'clear', {disabled: !masks[axis].some(Boolean)}),
                    this.button('Reset', 'reset')
                ]
            },
            {
                cls: ['ts-files'],
                cn : [
                    this.button('Save study print', 'print', {
                        disabled: !printReady,
                        title   : 'Download the sculpture, its three shadows and seven build layers as a PNG'
                    }),
                    {
                        tag         : 'a',
                        href        : shareHref,
                        target      : '_blank',
                        rel         : 'noopener',
                        text        : 'Shareable link ↗',
                        'aria-label': 'Open a shareable link to this sculpture'
                    },
                    {
                        tag            : 'a',
                        href           : model.cells.length ? objHref : null,
                        download       : 'three-shadows.obj',
                        'aria-disabled': String(!model.cells.length),
                        text           : 'Download OBJ ↓'
                    }
                ]
            }
        ]
        this.update()
    }
}

export default Neo.setupClass(CarvingDesk)
