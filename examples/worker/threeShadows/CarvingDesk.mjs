import Component from '../../../src/component/Base.mjs';
import {size}    from './sculpture.mjs';

export const directions = ['Front', 'Right', 'Top'];

/**
 * @summary An editable silhouette at hand size, with three small contact prints of the actual cast shadows.
 * @class Neo.examples.worker.threeShadows.CarvingDesk
 * @extends Neo.component.Base
 */
class CarvingDesk extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.threeShadows.CarvingDesk'
         * @protected
         */
        className: 'Neo.examples.worker.threeShadows.CarvingDesk',
        /**
         * @member {String[]} cls=['ts-desk']
         * @reactive
         */
        cls: ['ts-desk'],
        /**
         * @member {String} tag='section'
         */
        tag: 'section'
    }

    /**
     * @summary A native button keeps click, tap and keyboard activation on one path.
     * @param {Object} data
     * @param {String} data.action     Studio action to delegate.
     * @param {Object} [data.attrs={}] Additional native button attributes.
     * @param {String} data.text       Visible button label.
     * @returns {Object}
     */
    button({action, attrs={}, text}) {
        let key = attrs.data?.index ?? action;

        return {
            id  : this.id + '-control-' + key,
            tag : 'button',
            type: 'button',
            text,
            data: {shadowAction: action},
            ...attrs
        }
    }

    /**
     * @summary Updates the mask without changing the order or identity of its native editing controls.
     * @param {Object} state Stencils, chosen axis, cast model, history and available exports.
     */
    display({axis, canUndo, masks, model, objHref, printReady, shareHref}) {
        let me    = this,
            cells = masks[axis].flatMap((row, y) =>
                Array.from({length: size}, (_, x) => {
                    let requested = Boolean(row & (1 << x)),
                        cast      = Boolean(model.projections[axis][y] & (1 << x)),
                        name      = directions[axis] + ', row ' + (y + 1) + ', column ' + (x + 1);

                    return me.button({
                        action: 'cell',
                        attrs : {
                            cls           : ['ts-cell', cast ? 'ts-ink' : requested ? 'ts-missing' : 'ts-paper'],
                            data          : {shadowAction: 'cell', index: y * size + x},
                            'aria-label'  : name + (requested && !cast ? ', missing from cast' : ''),
                            'aria-pressed': String(requested)
                        },
                        text: ''
                    })
                })
            ),
            proofs = directions.map((name, index) => {
                let incomplete = masks[index].some((row, y) => row !== model.projections[index][y]);

                return {
                    id            : me.id + '-proof-' + index,
                    tag           : 'button',
                    type          : 'button',
                    cls           : ['ts-proof'],
                    'aria-label'  : 'Sight and edit ' + name.toLowerCase(),
                    'aria-pressed': String(axis === index),
                    data          : {shadowAction: 'axis', index},
                    cn            : [{
                        cls          : ['ts-mini'],
                        'aria-hidden': 'true',
                        cn           : me.proofPixels(model.projections[index])
                    }, {
                        tag : 'span',
                        text: incomplete ? name + ' · gap' : name
                    }]
                }
            }),
            desk   = me.getVdomRoot();

        desk.cn = [{
            tag : 'h2',
            text: 'Shadow plates'
        }, {
            id : me.id + '-proofs',
            cls: ['ts-proofs'],
            cn : proofs
        }, {
            cls: ['ts-edit-head'],
            cn : [{
                tag : 'h3',
                text: directions[axis] + ' stencil'
            }, {
                tag : 'span',
                text: size + ' × ' + size
            }]
        }, {
            tag : 'p',
            cls : ['ts-help'],
            text: 'Toggle a square to recarve all three shadows.'
        }, {
            id          : me.id + '-stencil',
            cls         : ['ts-stencil'],
            role        : 'group',
            'aria-label': directions[axis] + ' stencil',
            cn          : cells
        }, {
            cls: ['ts-legend'],
            cn : [
                {tag: 'i', cls: ['ts-ink'], 'aria-hidden': 'true'}, {tag: 'span', text: 'Shadow'},
                {tag: 'i', cls: ['ts-paper'], 'aria-hidden': 'true'}, {tag: 'span', text: 'Light'}
            ]
        }, {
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
        }, {
            id : me.id + '-actions',
            cls: ['ts-actions'],
            cn : [
                me.button({action: 'undo', attrs: {disabled: !canUndo}, text: 'Undo'}),
                me.button({action: 'clear', attrs: {disabled: !masks[axis].some(Boolean)}, text: 'Clear stencil'}),
                me.button({action: 'reset', text: 'Reset'})
            ]
        }, {
            cls: ['ts-files'],
            cn : [
                me.button({
                    action: 'print',
                    attrs : {
                        disabled: !printReady,
                        title   : 'Download the sculpture, its three shadows and seven build layers as a PNG'
                    },
                    text: 'Save study print'
                }), {
                    tag         : 'a',
                    href        : shareHref,
                    target      : '_blank',
                    rel         : 'noopener',
                    text        : 'Shareable link ↗',
                    'aria-label': 'Open a shareable link to this sculpture'
                }, {
                    tag            : 'a',
                    href           : model.cells.length ? objHref : null,
                    download       : 'three-shadows.obj',
                    'aria-disabled': String(!model.cells.length),
                    text           : 'Download OBJ ↓'
                }]
        }];
        me.update()
    }

    /**
     * @summary Renders a projected mask from occupied cells, always in reading order.
     * @param {Number[]} rows Seven row bitmasks of the cast.
     * @returns {Object[]}
     */
    proofPixels(rows) {
        return rows.flatMap(row =>
            Array.from({length: size}, (_, x) => ({
                tag: 'i',
                cls: [row & (1 << x) ? 'ts-ink' : 'ts-paper']
            }))
        )
    }

    /**
     * @summary Announces that the requested print could not be saved.
     */
    showPrintError() {
        this.getVdomRoot().cn.push({role: 'status', text: 'The print could not be saved. Try again.'});
        this.update()
    }
}

export default Neo.setupClass(CarvingDesk);
