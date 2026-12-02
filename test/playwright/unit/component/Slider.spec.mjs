import {setup} from '../../setup.mjs';

const appName = 'SliderUnitTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import {Slider}       from '../../../../src/component/_export.mjs';

function createSlider(config={}) {
    return Neo.create(Slider, {
        appName,
        ...config
    })
}

test.describe('Neo.component.Slider unit contract (#23121)', () => {
    test('normalizes scalar values, floating-point steps, non-finite inputs, and degenerate bounds', async () => {
        const slider = createSlider({
            minValue: -2,
            maxValue: 2,
            step    : 0.1,
            value   : 0.30000000000000004
        });

        expect(slider.value).toBe(0.3);
        expect(slider.isRange()).toBe(false);

        slider.value = 5;
        expect(slider.value).toBe(2);

        slider.value = -99;
        expect(slider.value).toBe(-2);

        slider.value = Number.NaN;
        expect(slider.value).toBe(-2);

        // Floating-point step arithmetic stays drift-free
        slider.value = 0.1;
        slider.onKeyDown({key: 'ArrowRight', path: [{id: slider.getThumbId(0)}]});
        slider.onKeyDown({key: 'ArrowRight', path: [{id: slider.getThumbId(0)}]});
        expect(slider.value).toBe(0.3);

        // Scientific-notation step precision
        slider.set({minValue: 0, maxValue: 0.01, step: 1e-4, value: 0.0003});
        expect(slider.value).toBe(0.0003);

        // Degenerate range (maxValue <= minValue) yields 0% without NaN/Infinity
        slider.set({minValue: 50, maxValue: 50, value: 50});
        expect(slider.getPercentForValue(50)).toBe(0);
        expect(slider.value).toBe(50);

        slider.destroy()
    });

    test('enforces dual-thumb range normalization, minDistance, allowCross, ARIA bounds, and array immutability', () => {
        const input  = [80, 20],
              slider = createSlider({
                  ariaLabel  : ['Min price', 'Max price'],
                  maxValue   : 100,
                  minDistance: 15,
                  minValue   : 0,
                  step       : 5,
                  value      : input
              });

        expect(slider.isRange()).toBe(true);
        expect(slider.value).toEqual([20, 80]);

        // Mutating caller input array must not alias internal value
        input[0] = 999;
        expect(slider.value).toEqual([20, 80]);

        const thumbs = slider.vdom.cn[0].cn[1].cn;

        expect(thumbs).toHaveLength(2);
        expect(thumbs[0]['aria-label']).toBe('Min price');
        expect(thumbs[0]['aria-valuemin']).toBe('0');
        expect(thumbs[0]['aria-valuemax']).toBe('65');
        expect(thumbs[0]['aria-valuenow']).toBe('20');
        expect(thumbs[1]['aria-label']).toBe('Max price');
        expect(thumbs[1]['aria-valuemin']).toBe('35');
        expect(thumbs[1]['aria-valuemax']).toBe('100');
        expect(thumbs[1]['aria-valuenow']).toBe('80');

        // Attempting to move thumb 0 within minDistance clamps to 65
        slider.updateThumbValue(0, 75, true);
        expect(slider.value).toEqual([65, 80]);

        // Enabling allowCross frees both thumbs and updates ARIA bounds to full range
        slider.allowCross = true;
        slider.updateThumbValue(0, 95, true);
        expect(slider.value).toEqual([95, 80]);

        const crossedThumbs = slider.vdom.cn[0].cn[1].cn;

        expect(crossedThumbs[0]['aria-valuemax']).toBe('100');
        expect(crossedThumbs[1]['aria-valuemin']).toBe('0');
        expect(slider.vdom.cn[0].cn[0].cn[0].style).toEqual({inlineSize: '15%', insetInlineStart: '80%'});

        // Tie-break when both thumbs overlap picks upper thumb upward and lower thumb downward
        expect(slider.resolveNearestThumbIndex(55, [50, 50])).toBe(1);
        expect(slider.resolveNearestThumbIndex(45, [50, 50])).toBe(0);

        slider.destroy()
    });

    test('measures track DOMRect at most once per drag gesture across 25 pan:move frames', async () => {
        const slider = createSlider({
            maxValue: 100,
            minValue: 0,
            snapMode: 'continuous',
            step    : 1,
            value   : 0
        });

        let rectCalls = 0,
            events    = [];

        slider.getDomRect = async () => {
            rectCalls++;
            return [
                {bottom: 52, height: 32, left: 100, right: 300, top: 20, width: 200},
                {bottom: 38, height: 4,  left: 100, right: 300, top: 34, width: 200}
            ]
        };
        slider.focus = () => {};

        slider.on('dragStart', e => events.push({type: 'dragStart', raw: e.rawValue}));
        slider.on('drag',      e => events.push({type: 'drag',      raw: e.rawValue, val: e.value}));
        slider.on('dragEnd',   e => events.push({type: 'dragEnd',   val: e.value}));

        // mousedown delivers viewport coordinates; Gesture pan:* delivers owner-local coordinates
        await slider.onMouseDown({button: 0, clientX: 100, clientY: 36, path: [{id: slider.getThumbId(0)}]});

        slider.onPanStart({deltaX: 8, deltaY: 0, x: 8, y: 16});

        for (let i = 1; i <= 25; i++) {
            slider.onPanMove({x: i * 4, y: 16})
        }

        slider.onPanEnd({x: 100, y: 16});

        expect(rectCalls).toBe(1);
        expect(slider.value).toBe(50);
        expect(events[0].type).toBe('dragStart');
        expect(events.at(-1)).toEqual({type: 'dragEnd', val: 50});

        slider.destroy()
    });

    test('snapMode release tracks live drag visuals and ARIA preview without committing change until release, and cancel restores', async () => {
        const slider = createSlider({
            maxValue          : 100,
            minValue          : 0,
            snapMode          : 'release',
            step              : 25,
            value             : 0,
            valueTextFormatter: ({value}) => `${value}%`
        });

        let changes = [],
            drags   = [];

        slider.getDomRect = async () => ({bottom: 40, height: 4, left: 0, right: 200, top: 36, width: 200});
        slider.focus      = () => {};
        slider.on('change', e => changes.push(e.value));
        slider.on('drag',   e => drags.push({raw: e.rawValue, val: e.value}));

        // Drag to 37% (between 25 and 50): model stays 0, both ARIA value attrs announce live 37%
        await slider.onMouseDown({button: 0, clientX: 0, clientY: 38, path: [{id: slider.getThumbId(0)}]});

        slider.onPanStart({deltaX: 20, deltaY: 0, x: 74, y: 38});
        expect(slider.value).toBe(0);
        expect(changes).toEqual([]);
        expect(slider.vdom.cn[0].cn[1].cn[0].style.insetInlineStart).toBe('37%');
        expect(slider.vdom.cn[0].cn[1].cn[0]['aria-valuenow']).toBe('37');
        expect(slider.vdom.cn[0].cn[1].cn[0]['aria-valuetext']).toBe('37%');
        expect(drags.at(-1)).toEqual({raw: 37, val: 0});

        // Release at 37% -> snaps to 25, emits change once, and aligns both ARIA value attrs to 25
        slider.onPanEnd({x: 74, y: 38});
        expect(slider.value).toBe(25);
        expect(changes).toEqual([25]);
        expect(slider.vdom.cn[0].cn[1].cn[0].style.insetInlineStart).toBe('25%');
        expect(slider.vdom.cn[0].cn[1].cn[0]['aria-valuenow']).toBe('25');
        expect(slider.vdom.cn[0].cn[1].cn[0]['aria-valuetext']).toBe('25%');

        // Drag to 80% then cancel -> restores 25 without emitting change
        await slider.onPanStart({deltaX: 10, deltaY: 0, x: 160, y: 38});
        expect(slider.vdom.cn[0].cn[1].cn[0].style.insetInlineStart).toBe('80%');
        expect(slider.vdom.cn[0].cn[1].cn[0]['aria-valuenow']).toBe('80');
        expect(slider.vdom.cn[0].cn[1].cn[0]['aria-valuetext']).toBe('80%');

        slider.onPanCancel({});
        expect(slider.value).toBe(25);
        expect(changes).toEqual([25]);
        expect(slider.vdom.cn[0].cn[1].cn[0].style.insetInlineStart).toBe('25%');
        expect(slider.vdom.cn[0].cn[1].cn[0]['aria-valuenow']).toBe('25');
        expect(slider.vdom.cn[0].cn[1].cn[0]['aria-valuetext']).toBe('25%');

        slider.destroy()
    });

    test('validates enums, marks, keyboard RTL/PageUp/Home/End, readOnly, disabled, and valueTextFormatter', () => {
        const slider = createSlider({
            ariaLabelledBy    : 'ext-label',
            largeStep         : 20,
            marks             : [0, {label: 'Half', value: 50}, 100, 999],
            maxValue          : 100,
            minValue          : 0,
            step              : 5,
            value             : 50,
            valueTextFormatter: ({value}) => `${value}%`
        });

        // Invalid enum values are rejected
        slider.snapMode    = 'invalid-mode';
        slider.orientation = 'diagonal';
        expect(slider.snapMode).toBe('step');
        expect(slider.orientation).toBe('horizontal');

        // Marks filter out-of-range values and render labels cleanly
        const markNodes = slider.vdom.cn[0].cn[0].cn[1].cn;

        expect(markNodes).toHaveLength(3);
        expect(markNodes[1].cn[1].text).toBe('Half');
        expect(markNodes[0].cls).toContain('neo-active');
        expect(markNodes[2].cls).not.toContain('neo-active');

        // ARIA attributes including valueTextFormatter and ariaLabelledBy
        const thumb = slider.vdom.cn[0].cn[1].cn[0];

        expect(thumb['aria-labelledby']).toBe('ext-label');
        expect(thumb['aria-valuetext']).toBe('50%');

        // Keyboard PageUp / PageDown / Home / End + RTL ArrowRight/ArrowLeft
        const thumbPath = [{id: slider.getThumbId(0)}];

        slider.onKeyDown({key: 'PageUp',   path: thumbPath});
        expect(slider.value).toBe(70);
        slider.onKeyDown({key: 'PageDown', path: thumbPath});
        expect(slider.value).toBe(50);
        slider.onKeyDown({key: 'End',      path: thumbPath});
        expect(slider.value).toBe(100);
        slider.onKeyDown({key: 'Home',     path: thumbPath});
        expect(slider.value).toBe(0);

        slider.vdom.dir = 'rtl';
        slider.value    = 50;
        slider.onKeyDown({key: 'ArrowLeft',  path: thumbPath});
        expect(slider.value).toBe(55);
        slider.onKeyDown({key: 'ArrowRight', path: thumbPath});
        expect(slider.value).toBe(50);

        // readOnly keeps tabIndex=0, sets aria-readonly, and blocks mutations
        slider.readOnly = true;
        expect(slider.vdom.cn[0].cn[1].cn[0].tabIndex).toBe(0);
        expect(slider.vdom.cn[0].cn[1].cn[0]['aria-readonly']).toBe('true');
        slider.onKeyDown({key: 'ArrowUp', path: thumbPath});
        expect(slider.value).toBe(50);

        // disabled sets tabIndex=-1, aria-disabled, and blocks mutations
        slider.set({disabled: true, readOnly: false});
        expect(slider.vdom.cn[0].cn[1].cn[0].tabIndex).toBe(-1);
        expect(slider.vdom.cn[0].cn[1].cn[0]['aria-disabled']).toBe('true');
        slider.onKeyDown({key: 'ArrowUp', path: thumbPath});
        expect(slider.value).toBe(50);

        slider.destroy()
    });

    test('supports subclass customization via protected createThumbVdom hook', () => {
        class CustomSlider extends Slider {
            static config = {
                className: 'Test.Unit.Component.CustomSlider'
            }

            createThumbVdom(index, displayValue, committedValue, committedValues, isVertical) {
                let node = super.createThumbVdom(index, displayValue, committedValue, committedValues, isVertical);

                node['data-custom-thumb'] = 'yes';
                return node
            }
        }

        const CustomClass = Neo.setupClass(CustomSlider),
              slider      = Neo.create(CustomClass, {appName, value: 40});

        expect(slider.vdom.cn[0].cn[1].cn[0]['data-custom-thumb']).toBe('yes');

        slider.destroy()
    });

    test('preserves actual thumbIndex on keyboard and release commits, and keeps endpoints and minDistance on step grid', async () => {
        // Keyboard ArrowUp and release-mode drag commit on thumb 1 both report thumbIndex: 1
        const range = createSlider({
            maxValue: 100,
            minValue: 0,
            snapMode: 'release',
            step    : 10,
            value   : [20, 70]
        });

        let changes  = [],
            dragEnds = [];

        range.getDomRect = async () => ({bottom: 40, height: 4, left: 0, right: 200, top: 36, width: 200});
        range.focus      = () => {};
        range.on('change',  e => changes.push({thumbIndex: e.thumbIndex, value: e.value}));
        range.on('dragEnd', e => dragEnds.push({thumbIndex: e.thumbIndex, value: e.value}));

        range.onKeyDown({key: 'ArrowUp', path: [{id: range.getThumbId(1)}]});
        expect(range.value).toEqual([20, 80]);
        expect(changes.at(-1)).toEqual({thumbIndex: 1, value: [20, 80]});

        await range.onMouseDown({button: 0, clientX: 160, clientY: 38, path: [{id: range.getThumbId(1)}]});
        range.onPanStart({deltaX: 10, deltaY: 0, x: 180, y: 38});
        range.onPanEnd({x: 180, y: 38});

        expect(range.value).toEqual([20, 90]);
        expect(changes.at(-1)).toEqual({thumbIndex: 1, value: [20, 90]});
        expect(dragEnds.at(-1)).toEqual({thumbIndex: 1, value: [20, 90]});
        range.destroy();

        // Non-aligned bounds 0..90 with step 40 align aria-valuemax and End on 80 (stepped) and 90 (continuous)
        const nonAligned = createSlider({
            maxValue: 90,
            minValue: 0,
            snapMode: 'step',
            step    : 40,
            value   : 0
        });

        expect(nonAligned.vdom.cn[0].cn[1].cn[0]['aria-valuemax']).toBe('80');
        nonAligned.onKeyDown({key: 'End', path: [{id: nonAligned.getThumbId(0)}]});
        expect(nonAligned.value).toBe(80);
        expect(nonAligned.vdom.cn[0].cn[1].cn[0]['aria-valuenow']).toBe('80');

        nonAligned.snapMode = 'continuous';
        expect(nonAligned.vdom.cn[0].cn[1].cn[0]['aria-valuemax']).toBe('90');
        nonAligned.onKeyDown({key: 'End', path: [{id: nonAligned.getThumbId(0)}]});
        expect(nonAligned.value).toBe(90);
        nonAligned.destroy();

        // Satisfiable minDistance stays on step grid; impossible stepped pair pins to widest on-grid endpoints
        const steppedGap = createSlider({
            maxValue   : 10,
            minDistance: 2,
            minValue   : 0,
            snapMode   : 'step',
            step       : 5,
            value      : [5, 5]
        });

        expect(steppedGap.value).toEqual([5, 10]);
        steppedGap.value = [10, 10];
        expect(steppedGap.value).toEqual([5, 10]);
        steppedGap.set({minDistance: 6, value: [5, 5]});
        expect(steppedGap.value).toEqual([0, 10]);
        steppedGap.destroy();

        const impossibleGap = createSlider({
            maxValue   : 10,
            minDistance: 9,
            minValue   : 0,
            snapMode   : 'step',
            step       : 8,
            value      : [0, 0]
        });

        expect(impossibleGap.value).toEqual([0, 8]);
        expect(impossibleGap.vdom.cn[0].cn[1].cn[0]['aria-valuemax']).toBe('0');
        expect(impossibleGap.vdom.cn[0].cn[1].cn[1]['aria-valuemin']).toBe('8');
        impossibleGap.destroy()
    })
});
