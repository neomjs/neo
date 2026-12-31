import {setup} from '../../../setup.mjs';

setup({neoConfig: {useDomApiRenderer: false}, appConfig: {name: 'MainDragDropTerminalTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import '../../../../../src/vdom/util/StringFromVnode.mjs';
import VdomHelper from '../../../../../src/vdom/Helper.mjs';

const savedDocument  = globalThis.document, savedWindow = globalThis.window,
      savedDomAccess = Neo.main.DomAccess, savedDomEvents = Neo.main.DomEvents, savedDragDrop = Neo.main.addon.DragDrop,
      documentRef    = Object.assign(new EventTarget(), {
          body: {}, documentElement: {},
          getElementById() {return null},
          querySelector()  {return null}
      }), windowRef = new EventTarget();
globalThis.document = documentRef;
globalThis.window = windowRef;
Neo.worker.Manager.on ??= () => {};
Neo.main.render ??= {};
Neo.main.render.StringBasedRenderer ??= {};
delete Neo.main.DomAccess;
if (savedDomEvents?.className !== 'Neo.main.DomEvents') delete Neo.main.DomEvents;
delete Neo.main.addon.DragDrop;
const {default: DragDrop}     = await import('../../../../../src/main/addon/DragDrop.mjs'),
      {default: DeltaUpdates} = await import('../../../../../src/main/DeltaUpdates.mjs'),
      {default: DomAccess}    = await import('../../../../../src/main/DomAccess.mjs');
Neo.main.DomAccess = savedDomAccess;
Neo.main.DomEvents = savedDomEvents;
Neo.main.addon.DragDrop = savedDragDrop;

test.beforeEach(() => {
    globalThis.document = documentRef;
    globalThis.window = windowRef;
    Neo.main.DeltaUpdates = DeltaUpdates
});

test.afterAll(() => {
    if (savedDocument === undefined) delete globalThis.document; else globalThis.document = savedDocument;
    if (savedWindow === undefined) delete globalThis.window; else globalThis.window = savedWindow
});

/** @summary Run the real opaque producer and the real Main listener in delivery order. */
function compose(data) {
    const result = VdomHelper.updateBatch(data);
    DragDrop.prototype.onDeltaUpdate(result);
    return result
}

/** @summary Create the previous vnode through the real Helper. */
function update(id, before, after, meta) {
    const {vnode} = VdomHelper.create({vdom: {id, tag: 'div', text: before}});
    return {vdom: {id, tag: 'div', text: after}, vnode, ...(meta ? {meta} : {})}
}

function freeze(value) {
    if (value && typeof value === 'object') {
        Object.values(value).forEach(freeze);
        Object.freeze(value)
    }
    return value
}

test('emitted and absorbed owner preludes all precede every ordinary diff, including the trailing sentinel', () => {
    const absorbed = {scrollTop: 40, sortZoneTerminal: [{action: 'removeNode', id: 'absorbed-placeholder'}]},
          first    = {sortZoneTerminal: [{action: 'moveNode', id: 'original', index: 2, parentId: 'owner'}]},
          last     = {sortZoneTerminal: [{action: 'removeNode', id: 'proxy'}]},
          data     = {meta: {absorbed}, updates: {
              first: update('first-root', 'before first', 'after first', first),
              last : update('last-root', 'before last', 'after last', last)
          }},
          result = compose(data);

    expect(result.deltas).toEqual([
        ...absorbed.sortZoneTerminal, ...first.sortZoneTerminal, ...last.sortZoneTerminal,
        {id: 'first-root', textContent: 'after first'},
        {id: 'last-root', textContent: 'after last'}
    ]);
    expect(result.vnodes['last'].textContent).toBe('after last');
    expect(result.meta).toEqual({absorbed, first, last});
    expect(result.meta.absorbed).toBe(absorbed);
    expect(result.meta.first).toBe(first);
    expect(result.updateVdom).toBe(true)
});

test('an unchanged ordinary tree still returns the leading work without a dummy DOM mutation', () => {
    const meta = {scrollEpoch: 4, sortZoneTerminal: [
              {action: 'moveNode', id: 'live', parentId: 'owner', index: 2},
              {action: 'removeNode', id: 'placeholder'},
              {action: 'removeNode', id: 'proxy'}
          ]},
          opts = update('unchanged-root', 'unchanged', 'unchanged', meta);
    expect(VdomHelper.update(structuredClone(opts)).deltas).toEqual([]);

    const result = compose({updates: {owner: opts}});
    expect(result.deltas).toEqual(meta.sortZoneTerminal);
    expect(result.deltas).not.toBe(meta.sortZoneTerminal);
    expect(result.vnodes.owner.textContent).toBe('unchanged');
    expect(result.meta.owner).toBe(meta)
});

test('result mutation cannot alter frozen owner metadata or its nested prelude descriptors', () => {
    const metadata = freeze({scrollEpoch: 7, sortZoneTerminal: [{
              action: 'updateNode', id: 'live', style: {left: '12px'}, attributes: {'data-owner': 'owner'}
          }]}),
          data = {meta: {absorbed: metadata}, updates: {
              owner: update('immutable-root', 'old', 'new', {otherConsumer: {token: 'retained'}})
          }},
          before = structuredClone(data),
          result = compose(data);

    expect(data).toEqual(before);
    expect(result.deltas[0]).toEqual(metadata.sortZoneTerminal[0]);
    expect(result.deltas[0]).not.toBe(metadata.sortZoneTerminal[0]);
    expect(result.deltas[0].style).not.toBe(metadata.sortZoneTerminal[0].style);
    expect(result.deltas[0].attributes).not.toBe(metadata.sortZoneTerminal[0].attributes);
    result.deltas[0].style.left = '999px';
    result.deltas[0].attributes['data-owner'] = 'different';
    result.deltas.push({action: 'removeNode', id: 'caller-only'});
    expect(data).toEqual(before);
    expect(result.meta.absorbed).toBe(metadata);
    expect(result.meta.owner).toBe(data.updates.owner.meta)
});

test('ordinary batching and metadata without the reserved key keep the existing Helper result', () => {
    const data = {meta: {absorbed: {scrollTop: 12}}, updates: {
              owner: update('ordinary-root', 'old', 'ordinary sentinel', {otherConsumer: {enabled: true}})
          }},
          actual = compose(data);

    expect(actual.deltas).toEqual([{id: 'ordinary-root', textContent: 'ordinary sentinel'}]);
    expect(actual.vnodes.owner).toMatchObject({id: 'ordinary-root', textContent: 'ordinary sentinel'});
    expect(actual.meta).toEqual({absorbed: {scrollTop: 12}, owner: {otherConsumer: {enabled: true}}});
    expect(actual.updateVdom).toBe(true);
    const empty = compose({updates: {owner: update('empty-root', 'same', 'same')}});
    expect(empty.deltas).toEqual([]);
    expect(Object.hasOwn(empty, 'meta')).toBe(false)
});

test('non-array metadata does not interrupt an ordinary batch', () => {
    for (const invalid of [null, {}, 'not-an-array', false]) {
        const metadata = {sortZoneTerminal: invalid}, data = {updates: {
            owner: update('invalid-prelude-root', 'before', 'after', metadata)
        }};
        expect(compose(data).deltas).toEqual([{id: 'invalid-prelude-root', textContent: 'after'}]);
        expect(metadata.sortZoneTerminal).toBe(invalid)
    }
});

test('an empty prelude array preserves ordinary behavior and its metadata', () => {
    const metadata = freeze({sortZoneTerminal: [], otherConsumer: 3}),
          data     = {updates: {owner: update('empty-prelude-root', 'before', 'after', metadata)}},
          actual   = compose(data);
    expect(actual.deltas).toEqual([{id: 'empty-prelude-root', textContent: 'after'}]);
    expect(actual.vnodes.owner).toMatchObject({id: 'empty-prelude-root', textContent: 'after'});
    expect(actual.updateVdom).toBe(true);
    expect(actual.meta.owner).toBe(metadata);
    expect(metadata.sortZoneTerminal).toEqual([])
});

test('the update event dispatches every composed descriptor and the ordinary tail, then unbinds on destruction', () => {
    const addon = Neo.create(DragDrop, {addGlobalEventListeners() {}}),
          calls = [], tail = {id: 'tail', textContent: 'ordinary'},
          meta  = {owner: {sortZoneTerminal: [
              {action: 'moveNode', id: 'original', parentId: 'owner', index: 1},
              {action: 'removeNode', id: 'proxy'}
          ]}},
          target = {
              checkRendererAvailability() {}, flushLayoutHeals() {},
              fire      : (...args) => DeltaUpdates.fire(...args),
              moveNode  : delta => calls.push(delta), removeNode: delta => calls.push(delta),
              updateNode: delta => calls.push(delta)
          };
    try {
        DeltaUpdates.update.call(target, {deltas: [tail], meta});
        expect(calls).toEqual([...meta.owner.sortZoneTerminal, tail]);
        calls.length = 0;
        DeltaUpdates.update.call(target, {deltas: [], meta});
        expect(calls).toEqual(meta.owner.sortZoneTerminal);
        addon.destroy();
        calls.length = 0;
        DeltaUpdates.update.call(target, {deltas: [tail], meta});
        expect(calls).toEqual([tail])
    } finally {
        if (!addon.isDestroyed) addon.destroy()
    }
});

test('preserves the original subtree offsets only after its own successful batch', () => {
    const addon   = Neo.create(DragDrop, {addGlobalEventListeners() {}}),
          child   = {isConnected: true, scrollTop: 1200, scrollLeft: -20},
          removed = {isConnected: true, scrollTop: 40, scrollLeft: 0},
          node    = {isConnected: true, scrollTop: 50, scrollLeft: 5, querySelectorAll: () => [child, removed]},
          data    = {deltas: [], meta: {owner: {sortZoneTerminal: [
              {action: 'moveNode', id: 'original', parentId: 'owner', index: 1}
          ]}}},
          originalGet = DomAccess.getElement;
    DomAccess.getElement = id => id === 'original' ? node : null;
    try {
        addon.onDeltaUpdate(data);
        node.scrollTop = node.scrollLeft = child.scrollTop = child.scrollLeft = removed.scrollTop = 0;
        removed.isConnected = false;

        addon.onDeltaUpdated({deltas: []});
        expect([node.scrollTop, child.scrollTop]).toEqual([0, 0]);

        addon.onDeltaUpdated(data);
        expect([node.scrollLeft, node.scrollTop, child.scrollLeft, child.scrollTop, removed.scrollTop])
            .toEqual([5, 50, -20, 1200, 0]);

        child.scrollTop = 9;
        addon.onDeltaUpdated(data);
        expect(child.scrollTop).toBe(9)
    } finally {
        DomAccess.getElement = originalGet;
        addon.destroy()
    }
});
