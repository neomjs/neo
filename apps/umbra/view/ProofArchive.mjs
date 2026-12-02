import Button    from '../../../src/button/Base.mjs';
import Component from '../../../src/component/Base.mjs';
import Image     from '../../../src/component/Image.mjs';
import Container from '../../../src/container/Base.mjs';
import {briefs}  from '../model/Carving.mjs';

/**
 * @class Umbra.view.ProofArchive
 * @extends Neo.container.Base
 * @summary The last signed proof of each commission on this device. Reopening copies its cuts
 * back to the bench; the proof itself changes only when the visitor saves again.
 */
class ProofArchive extends Container {
    static config = {
        /** @member {String} className='Umbra.view.ProofArchive' */
        className: 'Umbra.view.ProofArchive',
        /**
         * @member {String[]} cls=['umbra-archive']
         */
        cls: ['umbra-archive'],
        /** @member {Object[]} items Device proofs and their editable copies. */
        items: [
            {module: Component, tag: 'h2', text: 'Proof archive'},
            {
                module: Component,
                cls   : ['umbra-lede'],
                text  : 'The latest signed proof for each commission is kept on this device.'
            },
            {module: Component, role: 'status', bind: {text: (data) => (data.loading ? 'Opening proofs…' : data.notice)}},
            {
                module: Container,
                cls   : ['umbra-pair'],
                layout: 'base',
                items : briefs.map((b) => ({
                    module: Container,
                    cls   : ['umbra-archive-card'],
                    layout: 'base',
                    items : [
                        {module: Component, tag: 'h3', text: b.title},
                        {
                            module: Image,
                            cls   : ['umbra-cover'],
                            alt   : 'Saved projection for ' + b.title,
                            bind  : {hidden: (data) => !data.saved[b.id], src: (data) => data.saved[b.id]?.image || null}
                        },
                        {
                            module: Component,
                            bind  : {
                                text: (data) => {
                                    const p = data.saved[b.id];
                                    return p
                                        ? `${p.count} accepted cut${p.count === 1 ? '' : 's'} · ${p.removed} cubic units removed · both plates matched`
                                        : 'No signed proof yet.';
                                }
                            }
                        },
                        {
                            module   : Button,
                            text     : 'Reopen proof',
                            ariaLabel: 'Reopen ' + b.title,
                            modelData: {id: b.id},
                            handler  : 'onReopen',
                            bind     : {disabled: (data) => data.loading || !data.saved[b.id]}
                        },
                        {
                            module   : Button,
                            text     : 'Try this tool',
                            ariaLabel: 'Try tool from ' + b.title,
                            url      : '#/trials/' + b.id,
                            urlTarget: '_self',
                            bind     : {hidden: (data) => !data.saved[b.id]}
                        },
                        {
                            module   : Button,
                            text     : 'Open commission',
                            url      : '#/studio/' + b.id,
                            urlTarget: '_self',
                            bind     : {hidden: (data) => !!data.saved[b.id]}
                        }
                    ]
                }))
            }
        ],
        /** @member {String} layout='base' */
        layout: 'base'
    };
}
export default Neo.setupClass(ProofArchive);
