import {setup} from '../../setup.mjs';

const appName = 'SliderTooltipUnitTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect}          from '@playwright/test';
import Neo                     from '../../../../src/Neo.mjs';
import * as core               from '../../../../src/core/_export.mjs';
import {Slider}                from '../../../../src/component/_export.mjs';
import {Slider as SliderField} from '../../../../src/form/field/_export.mjs';

function createSlider(config={}) {
    return Neo.create(Slider, {
        appName,
        ...config
    })
}

function getThumbBubble(slider, index=0) {
    return slider.vdom.cn[0].cn[1].cn[index].cn[0]
}

test.describe('Neo.component.Slider tooltip contract', () => {
    test('validates tooltipMode and tooltipPosition enums, auto-placement, and reactive updates', () => {
        const slider = createSlider({
            orientation: 'horizontal',
            value      : 30
        });

        // Defaults: never mode sets removeDom: true; null position resolves to top on horizontal
        expect(slider.tooltipMode).toBe('never');
        expect(slider.tooltipPosition).toBeNull();
        expect(slider.getEffectiveTooltipPosition()).toBe('top');
        expect(getThumbBubble(slider, 0).removeDom).toBe(true);
        expect(getThumbBubble(slider, 0).cls).toContain('neo-slider-tooltip-top');

        // Vertical orientation auto-resolves to right when tooltipPosition is null
        slider.orientation = 'vertical';
        expect(slider.getEffectiveTooltipPosition()).toBe('right');
        expect(getThumbBubble(slider, 0).cls).toContain('neo-slider-tooltip-right');

        // Explicit placement overrides orientation default; invalid enums are rejected
        slider.tooltipPosition = 'left';
        expect(getThumbBubble(slider, 0).cls).toContain('neo-slider-tooltip-left');
        slider.tooltipPosition = 'diagonal';
        expect(slider.tooltipPosition).toBe('left');

        slider.tooltipMode = 'always';
        expect(slider.cls).toContain('neo-tooltip-always');
        expect(getThumbBubble(slider, 0).removeDom).toBe(false);
        expect(getThumbBubble(slider, 0).cls).toContain('neo-visible');

        slider.tooltipMode = 'bogus';
        expect(slider.tooltipMode).toBe('always');

        // Resetting tooltipPosition back to null restores orientation auto-resolution
        slider.tooltipPosition = null;
        expect(getThumbBubble(slider, 0).cls).toContain('neo-slider-tooltip-right');

        slider.destroy()
    });

    test('active mode toggles neo-visible across focus, hover, and drag interactions', async () => {
        const slider = createSlider({
            tooltipMode: 'active',
            value      : [20, 80]
        });

        expect(slider.cls).toContain('neo-tooltip-active');
        expect(getThumbBubble(slider, 0).removeDom).toBe(false);
        expect(getThumbBubble(slider, 0).cls).not.toContain('neo-visible');
        expect(getThumbBubble(slider, 1).cls).not.toContain('neo-visible');

        // Focus thumb 0
        slider.onThumbFocusIn({path: [{id: slider.getThumbId(0)}]});
        expect(getThumbBubble(slider, 0).cls).toContain('neo-visible');
        expect(getThumbBubble(slider, 1).cls).not.toContain('neo-visible');

        slider.onThumbFocusOut({path: [{id: slider.getThumbId(0)}]});
        expect(getThumbBubble(slider, 0).cls).not.toContain('neo-visible');

        // Hover thumb 1
        slider.onThumbMouseEnter({path: [{id: slider.getThumbId(1)}]});
        expect(getThumbBubble(slider, 1).cls).toContain('neo-visible');

        slider.onThumbMouseLeave({path: [{id: slider.getThumbId(1)}]});
        expect(getThumbBubble(slider, 1).cls).not.toContain('neo-visible');

        // Dragging thumb 0 shows its bubble during drag and hides on release
        slider.getDomRect = async () => ({bottom: 40, height: 4, left: 0, right: 200, top: 36, width: 200});
        slider.focus      = () => {};

        await slider.onMouseDown({button: 0, clientX: 40, clientY: 38, path: [{id: slider.getThumbId(0)}]});
        slider.onPanStart({deltaX: 10, deltaY: 0, x: 50, y: 38});
        expect(getThumbBubble(slider, 0).cls).toContain('neo-visible');

        slider.onPanEnd({x: 50, y: 38});
        expect(getThumbBubble(slider, 0).cls).not.toContain('neo-visible');

        slider.destroy()
    });

    test('tooltipFormatter supports safe text, nullish fallback, VDOM objects/arrays, and never injects html', () => {
        const slider = createSlider({
            tooltipFormatter: ({value}) => `${value} dB`,
            tooltipMode     : 'always',
            value           : -6,
            minValue        : -24,
            maxValue        : 12
        });

        let bubble = getThumbBubble(slider, 0);

        expect(bubble.html).toBeUndefined();
        expect(bubble.cn[0].html).toBeUndefined();
        expect(bubble.cn[0].text).toBe('-6 dB');

        // Nullish formatter result renders empty safe text
        slider.tooltipFormatter = () => null;
        expect(getThumbBubble(slider, 0).cn[0].text).toBe('');

        // Single VDOM object output
        slider.tooltipFormatter = ({value}) => ({cls: ['custom-pill'], tag: 'span', text: `Val:${value}`});
        bubble = getThumbBubble(slider, 0);
        expect(bubble.html).toBeUndefined();
        expect(bubble.cn).toEqual([{cls: ['custom-pill'], tag: 'span', text: 'Val:-6'}]);

        // Array of VDOM objects output
        slider.tooltipFormatter = ({thumbIndex, value}) => [
            {cls: ['swatch'], tag: 'span'},
            {cls: ['label'],  tag: 'span', text: `#${thumbIndex}:${value}`}
        ];
        bubble = getThumbBubble(slider, 0);
        expect(bubble.cn).toHaveLength(2);
        expect(bubble.cn[1].text).toBe('#0:-6');

        slider.destroy()
    });

    test('snapMode release updates bubble continuously with rawValue during drag and snaps on release', async () => {
        const calls  = [],
              slider = createSlider({
                  maxValue        : 100,
                  minValue        : 0,
                  snapMode        : 'release',
                  step            : 25,
                  tooltipFormatter: ({rawValue, value}) => {
                      calls.push({rawValue, value});
                      return `${Math.round(rawValue)}%`
                  },
                  tooltipMode: 'active',
                  value      : 0
              });

        slider.getDomRect = async () => ({bottom: 40, height: 4, left: 0, right: 200, top: 36, width: 200});
        slider.focus      = () => {};

        await slider.onMouseDown({button: 0, clientX: 0, clientY: 38, path: [{id: slider.getThumbId(0)}]});
        slider.onPanStart({deltaX: 20, deltaY: 0, x: 74, y: 38});

        expect(slider.value).toBe(0);
        expect(getThumbBubble(slider, 0).cn[0].text).toBe('37%');
        expect(calls.at(-1)).toEqual({rawValue: 37, value: 37});

        slider.onPanEnd({x: 74, y: 38});
        expect(slider.value).toBe(25);
        expect(getThumbBubble(slider, 0).cn[0].text).toBe('25%');

        slider.destroy()
    });

    test('dual-thumb collision detection toggles directional collide and stagger classes dynamically', () => {
        const slider = createSlider({
            allowCross               : true,
            maxValue                 : 100,
            minValue                 : 0,
            tooltipCollisionThreshold: 12,
            tooltipMode              : 'always',
            value                    : [48, 52]
        });

        expect(getThumbBubble(slider, 0).cls).not.toContain('neo-slider-tooltip-stagger');
        expect(getThumbBubble(slider, 0).cls).toContain('neo-slider-tooltip-collide-start');
        expect(getThumbBubble(slider, 1).cls).toContain('neo-slider-tooltip-stagger');
        expect(getThumbBubble(slider, 1).cls).toContain('neo-slider-tooltip-collide-end');

        // Crossed thumbs flip collide-start/collide-end to match lower/higher value order
        slider.value = [52, 48];
        expect(getThumbBubble(slider, 0).cls).toContain('neo-slider-tooltip-collide-end');
        expect(getThumbBubble(slider, 1).cls).toContain('neo-slider-tooltip-collide-start');

        // Moving thumbs apart beyond threshold clears stagger and collision classes
        slider.value = [20, 80];
        expect(getThumbBubble(slider, 0).cls).not.toContain('neo-slider-tooltip-collide-start');
        expect(getThumbBubble(slider, 1).cls).not.toContain('neo-slider-tooltip-stagger');
        expect(getThumbBubble(slider, 1).cls).not.toContain('neo-slider-tooltip-collide-end');

        // Raising threshold engages stagger and directional collision classes again
        slider.tooltipCollisionThreshold = 65;
        expect(getThumbBubble(slider, 0).cls).toContain('neo-slider-tooltip-collide-start');
        expect(getThumbBubble(slider, 1).cls).toContain('neo-slider-tooltip-stagger');
        expect(getThumbBubble(slider, 1).cls).toContain('neo-slider-tooltip-collide-end');

        slider.destroy()
    });

    test('supports tooltipConfig descriptor deep merge, lazy Neo.tooltip.Base creation, updates, and leak-free cleanup', async () => {
        class RichSlider extends Slider {
            static config = {
                className    : 'Test.Unit.Component.RichSlider',
                tooltipConfig: {
                    cls      : ['custom-rich-slider-tip'],
                    hideDelay: 50
                }
            }
        }

        const RichSliderClass = Neo.setupClass(RichSlider),
              baselineCount   = Neo.manager.Instance.getCount(),
              slider          = Neo.create(RichSliderClass, {
                  appName,
                  tooltipConfig: {
                      showDelay: 25
                  },
                  tooltipFormatter: ({value}) => `${value} Hz`,
                  value           : 440,
                  minValue        : 20,
                  maxValue        : 2000
              });

        // Deep merge keeps subclass cls/hideDelay alongside instance showDelay
        expect(slider.tooltipConfig).toEqual({
            cls      : ['custom-rich-slider-tip'],
            hideDelay: 50,
            showDelay: 25
        });

        await expect.poll(() => Boolean(slider.richTooltip)).toBe(true);
        expect(slider.richTooltip.className).toBe('Neo.tooltip.Base');

        const slot = slider.richTooltip.getReference('sliderTooltipContent');

        expect(slot.vdom.cn[0].text).toBe('440 Hz');

        // Live value update syncs owned slot in place without recreating it
        slider.value = 880;
        expect(slider.richTooltip.getReference('sliderTooltipContent')).toBe(slot);
        expect(slot.vdom.cn[0].text).toBe('880 Hz');

        // Formatter returning VDOM updates the same slot cleanly without html
        slider.tooltipFormatter = ({value}) => ({cls: ['hz-badge'], tag: 'span', text: `${value}Hz`});
        expect(slider.richTooltip.getReference('sliderTooltipContent')).toBe(slot);
        expect(slot.vdom.cn[0].cls).toEqual(['hz-badge']);
        expect(slot.vdom.cn[0].text).toBe('880Hz');

        // Switching back to a string formatter restores text on the same slot cleanly
        slider.tooltipFormatter = ({value}) => `${value} Hz`;
        expect(slider.richTooltip.getReference('sliderTooltipContent')).toBe(slot);
        expect(slot.vdom.cn[0].cls).toEqual(['neo-slider-tooltip-text']);
        expect(slot.vdom.cn[0].text).toBe('880 Hz');

        // Clearing tooltipConfig destroys owned tooltip without leaking instances
        slider.tooltipConfig = null;
        expect(slider.richTooltip).toBeNull();
        expect(Neo.manager.Instance.getCount()).toBe(baselineCount + 1);

        // Re-enabling and destroying slider cleans up everything
        slider.tooltipConfig = {showDelay: 0};
        await expect.poll(() => Boolean(slider.richTooltip)).toBe(true);

        const secondTooltip = slider.richTooltip;

        slider.destroy();
        expect(secondTooltip.isDestroyed).toBe(true);
        expect(slider.richTooltip).toBeFalsy();
        expect(Neo.manager.Instance.getCount()).toBe(baselineCount)
    });

    test('preserves consumer-configured tooltipConfig.items identity and content across updates until destruction', async () => {
        const baselineCount = Neo.manager.Instance.getCount(),
              slider        = createSlider({
                  maxValue     : 100,
                  minValue     : 0,
                  tooltipConfig: {
                      items: [{
                          ntype    : 'label',
                          reference: 'consumerNote',
                          text     : 'Instrument note'
                      }]
                  },
                  value: 30
              });

        await expect.poll(() => Boolean(slider.richTooltip)).toBe(true);

        const tooltip      = slider.richTooltip,
              consumerNote = tooltip.getReference('consumerNote'),
              slot         = tooltip.getReference('sliderTooltipContent');

        expect(consumerNote).toBeTruthy();
        expect(consumerNote.isDestroyed).toBeFalsy();
        expect(consumerNote.text).toBe('Instrument note');
        expect(slot.vdom.cn[0].text).toBe('30');
        expect(tooltip.items).toHaveLength(2);

        // Value update leaves consumer child identity and text intact
        slider.value = 55;
        expect(tooltip.getReference('consumerNote')).toBe(consumerNote);
        expect(consumerNote.isDestroyed).toBeFalsy();
        expect(consumerNote.text).toBe('Instrument note');
        expect(slot.vdom.cn[0].text).toBe('55');

        // Switching to VDOM formatter preserves consumer child identity and text
        slider.tooltipFormatter = ({value}) => ({cls: ['custom-val'], tag: 'strong', text: `${value} dB`});
        expect(tooltip.getReference('consumerNote')).toBe(consumerNote);
        expect(consumerNote.isDestroyed).toBeFalsy();
        expect(consumerNote.text).toBe('Instrument note');
        expect(slot.vdom.cn[0].text).toBe('55 dB');

        // Switching back to string formatter still preserves consumer child
        slider.tooltipFormatter = ({value}) => `${value}%`;
        expect(tooltip.getReference('consumerNote')).toBe(consumerNote);
        expect(consumerNote.isDestroyed).toBeFalsy();
        expect(consumerNote.text).toBe('Instrument note');
        expect(slot.vdom.cn[0].text).toBe('55%');

        // Final destruction cleans up tooltip, owned slot, and consumer child with zero instance leaks
        slider.destroy();
        expect(tooltip.isDestroyed).toBe(true);
        expect(consumerNote.isDestroyed).toBe(true);
        expect(slot.isDestroyed).toBe(true);
        expect(Neo.manager.Instance.getCount()).toBe(baselineCount)
    });

    test('defaults tooltipAnchor to false, toggles inline bubble and richTooltip.anchor reactively, and respects explicit overrides', async () => {
        const defaultSlider = createSlider({
            tooltipConfig: {showDelay: 0},
            tooltipMode  : 'always',
            value        : 40
        });

        expect(defaultSlider.tooltipAnchor).toBe(false);
        expect(getThumbBubble(defaultSlider, 0).cls).not.toContain('neo-slider-tooltip-anchor');

        await expect.poll(() => Boolean(defaultSlider.richTooltip)).toBe(true);
        expect(defaultSlider.richTooltip.anchor).toBe(false);

        // Runtime toggle updates both inline bubble class and live richTooltip.anchor
        defaultSlider.tooltipAnchor = true;
        expect(getThumbBubble(defaultSlider, 0).cls).toContain('neo-slider-tooltip-anchor');
        expect(defaultSlider.richTooltip.anchor).toBe(true);

        defaultSlider.tooltipAnchor = false;
        expect(getThumbBubble(defaultSlider, 0).cls).not.toContain('neo-slider-tooltip-anchor');
        expect(defaultSlider.richTooltip.anchor).toBe(false);

        defaultSlider.destroy();

        // tooltipAnchor: true adds .neo-slider-tooltip-anchor across all 4 positions and sets richTooltip.anchor
        const anchoredSlider = createSlider({
            tooltipAnchor: true,
            tooltipConfig: {showDelay: 0},
            tooltipMode  : 'always',
            value        : 50
        });

        for (const pos of ['top', 'bottom', 'right', 'left']) {
            anchoredSlider.tooltipPosition = pos;
            const cls = getThumbBubble(anchoredSlider, 0).cls;
            expect(cls).toContain(`neo-slider-tooltip-${pos}`);
            expect(cls).toContain('neo-slider-tooltip-anchor')
        }

        await expect.poll(() => Boolean(anchoredSlider.richTooltip)).toBe(true);
        expect(anchoredSlider.richTooltip.anchor).toBe(true);
        anchoredSlider.destroy();

        // Explicit tooltipConfig.anchor: false overrides tooltipAnchor: true across runtime toggles
        const falseOverride = createSlider({
            tooltipAnchor: true,
            tooltipConfig: {anchor: false, showDelay: 0},
            tooltipMode  : 'always',
            value        : 25
        });

        await expect.poll(() => Boolean(falseOverride.richTooltip)).toBe(true);
        expect(getThumbBubble(falseOverride, 0).cls).toContain('neo-slider-tooltip-anchor');
        expect(falseOverride.richTooltip.anchor).toBe(false);

        falseOverride.tooltipAnchor = false;
        expect(falseOverride.richTooltip.anchor).toBe(false);
        falseOverride.tooltipAnchor = true;
        expect(falseOverride.richTooltip.anchor).toBe(false);
        falseOverride.destroy();

        // Explicit tooltipConfig.anchor: true overrides tooltipAnchor: false across runtime toggles
        const trueOverride = createSlider({
            tooltipAnchor: false,
            tooltipConfig: {anchor: true, showDelay: 0},
            tooltipMode  : 'always',
            value        : 75
        });

        await expect.poll(() => Boolean(trueOverride.richTooltip)).toBe(true);
        expect(getThumbBubble(trueOverride, 0).cls).not.toContain('neo-slider-tooltip-anchor');
        expect(trueOverride.richTooltip.anchor).toBe(true);

        trueOverride.tooltipAnchor = true;
        expect(trueOverride.richTooltip.anchor).toBe(true);
        trueOverride.tooltipAnchor = false;
        expect(trueOverride.richTooltip.anchor).toBe(true);
        trueOverride.destroy()
    });

    test('maps getEffectiveTooltipPosition to richTooltip align.edgeAlign, merges partial align, and preserves explicit align', async () => {
        const slider = createSlider({
            orientation  : 'horizontal',
            tooltipConfig: {align: {constrainTo: '#box'}, showDelay: 0},
            value        : 30
        });

        await expect.poll(() => Boolean(slider.richTooltip)).toBe(true);
        expect(slider.richTooltip.align.edgeAlign).toBe('b-t');
        expect(slider.richTooltip.align.constrainTo).toBe('#box');

        // Runtime tooltipPosition mutations update edgeAlign reactively
        slider.tooltipPosition = 'bottom';
        expect(slider.richTooltip.align.edgeAlign).toBe('t-b');

        slider.tooltipPosition = 'left';
        expect(slider.richTooltip.align.edgeAlign).toBe('r-l');

        // Resetting tooltipPosition to null and toggling orientation tracks vertical/horizontal auto-resolution
        slider.tooltipPosition = null;
        expect(slider.richTooltip.align.edgeAlign).toBe('b-t');

        slider.orientation = 'vertical';
        expect(slider.richTooltip.align.edgeAlign).toBe('l-r');

        slider.orientation = 'horizontal';
        expect(slider.richTooltip.align.edgeAlign).toBe('b-t');
        slider.destroy();

        // Explicit string align is preserved verbatim across orientation/tooltipPosition mutations
        const stringAlignSlider = createSlider({
            orientation  : 'horizontal',
            tooltipConfig: {align: 't-b', showDelay: 0},
            value        : 50
        });

        await expect.poll(() => Boolean(stringAlignSlider.richTooltip)).toBe(true);
        expect(stringAlignSlider.richTooltip.align.edgeAlign).toBe('t-b');

        stringAlignSlider.orientation     = 'vertical';
        stringAlignSlider.tooltipPosition = 'left';
        expect(stringAlignSlider.richTooltip.align.edgeAlign).toBe('t-b');
        stringAlignSlider.destroy();

        // Explicit object align.edgeAlign is preserved verbatim across orientation/tooltipPosition mutations
        const objAlignSlider = createSlider({
            orientation  : 'vertical',
            tooltipConfig: {align: {constrainTo: '#box', edgeAlign: 't-b'}, showDelay: 0},
            value        : 50
        });

        await expect.poll(() => Boolean(objAlignSlider.richTooltip)).toBe(true);
        expect(objAlignSlider.richTooltip.align.edgeAlign).toBe('t-b');
        expect(objAlignSlider.richTooltip.align.constrainTo).toBe('#box');

        objAlignSlider.orientation     = 'horizontal';
        objAlignSlider.tooltipPosition = 'left';
        expect(objAlignSlider.richTooltip.align.edgeAlign).toBe('t-b');
        objAlignSlider.destroy();

        // RTL mirrors horizontal richTooltip defaults (including vertical auto placement) while preserving explicit align
        const rtlSlider = createSlider({
            orientation  : 'vertical',
            tooltipConfig: {showDelay: 0},
            value        : 50,
            vdom         : {dir: 'rtl'}
        });

        await expect.poll(() => Boolean(rtlSlider.richTooltip)).toBe(true);
        expect(rtlSlider.richTooltip.align.edgeAlign).toBe('r-l');

        rtlSlider.tooltipPosition = 'right';
        expect(rtlSlider.richTooltip.align.edgeAlign).toBe('r-l');

        rtlSlider.tooltipPosition = 'left';
        expect(rtlSlider.richTooltip.align.edgeAlign).toBe('l-r');

        rtlSlider.tooltipPosition = 'top';
        expect(rtlSlider.richTooltip.align.edgeAlign).toBe('b-t');

        rtlSlider.tooltipPosition = 'bottom';
        expect(rtlSlider.richTooltip.align.edgeAlign).toBe('t-b');
        rtlSlider.destroy();

        const rtlExplicit = createSlider({
            orientation  : 'vertical',
            tooltipConfig: {align: {edgeAlign: 'l-r'}, showDelay: 0},
            value        : 50,
            vdom         : {dir: 'rtl'}
        });

        await expect.poll(() => Boolean(rtlExplicit.richTooltip)).toBe(true);
        expect(rtlExplicit.richTooltip.align.edgeAlign).toBe('l-r');
        rtlExplicit.tooltipPosition = 'right';
        expect(rtlExplicit.richTooltip.align.edgeAlign).toBe('l-r');
        rtlExplicit.destroy()
    });

    test('Neo.form.field.Slider forwards sliderConfig tooltipAnchor and tooltipMode via [mergeFrom]', () => {
        const field = Neo.create(SliderField, {
            appName,
            labelText   : 'Anchored Field',
            sliderConfig: {
                tooltipAnchor: true,
                tooltipMode  : 'always'
            },
            value       : 60
        });

        expect(field.slider.tooltipAnchor).toBe(true);
        expect(field.slider.tooltipMode).toBe('always');
        expect(getThumbBubble(field.slider, 0).cls).toContain('neo-slider-tooltip-anchor');
        expect(getThumbBubble(field.slider, 0).cls).toContain('neo-visible');

        field.destroy()
    })
});
