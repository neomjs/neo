# The Remotes API

Neo.mjs keeps all data traffic inside its Workers, and WebSocket backends are no exception. The
`Neo.remotes.Api` singleton turns a declarative `remotes-api.json` file into callable stubs on your
application's namespace, so your components never touch a WebSocket or an RPC envelope directly.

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
-   **`methods`**: One-shot request/response calls.
-   **`streams`**: Persistent server-initiated pushes.
-   **`params`**: Optional parameter typing for a method, as shown for `read`.

Each entry under `methods` and `streams` may also declare `parser`, `normalizer` or a full
`pipeline` — see [Data Pipelines](DataPipelines.md) for the stage contracts.

## Boot & Readiness

`Neo.remotes.Api` is a singleton that loads during app boot, before your components render. If a
piece of code races the registration on boot (e.g. an api-backed Store created immediately), await
the readiness promise:

```javascript readonly
await Neo.remotes.Api.ready();
```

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

[Data Pipelines](DataPipelines.md) shows the payoff: a Store whose
`api` config names a service stream builds its own WebSocket pipeline, so live data flows into a
Table or Grid without a hand-written connection. The Store records keep updating as the backend
pushes.

## Related Topics

-   [Data Pipelines](DataPipelines.md): the parser / normalizer / pipeline stage contracts shared
    by local and remote data.
-   [Using Stores](UsingStores.md): how Stores consume api-backed data.
-   [Streaming Data & Progressive Rendering](Streaming.md): chunked local data, the sibling of
    remote streams.
