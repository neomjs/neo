import Base from '../core/Base.mjs';

/**
 * @summary Shared class-system helpers for normalizing declarative configs into Neo.core.Base instances.
 *
 * @class Neo.util.ClassSystem
 * @extends Neo.core.Base
 */
class ClassSystem extends Base {
    static config = {
        /**
         * @member {String} className='Neo.util.ClassSystem'
         * @protected
         */
        className: 'Neo.util.ClassSystem'
    }

    /**
     * Can get used inside beforeSet methods in case you want to create instances like stores
     * @summary Normalizes a config object, class, or instance into a Neo.core.Base instance, applying DefaultClass when module, className, and ntype are omitted.
     * @param {Object|Neo.core.Base|null} config
     * @param {Neo.core.Base|String} [DefaultClass=null]
     * @param {Object} [defaultValues={}]
     * @returns {Neo.core.Base|null} instance
     */
    static beforeSetInstance(config, DefaultClass=null, defaultValues={}) {
        let configType       = Neo.typeOf(config),
            defaultClassName = null;

        if (Neo.isString(DefaultClass)) {
            defaultClassName = DefaultClass;
            DefaultClass     = Neo.ns(DefaultClass)
        }

        if (!config && DefaultClass) {
            config = Neo.create(DefaultClass, {...defaultValues})
        } else if (configType === 'NeoClass') {
            config = Neo.create(config, {...defaultValues})
        } else if (configType === 'Object') {
            if (config.ntype) {
                config = Neo.ntype({
                    ...defaultValues,
                    ...config
                })
            } else {
                let newConfig = {};

                if (DefaultClass && !config.className) {
                    newConfig.module = DefaultClass
                }

                Object.assign(newConfig, {
                    ...defaultValues,
                    ...config
                });

                if (!newConfig.className && !newConfig.module && defaultClassName) {
                    let importHint = ' Import the class first or pass "module" in the config object.';

                    if (defaultClassName.startsWith('Neo.')) {
                        let className  = defaultClassName.split('.').at(-1),
                            modulePath = `../../../node_modules/neo.mjs/src/${defaultClassName.slice(4).replace(/\./g, '/')}.mjs`;

                        importHint = ` Import it via a workspace-relative path (e.g. "import ${className} from '${modulePath}';", adjusting "../" to your file depth) and pass "module: ${className}" in the config object.`
                    }

                    console.error(
                        `ClassSystem.beforeSetInstance: default class "${defaultClassName}" is not loaded.${importHint}`,
                        config
                    );

                    return null
                }

                config = Neo.create(newConfig)
            }
        } else if (configType === 'NeoInstance') {
            if (defaultValues?.listeners) {
                config.on(defaultValues.listeners)
            }
        }

        return config
    }
}

export default Neo.setupClass(ClassSystem);
