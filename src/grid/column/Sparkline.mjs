import ComponentColumn    from './Component.mjs';
import SparklineComponent from '../../component/Sparkline.mjs';

/**
 * @summary Renders a pooled sparkline chart inside a grid cell bound to record data arrays.
 *
 * @class Neo.grid.column.Sparkline
 * @extends Neo.grid.column.Component
 */
class Sparkline extends ComponentColumn {
    static config = {
        /**
         * @member {String} className='Neo.grid.column.Sparkline'
         * @protected
         */
        className: 'Neo.grid.column.Sparkline',
        /**
         * @member {Object} defaults
         * @protected
         */
        defaults: {
            module: SparklineComponent
        },
        /**
         * @member {String|null} rendererClassName=null
         */
        rendererClassName: null,
        /**
         * @member {String|null} rendererImportPath=null
         */
        rendererImportPath: null,
        /**
         * @member {String} type='sparkline'
         * @protected
         */
        type: 'sparkline'
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        if (me.rendererClassName || me.rendererImportPath) {
            me.defaults = {
                ...me.defaults,
                rendererClassName : me.rendererClassName,
                rendererImportPath: me.rendererImportPath
            }
        }
    }

    /**
     * Always names `labels`, so a reused cell cannot keep those of the record it showed before.
     * @param {Object} config
     * @param {Record} record
     * @returns {Object}
     */
    applyRecordConfigs(config, record) {
        return {
            labels: this.defaults?.labels ?? null,
            values: this.getRecordValue(record),
            ...config
        }
    }
}

export default Neo.setupClass(Sparkline);
