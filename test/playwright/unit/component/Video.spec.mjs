import {setup} from '../../setup.mjs';

const appName = 'VideoUnitTest';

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
import Video          from '../../../../src/component/Video.mjs';
import VDomUtil       from '../../../../src/util/VDom.mjs';

test.describe('Neo.component.Video', () => {
    test('exposes accessible play overlay semantics and hides decorative icon', () => {
        const video = Neo.create(Video, {appName});

        try {
            const ghost = VDomUtil.getFlags(video.vdom, 'ghost')[0],
                  media = VDomUtil.getFlags(video.vdom, 'media')[0],
                  icon  = ghost.cn[0];

            expect(ghost.role).toBe('button');
            expect(ghost.tabIndex).toBe(0);
            expect(ghost['aria-label']).toBe('Play video');
            expect(icon.tag).toBe('i');
            expect(icon['aria-hidden']).toBe('true');
            expect(ghost.removeDom).toBe(false);
            expect(media.removeDom).toBe(true);

            video.playButtonAriaLabel = 'Play product demo';
            expect(ghost['aria-label']).toBe('Play product demo')
        } finally {
            video.destroy()
        }
    });

    test('activates playback via play(), Enter, and Space while ignoring other keys', () => {
        const video = Neo.create(Video, {appName});

        try {
            const ghost = VDomUtil.getFlags(video.vdom, 'ghost')[0],
                  media = VDomUtil.getFlags(video.vdom, 'media')[0];

            video.onGhostKeyDown({key: 'Escape'});
            expect(video.playing).toBe(false);

            video.onGhostKeyDown({key: 'Enter'});
            expect(video.playing).toBe(true);
            expect(ghost.removeDom).toBe(true);
            expect(media.removeDom).toBe(false);

            video.pause();
            expect(video.playing).toBe(false);
            expect(ghost.removeDom).toBe(false);
            expect(media.removeDom).toBe(true);

            video.onGhostKeyDown({key: ' '});
            expect(video.playing).toBe(true);
            expect(ghost.removeDom).toBe(true);
            expect(media.removeDom).toBe(false);

            video.pause();
            video.play();
            expect(video.playing).toBe(true);
            expect(ghost.removeDom).toBe(true);
            expect(media.removeDom).toBe(false)
        } finally {
            video.destroy()
        }
    });

    test('sets and clears video source on url changes without unnecessary initial update', () => {
        const video = Neo.create(Video, {
            appName,
            type: 'video/webm'
        });

        try {
            const media = VDomUtil.getFlags(video.vdom, 'media')[0];

            expect(media.cn).toBeUndefined();

            let updateCalls = 0;
            video.update = () => { updateCalls++ };

            video.afterSetUrl(null, undefined);
            expect(updateCalls).toBe(0);

            video.url = 'https://cdn.example.com/demo.webm';
            expect(media.cn).toEqual([{
                tag : 'source',
                src : 'https://cdn.example.com/demo.webm',
                type: 'video/webm'
            }]);
            expect(updateCalls).toBe(1);
            expect(media.id).toBe(`${video.id}__media_1`);

            video.url = null;
            expect(media.cn).toEqual([]);
            expect(updateCalls).toBe(2);
            expect(media.id).toBe(`${video.id}__media_2`);

            video.url = 'https://cdn.example.com/second.webm';
            expect(media.cn).toEqual([{
                tag : 'source',
                src : 'https://cdn.example.com/second.webm',
                type: 'video/webm'
            }]);
            expect(updateCalls).toBe(3);

            video.url = '';
            expect(media.cn).toEqual([]);
            expect(updateCalls).toBe(4)
        } finally {
            video.destroy()
        }
    });

    test('registers delegated click/keydown listeners and Space preventDefault on mount', () => {
        const video         = Neo.create(Video, {appName, windowId: 'video-window'}),
              originalReg   = Neo.main.DomEvents.registerPreventDefaultKeys,
              originalUnreg = Neo.main.DomEvents.unregisterPreventDefaultKeys,
              registered    = [],
              unregistered  = [];

        Neo.main.DomEvents.registerPreventDefaultKeys   = data => registered.push(data);
        Neo.main.DomEvents.unregisterPreventDefaultKeys = data => unregistered.push(data);

        try {
            const listeners = video.domListeners.filter(item => item.delegate === '.neo-video-ghost');
            expect(listeners.some(item => item.click === video.play)).toBe(true);
            expect(listeners.some(item => item.keydown === video.onGhostKeyDown)).toBe(true);

            video.ensureStableIds();
            const ghost = VDomUtil.getFlags(video.vdom, 'ghost')[0],
                  media = VDomUtil.getFlags(video.vdom, 'media')[0];
            expect(ghost.id).toBe(`${video.id}__ghost`);
            expect(media.id).toBe(`${video.id}__media_0`);

            video.afterSetMounted(true, false);
            expect(registered).toEqual([{id: `${video.id}__ghost`, keys: [' '], windowId: 'video-window'}]);

            video.afterSetMounted(false, true);
            expect(unregistered).toEqual([{id: `${video.id}__ghost`, windowId: 'video-window'}]);

            const ghostId = `${video.id}__ghost`;
            video.mounted = true;
            video.destroy();
            expect(unregistered).toEqual([
                {id: ghostId, windowId: 'video-window'},
                {id: ghostId, windowId: 'video-window'}
            ])
        } finally {
            Neo.main.DomEvents.registerPreventDefaultKeys   = originalReg;
            Neo.main.DomEvents.unregisterPreventDefaultKeys = originalUnreg;
            if (!video.isDestroyed) {
                video.destroy()
            }
        }
    })
});
