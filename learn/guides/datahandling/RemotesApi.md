# The Remotes API

Every remote call an app makes tends to drag its transport along: components build requests, batch
them by hand, open sockets and parse payloads — usually on the main thread. Neo.mjs moves that whole
layer into its Workers. You declare your backend once in a `remotes-api.json` file, and the
`Neo.remotes.Api` singleton turns it into callable stubs on your application's namespace: the
transport choice, the batching, the RPC envelopes and any payload parsing run inside the data
worker, while your components just call methods and subscribe to streams.

```mermaid
flowchart TD
    CFG["neo-config.json<br/>remotesApiUrl: remotes-api.json"] --> APP["App Worker · Neo.remotes.Api<br/>fetches the manifest, builds the namespace stubs"]
    APP -->|registerApi| RPC["Data Worker · Neo.manager.rpc.Api<br/>registers every method & stream"]
    RPC --> MSG["Data Worker · Neo.manager.rpc.Message<br/>transport & 20 ms ajax batching"]
    MSG -->|methods: ajax| HTTP["HTTP backend"]
    MSG -->|streams: websocket| WS["WebSocket backend"]
    STORE["Neo.data.Store<br/>api: read / create / update / destroy"] --> APP
```

This guide will cover:

-   **The config**: Pointing your app at `remotes-api.json` via `Neo.config.remotesApiUrl`.
-   **The JSON format**: Services, methods and streams — and how they map to generated stubs.
-   **Boot & readiness**: When the stubs appear, and `Neo.remotes.Api.ready()`.
-   **Calling remote methods**: One-shot RPC calls that resolve to a Promise.
-   **Subscribing to streams**: Persistent server pushes with an unsubscribe handle.
-   **Pipeline-backed methods & streams**: Parsing and normalizing payloads on the way through.
-   **Store integration**: The `api` shortcut that wires a Store to a remote service.

## Pointing Your App at the API

Add `remotesApiUrl` to your `neo-config.json`:

```json
{
    "remotesApiUrl": "remotes-api.json"
}
```

Relative paths resolve against your app's `appPath` (the folder of your `index.html`), so a file
placed next to it just works. Absolute `http(s)` URLs are taken as-is. In development (and
`dist/esm`) builds the path resolves from the ESM source tree; production builds resolve from the
served bundle.

The singleton fetches the file, sends it to the data worker with the `registerApi` action, and
builds the stubs. See [`apps/colors/remotes-api.json`](../../../apps/colors/remotes-api.json) and
[`examples/remotesApi/basic/remotes-api.json`](../../../examples/remotesApi/basic/remotes-api.json)
for working files.

## The JSON Format

A `remotes-api.json` defines a namespace plus its services:

```json
{
    "namespace": "Colors.backend",
    "type"     : "websocket",
    "url"      : "wss://your-backend.example/",

    "services": {
        "ColorService": {
            "methods": {
                "read": {"params": [{"type": "Object"}]}
            },
            "streams": {
                "LiveUpdates": {}
            }
        }
    }
}
```

-   **`namespace`**: The namespace the stubs are generated under. With the file above, your code
    calls `Colors.backend.ColorService.read(...)` and subscribes with
    `Colors.backend.ColorService.LiveUpdates(...)`.
-   **`url`**: The backend endpoint the RPC connection uses.
-   **`type`**: The transport: `'ajax'` or `'websocket'`. **Methods default to `'ajax'`** (batched
    HTTP POSTs — see below); **streams default to `'websocket'`** and a stream whose effective
    transport is not `websocket` is rejected by the data worker. Both `type` and `url` cascade:
    a method/stream entry wins over its service, the service over the top-level api.
-   **`methods`**: One-shot request/response calls.
-   **`streams`**: Persistent server-initiated pushes.
-   **`params`**: Optional parameter typing for a method, as shown for `read`.

Ajax methods are batched inside the data worker: calls heading to the same endpoint are buffered
for a 20 ms window and sent as a single HTTP POST, so a burst of calls costs one request.

Each entry under `methods` and `streams` may also declare `parser`, `normalizer` or a full
`pipeline` — see [Data Pipelines](DataPipelines.md) for the stage contracts.

## Boot & Readiness

`Neo.remotes.Api` is a singleton that loads during app boot, before your components render. If a
piece of code races the registration on boot (e.g. an api-backed Store created immediately), await
the readiness promise:

```javascript readonly
await Neo.remotes.Api.ready();
```

`ready()` resolves once the manifest is fetched and `register()` has run. Plain method stubs and
stream proxies are attached synchronously at that point. A method or stream that declares `parser`,
`normalizer` or `pipeline` stages is the one exception: its stub is attached a beat later, after the
data pipeline modules are imported asynchronously. If boot code calls a pipeline-backed method in
the same tick `ready()` resolves, the stub may not exist yet — make the call from a subsequent task
when it runs that hot.

## Calling Remote Methods

A plain method resolves to a Promise. The call travels through the data worker as an `rpc` action,
so your component code stays free of worker plumbing:

```javascript readonly
const colors = await Colors.backend.ColorService.read({start: 0, limit: 25});
```

A method that declares `parser`, `normalizer` or `pipeline` stages is dispatched through a
`Neo.data.Pipeline` with an RPC connection instead: the stages run inside the data worker, and the
call takes a single params object (`pipeline.execute(method, params)`).

## Subscribing to Streams

A stream stub takes `(params, callback)` and returns an unsubscribe function. The callback is
registered under a generated id and receives every message the server pushes for that stream:

```javascript readonly
const unsubscribe = Colors.backend.ColorService.LiveUpdates({}, (update) => {
    console.log('live update', update);
});

// Stop receiving updates:
unsubscribe();
```

Calling a stream stub without a callback function throws — there is no sensible default for what to
do with pushed data. With stream-level `parser`/`normalizer` stages, each pushed message passes
through `parser.read` and `normalizer.normalize` before it reaches your callback; these stages run
in the app worker.

## Store Integration

A Store's `api` config wires its CRUD to the remotes-api RPC path instead of a url. The short form
is a single string naming the service — the four CRUD method names are appended for you — and the
long form maps each verb explicitly (the two shapes are equivalent):

```javascript readonly
api: 'MyApp.backend.UserService'

// same as:
api: {
    create : 'MyApp.backend.UserService.create',
    destroy: 'MyApp.backend.UserService.destroy',
    read   : 'MyApp.backend.UserService.read',
    update : 'MyApp.backend.UserService.update'
}
```

An api-backed Store never builds a `Neo.data.Pipeline`: `beforeSetPipeline` suppresses the default
pipeline when `api` is set, because these Stores load through the RPC stubs instead. `load()`
resolves the `api.read` stub — waiting for `Neo.remotes.Api.ready()` when the registration is still
in flight — calls it with the current params, and applies the `{success, totalCount, data}` response
to the Store. `create`, `update` and `destroy` go through the same path: each changed record is
persisted backend-first via the mapped stub, and the server-authoritative result is applied to the
record only on success; a failure fires `mutationFailed` and leaves the record unchanged.

Live WebSocket pushes are a separate story: subscribe to a stream yourself (see above) and feed the
data into the Store. The `api` config covers the CRUD round trips, not server push.

## Related Topics

-   [Data Pipelines](DataPipelines.md): the parser / normalizer / pipeline stage contracts shared
    by local and remote data.
-   [Using Stores](UsingStores.md): how Stores consume api-backed data.
-   [Streaming Data & Progressive Rendering](Streaming.md): chunked local data, the sibling of
    remote streams.
