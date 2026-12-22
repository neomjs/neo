import Base     from './Base.mjs';
import NeoArray from '../util/Array.mjs';

/**
 * @summary Turns a container into a CSS grid.
 *
 * `layout: 'grid'` only sets `display: grid`, so define columns, rows and gaps for the container in CSS. For tabular
 * data use {@link Neo.grid.Container}.
 * @class Neo.layout.Grid
 * @extends Neo.layout.Base
 */
class Grid extends Base {
    static config = {
        /**
         * @member {String} className='Neo.layout.Grid'
         * @protected
         */
        className: 'Neo.layout.Grid',
        /**
         * @member {String} ntype='layout-hbox'
         * @protected
         */
        ntype: 'layout-grid',
        /**
         * @member {String|null} containerCls='neo-layout-fit'
         * @protected
         * @reactive
         */
        containerCls: 'neo-layout-grid'
    }
}

export default Neo.setupClass(Grid);
