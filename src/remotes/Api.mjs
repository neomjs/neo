import Base from '../core/Base.mjs';

/**
 * @summary Creates App worker methods for the backend services which the Remotes API file lists.
 *
 * With `remotesApiUrl` set, each method becomes `<namespace>.<Service>.<method>()`, and the Data worker sends its
 * request. A method with a `parser`, `normalizer` or `pipeline` runs through a {@link Neo.data.Pipeline}.
 * @class Neo.remotes.Api
 * @extends Neo.core.Base
 * @singleton
 */
class Api extends Base {
    static config = {
        /**
         * @member {String} className='Neo.remotes.Api'
         * @protected
         */
        className: 'Neo.remotes.Api',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @param {String} service
     * @param {String} method
     * @returns {function(*=, *=): Promise<any>}
     */
    generateRemote(service, method) {
        return (...args) => {
            return Neo.currentWorker.promiseMessage('data', {
                action: 'rpc',
                method,
                params: [...args],
                service
            })
        }
    }

    /**
     * Generates a proxy function for persistent WebSocket streams.
     * @param {String} service
     * @param {String} stream
     * @param {Object} [config]
     * @returns {Function}
     */
    generateRemoteStream(service, stream, config = {}) {
        let pipeline;

        if (config.parser || config.normalizer || config.pipeline) {
            let pipelineConfig = config.pipeline || {
                parser    : config.parser,
                normalizer: config.normalizer
            };

            pipelineConfig.workerExecution = 'app';
            import('../data/Pipeline.mjs').then(module => {
                pipeline = Neo.create(module.default, pipelineConfig);
            });
        }

        return (params, callback) => {
            let callbackId = Neo.core.IdGenerator.getId('rpc-stream-');

            if (typeof callback !== 'function') {
                throw new Error('rpc stream proxy requires a callback function as the second parameter');
            }

            Neo.worker.App.rpcStreamCallbacks[callbackId] = async (data) => {
                if (pipeline) {
                    if (pipeline.parser && pipeline.parser.read) {
                        data = await pipeline.parser.read(data);
                    }
                    if (pipeline.normalizer && pipeline.normalizer.normalize) {
                        data = await pipeline.normalizer.normalize(data);
                    }
                }
                callback(data);
            };

            Neo.currentWorker.sendMessage('data', {
                action: 'rpcStream',
                callbackId,
                method: stream,
                params: [params],
                service
            });

            return () => {
                delete Neo.worker.App.rpcStreamCallbacks[callbackId];
                Neo.currentWorker.sendMessage('data', {
                    action: 'rpcStreamUnsubscribe',
                    callbackId,
                    method: stream,
                    service
                })
            }
        }
    }

    /**
     * Awaits load() so the singleton only reaches `isReady` once the remotes-api JSON is fetched
     * and the service stubs are registered. Consumers (e.g. an api-backed Store racing the
     * registration on boot) can `await Neo.remotes.Api.ready()`.
     * @returns {Promise<void>}
     */
    async initAsync() {
        await super.initAsync();

        if (Neo.config.remotesApiUrl) {
            await this.load()
        }
    }

    /**
     * @returns {Promise<void>}
     */
    async load() {
        let {config}    = Neo,
            useMjsFiles = config.environment === 'development' || config.environment === 'dist/esm',
            path        = config.remotesApiUrl;

        // Relative paths need a special treatment
        if (!path.includes('http')) {
            path = config.appPath.split('/');
            path.pop();
            path = `${path.join('/')}/${config.remotesApiUrl}`;
            path = (useMjsFiles ? '../../' : './') + path
        }

        let response = await fetch(path),
            data     = await response.json();

        Neo.currentWorker.sendMessage('data', {action: 'registerApi', data});
        this.register(data)
    }

    /**
     * @param {Object} api
     */
    register(api) {
        let ns;

        Object.entries(api.services).forEach(([service, serviceValue]) => {
            ns = Neo.ns(`${api.namespace}.${service}`, true);

            Object.entries(serviceValue.methods || {}).forEach(([method, methodValue]) => {
                if (methodValue.parser || methodValue.normalizer || methodValue.pipeline) {
                    let pipelineConfig = methodValue.pipeline || {
                        parser    : methodValue.parser,
                        normalizer: methodValue.normalizer
                    };

                    pipelineConfig.workerExecution = 'data';

                    Promise.all([
                        import('../data/Pipeline.mjs'),
                        import('../data/connection/Rpc.mjs')
                    ]).then(([PipelineModule, RpcModule]) => {
                        pipelineConfig.connection = {
                            module: RpcModule.default,
                            api   : `${api.namespace}.${service}`
                        };

                        let pipeline = Neo.create(PipelineModule.default, pipelineConfig);

                        ns[method] = (...args) => {
                            return pipeline.execute(method, args[0]);
                        }
                    });
                } else {
                    ns[method] = this.generateRemote(service, method)
                }
            });

            Object.entries(serviceValue.streams || {}).forEach(([stream, streamValue]) => {
                ns[stream] = this.generateRemoteStream(service, stream, streamValue)
            })
        })
    }
}

export default Neo.setupClass(Api);
