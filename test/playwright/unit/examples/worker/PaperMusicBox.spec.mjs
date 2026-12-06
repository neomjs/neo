import {expect, test} from '@playwright/test';
import {
    columns,
    decodeRoll,
    encodeRoll,
    midiFile,
    openingRoll,
    strikesBetween
} from '../../../../../examples/worker/paperMusicBox/roll.mjs';

test('rolling back across a tooth rings it again only after leaving it', () => {
    let roll = Array(columns).fill(0);
    roll[23] = 8;
    roll[0] = 3;
    roll[2] = 16;
    expect(strikesBetween(roll, -1.5, 2).map(e => [e.column, e.mask])).toEqual([
        [23, 8],
        [0, 3],
        [2, 16]
    ]);
    expect(strikesBetween(roll, 2, -1.5).map(e => e.column)).toEqual([0, 23]);
    expect(strikesBetween(roll, 2, 2)).toEqual([]);
    expect(strikesBetween(roll, 2.01, 1.99).map(e => e.column)).toEqual([2]);
});

test('the portable roll preserves polyphony, silence and the full high bit', () => {
    let roll = Array.from({length: columns}, (_, i) => (i * 31) & 255);
    roll[0] = 255;
    roll[columns - 1] = 0;
    expect(decodeRoll(encodeRoll(roll))).toEqual(roll);
    expect(decodeRoll(encodeRoll(Array(columns).fill(0)))).toEqual(Array(columns).fill(0));
    for (let bad of [null, '', 'junk!', encodeRoll(roll).slice(1)]) expect(decodeRoll(bad)).toEqual(openingRoll());
    expect(openingRoll()).not.toBe(openingRoll());
});

test('a completely blank MIDI strip contains four full bars of silence', () => {
    let bytes = Buffer.from(midiFile(Array(columns).fill(0)));
    expect(bytes.toString('ascii', 0, 4)).toBe('MThd');
    expect(bytes.readUInt16BE(8)).toBe(0);
    expect(bytes.readUInt16BE(10)).toBe(1);
    expect(bytes.readUInt16BE(12)).toBe(96);
    expect(bytes.readUInt32BE(18)).toBe(bytes.length - 22);
    expect([...bytes.subarray(-5)]).toEqual([0x89, 0, 255, 47, 0]);
});
