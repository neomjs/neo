# Direct HTTP Requests: Neo.Fetch & Neo.Xhr

[Stores](#/learn/guides/datahandling/UsingStores) and [Data Pipelines](#/learn/guides/datahandling/DataPipelines) cover the data components, and the [Remotes API](#/learn/guides/datahandling/RemotesApi) covers typed backend RPC services. But app code often needs one plain HTTP call with nothing attached: a REST endpoint, a webhook, a JSON file. For those, Neo.mjs ships two ready-made singletons:

- **`Neo.Fetch`** — promise-first requests built on the browser `fetch` API ([`src/Fetch.mjs`](../../../src/Fetch.mjs), extending [`src/data/connection/Fetch.mjs`](../../../src/data/connection/Fetch.mjs)).
- **`Neo.Xhr`** — requests built on `XMLHttpRequest`, with a request timeout and promise helpers ([`src/Xhr.mjs`](../../../src/Xhr.mjs), extending [`src/data/connection/Xhr.mjs`](../../../src/data/connection/Xhr.mjs)).

Both singletons live in the **Data Worker**, where all backend traffic runs — not in the app worker next to your components. App code reaches them through remote method proxies that get registered into the app worker, and that registered surface is deliberately small ([`src/worker/mixin/RemoteMethodAccess.mjs`](../../../src/worker/mixin/RemoteMethodAccess.mjs)): the seven HTTP-verb methods of `Neo.Fetch` ([`src/Fetch.mjs`](../../../src/Fetch.mjs)) and `Neo.Xhr`'s two promise helpers plus `setDefaultHeaders()` ([`src/Xhr.mjs`](../../../src/Xhr.mjs)). The connection-level methods described further down — `read()`, the callback-based `request()`, `sendForm()` — exist on the connection classes inside the Data Worker for the data layer itself (a `Store` read, a pipeline connection, an RPC transport); they are not part of the app-facing surface.

Both are what the framework itself uses for direct calls — the [RealWorld](https://github.com/neomjs/neo/tree/dev/apps/realworld) demo apps route every REST call through `Neo.Xhr.promiseJson()` ([`apps/realworld/api/Base.mjs`](../../../apps/realworld/api/Base.mjs)), and `src/manager/rpc/Message.mjs` dispatches its transport with `Neo.Fetch.request()`.

## Quick start

```javascript readonly
// GET — resolves with the parsed body as `data`
const user = await Neo.Fetch.get('https://api.example.com/users/1');

// POST — a call from the app worker carries one argument, so url, config and body go in one array.
// The body is passed through as-is, so stringify JSON yourself
await Neo.Fetch.post(['https://api.example.com/users', {
    headers: {'Content-Type': 'application/json'}
}, JSON.stringify({name: 'Neo'})]);

// The Xhr singleton's promise helper resolves with the parsed body as `json`
const users = await Neo.Xhr.promiseJson({
    url   : 'https://api.example.com/users',
    method: 'GET',
    params: {page: 2} // composed into the query string
});
```

## Neo.Fetch: promise-based requests

`Neo.Fetch` is a singleton exposing one method per HTTP verb ([`src/data/connection/Fetch.mjs`](../../../src/data/connection/Fetch.mjs)) — these seven are exactly what app code gets:

| Method | Signature | From the app worker |
|--------|-----------|---------------------|
| `get`, `head`, `options`, `delete` | `(url, config)` | `(url)`, `({url, ...config})` or `([url, config])` |
| `post`, `put`, `patch` | `(url, config, data)` | `([url, config, data])` |

A call from the app worker carries one argument, and anything passed after it is ignored. To send a body, pass all the arguments of the signature as one array.

The connection class behind the singleton also has `read({headers, url, ...query})` — the read-param form the data layer uses, where every param except `headers` and `url` is appended to the URL's query string. It is a connection-side detail: a `Store` read or pipeline connection calls it inside the Data Worker, and it is not registered into the app worker.

A pipeline's `create()`, `update()` and `delete()` take the same params plus `data` (or `body`), and send a `POST`, a `PATCH` and a `DELETE`. A plain object or an array is sent as JSON. Set the connection's `updateMethod` to `'PUT'` for a server that replaces whole records.

`url` can be a string or omitted from the first argument, in which case a `url` property on the config object is used. Per-request `config.headers` merge over the connection's `defaultHeaders` config, overriding matching names (HTTP header names are case-insensitive, so `content-type` overrides `Content-Type`).

Every request resolves with a response record:

```javascript readonly
let response = await Neo.Fetch.get(url);
// {
//     ok        : true,
//     redirected: false,
//     request   : config, // the request config you passed in
//     status    : 200,
//     statusText: 'OK',
//     type      : 'cors',
//     url       : 'https://api.example.com/users/1',
//     data      : {id: 1, name: 'Neo'} // the parsed body
// }
```

- `data` is parsed with the native response's `responseType` reader, defaulting to `json` — pass `responseType: 'text'` (or `blob`, `formData`) in the config to read the body differently. An empty JSON body — a successful `HEAD`, a `204` — is `null`.
- A status outside 200–299 rejects with the same record. Its `data` is the parsed error body, or the text when that body is no JSON, such as a proxy's HTML page. In one `catch`, a network failure surfaces as the browser's `TypeError`, an accepted body that is no JSON as a `SyntaxError`, and an HTTP-level failure as the response record.
- `data` is handed to `fetch()` as the body untouched. Objects must be serialized by the caller — exactly what [`src/manager/rpc/Message.mjs`](../../../src/manager/rpc/Message.mjs) does with `JSON.stringify({tid, requests})`.

## Neo.Xhr: timeout and JSON helpers

`Neo.Xhr` is the `XMLHttpRequest` counterpart ([`src/data/connection/Xhr.mjs`](../../../src/data/connection/Xhr.mjs)). Its core `request(opts, callback)` is callback-based and lives on the connection inside the Data Worker; the two promise helpers wrap it and are the app-facing surface:

- **`Neo.Xhr.promiseJson(opts)`** — resolves with the response record plus the parsed body as `json` (`null` for an empty body); rejects when the request fails (HTTP status outside 200–299) or an accepted body does not parse.
- **`Neo.Xhr.promiseRequest(opts)`** — same, without the JSON parsing: the response **record** comes back for you to interpret, its `response` field carrying the body (text by default, following the requested `responseType`).

The response record carries `readyState`, `response`, `status`, `statusText`, `type`, and `headers`, plus `json` from `promiseJson()`. `type` is the native event which ended the request: `load`, `error`, `timeout`, or `abort`. A status outside 200–299 is a failure, like the Fetch connection; a `file://` read reports status `0` on its `load` event, so a status-`0` load with a body counts as a success, while a failed network request fires `error` instead:

```javascript readonly
try {
    let response = await Neo.Xhr.promiseJson({
        url        : 'https://api.example.com/articles',
        method     : 'POST',
        params     : {include: 'author'},      // appended to the query string
        data       : JSON.stringify(payload),  // the XHR body, passed through as-is
        headers    : {'Content-Type': 'application/json'},
        responseType: 'text'                  // default; the helper parses JSON from it
    });

    render(response.json);
} catch (error) {
    // A refused request rejects with the response record; when the error body
    // parses, its JSON is on `error.json` (e.g. error.json.errors for a 422).
    if (error?.json?.errors) {
        showValidation(error.json.errors);
    }
}
```

This rejection shape is how the RealWorld apps read server-side validation errors: [`apps/realworld/api/Base.mjs`](../../../apps/realworld/api/Base.mjs) catches the rejection of `Neo.Xhr.promiseJson()` and hands `error.json.errors` to its views.

The options object accepts:

| Option | Meaning |
|--------|---------|
| `url` | The request URL (required; a missing one logs an error and aborts) |
| `method` | `GET` (default), `POST`, `PUT`, `DELETE` |
| `params` | Query params, composed by `appendParams()` (see below) |
| `data` | The XHR body — a string, `FormData`, etc., passed to `send()` untouched |
| `headers` | Request headers, merged over `defaultHeaders`, replacing matching names |
| `responseType` | The XHR `responseType`, default `'text'` |
| `scope` | Scope for a callback-based `request()` (connection-side) |

The connection also has a `timeout` config (default `5000` ms; a request without its full answer by then rejects with the `type` `timeout`) and a `sendForm(form, opts)` helper that posts an HTML form's fields as `FormData` — both connection-side details inside the Data Worker, not per-request options and not registered into the app worker. `Neo.Xhr.setDefaultHeaders(headers)` *is* registered, so remote (RPC) callers can change the defaults.

## Query params: appendParams()

Both connections share `appendParams()` on [`src/data/connection/Base.mjs`](../../../src/data/connection/Base.mjs), which composes params into a URL that may already carry a query or a `#fragment` (params go before the fragment):

- A plain object is a record: `null` and `undefined` values are dropped, other values are sent as strings, and **arrays and plain objects are JSON-encoded** — `read({sorters: [{property: 'score', direction: 'DESC'}]})` produces `sorters=%5B%7B%22property%22%3A%22score%22%2C%22direction%22%3A%22DESC%22%7D%5D`, which a server can parse back. This is the same encoding a `Store` read sends.
- Any other input (a query string, `URLSearchParams`, an iterable of `[key, value]` pairs) is composed as `new URLSearchParams()` reads it, keeping repeated keys in order.
- An existing query is joined with `&` without doubling the separator, and empty params leave the URL untouched.

## Relative URLs and insideNeo

Relative URLs (`./`, `../`) usually resolve like any browser request. One layout is special: when the Neo.mjs package is consumed from `node_modules` and the workers are package-hosted, `resolveUrl()` resolves workspace-relative data URLs against the registered document base (`Neo.config.url.base`), because package-hosted workers sit at a different depth than the page ([`src/data/connection/Base.mjs`](../../../src/data/connection/Base.mjs)). Absolute `http(s)` URLs are never touched.

Pass `insideNeo: true` in `Neo.Xhr` request options to keep a relative URL *inside the framework scope* — resolved worker-relative instead of against the document base. This is an Xhr option only: `Neo.Fetch` has no such flag, so `Neo.Fetch.read()` would compose an `insideNeo` property into the query string and the verb methods would resolve the URL against the document base. The bundled `Circle` and `Helix` components load their demo data files this way ([`src/component/Circle.mjs`](../../../src/component/Circle.mjs)):

```javascript readonly
let data = await Neo.Xhr.promiseJson({
    insideNeo: true,
    url      : this.url // e.g. '../../resources/examples/data/circles/group1.json' within the neo package
});
```

## Which one should I use?

- **`Neo.Fetch`** when you want a thin promise wrapper around `fetch`: per-verb methods, JSON parsing by default, and rejection on non-2xx statuses.
- **`Neo.Xhr`** when you want the promise helpers with the RealWorld-style `promiseJson()` error contract — the XHR extras like `sendForm()` and the callback-based `request()` stay connection-side, inside the Data Worker.
- Use a **Store + Pipeline** when the result feeds data components, and the **Remotes API** when a backend defines a service you call repeatedly — the singletons are for the calls that fit neither.

Both are plain connection classes under the hood, so anything documented in the [Data Pipelines guide](#/learn/guides/datahandling/DataPipelines) about connections, parsers, and normalizers applies when you outgrow direct calls.
