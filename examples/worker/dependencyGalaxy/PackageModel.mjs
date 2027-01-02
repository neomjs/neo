import Model from '../../../src/data/Model.mjs';

/**
 * @summary Describes an installed npm package.
 * @class Neo.examples.worker.dependencyGalaxy.PackageModel
 * @extends Neo.data.Model
 */
class PackageModel extends Model {
    static config = {
        /**
         * @member {String} className
         * @protected
         */
        className: 'Neo.examples.worker.dependencyGalaxy.PackageModel',

        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'id',         type: 'String'},
            {name: 'name',       type: 'String'},
            {name: 'version',    type: 'String'},
            {name: 'location',   type: 'String'},
            {name: 'depth',      type: 'Integer'},
            {name: 'dependents', type: 'Integer'},
            {name: 'dev',        type: 'Boolean'},
            {name: 'duplicate',  type: 'Boolean'},
            {name: 'duplicateCount', type: 'Integer'}
        ]
    }
}

export default Neo.setupClass(PackageModel);
