import Button    from '../../../src/button/Base.mjs';
import Component from '../../../src/component/Base.mjs';
import Dialog    from '../../../src/dialog/Base.mjs';

/**
 * @summary A small dialog the watched app opens so the watcher can show its components come and go.
 * @class Neo.examples.worker.insideNeo.WatchedDialog
 * @extends Neo.dialog.Base
 */
class WatchedDialog extends Dialog {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.WatchedDialog'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.WatchedDialog',
        /**
         * @member {String} closeAction='close'
         */
        closeAction: 'close',
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Component,
            flex  : 'none',
            text  : 'This dialog holds components of the watched app. Close it and watch them leave the picture.'
        }, {
            module  : Button,
            flex    : 'none',
            handler : 'up.onCloseClick',
            reference: 'close-dialog',
            text    : 'Close dialog'
        }],
        /**
         * @member {String} title='A dialog in the watched app'
         */
        title: 'A dialog in the watched app',
        /**
         * @member {Object} wrapperStyle
         */
        wrapperStyle: {height: '220px', width: '380px'}
    }

    /**
     * @summary Closes this dialog.
     */
    onCloseClick() {
        this.close()
    }
}

export default Neo.setupClass(WatchedDialog);
