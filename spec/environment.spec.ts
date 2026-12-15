import { describe, it, expect } from 'vitest';
import { describeUserAgent, detectEnvironment } from '../src/environment';

describe('detectEnvironment', () => {
    it('should describe Node.js with a friendly platform name', () => {
        const globals = {
            process: {
                platform: 'darwin',
                arch: 'arm64',
                versions: { node: '22.11.0' },
            },
        };
        expect(detectEnvironment(globals)).toEqual(
            'Node.js 22.11.0 macOS arm64',
        );
    });

    it('should describe Bun, which also reports a Node.js version', () => {
        const globals = {
            process: {
                platform: 'linux',
                arch: 'x64',
                versions: { node: '22.6.0', bun: '1.1.38' },
            },
        };
        expect(detectEnvironment(globals)).toEqual('Bun 1.1.38 Linux x64');
    });

    it('should describe the Electron main process', () => {
        const globals = {
            process: {
                platform: 'win32',
                arch: 'x64',
                versions: {
                    node: '20.18.1',
                    chrome: '130.0.6723.137',
                    electron: '33.2.0',
                },
            },
        };
        expect(detectEnvironment(globals)).toEqual(
            'Electron 33.2.0 Windows x64',
        );
    });

    it('should describe Deno with its own arch names mapped', () => {
        const globals = {
            Deno: {
                version: { deno: '2.1.4' },
                build: { os: 'linux', arch: 'aarch64' },
            },
        };
        expect(detectEnvironment(globals)).toEqual('Deno 2.1.4 Linux arm64');
    });

    it('should describe a browser from its user agent', () => {
        const userAgent =
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
        expect(detectEnvironment({ navigator: { userAgent } })).toEqual(
            'Chrome 131 macOS',
        );
    });

    it('should leave React Native to its own SDK', () => {
        expect(
            detectEnvironment({ navigator: { product: 'ReactNative' } }),
        ).toEqual('');
    });

    it('should return empty for an unknown runtime', () => {
        expect(detectEnvironment({})).toEqual('');
    });

    it('should cap the result at 255 characters', () => {
        const globals = {
            process: {
                platform: 'x'.repeat(300),
                versions: { node: '22.11.0' },
            },
        };
        expect(detectEnvironment(globals)).toHaveLength(255);
    });

    it('should describe the runtime running these tests', () => {
        expect(detectEnvironment()).toMatch(/^(Node\.js|Bun|Deno) \d/);
    });
});

describe('describeUserAgent', () => {
    const cases: Array<[string, string]> = [
        [
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
            'Edge 131 Windows',
        ],
        [
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
            'Firefox 133 Windows',
        ],
        [
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
            'Safari 18.1 macOS',
        ],
        [
            'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
            'Safari 18.1 iOS 18.1',
        ],
        [
            'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
            'Chrome 131 Android 14',
        ],
        [
            'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
            'Chrome 131 Android',
        ],
        [
            'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
            'Firefox 133 Android 14',
        ],
        [
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) bugsplat-app/1.0.0 Chrome/130.0.6723.137 Electron/33.2.0 Safari/537.36',
            'Electron 33.2.0 macOS',
        ],
        [
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0',
            'Opera 115 Linux',
        ],
    ];

    it('should describe an iPad', () => {
        const userAgent =
            'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1';
        expect(describeUserAgent(userAgent)).toEqual('Safari 17.6 iOS 17.6');
    });

    it('should stay fast on a crafted user agent', () => {
        const started = performance.now();
        describeUserAgent('iPad'.repeat(100_000) + 'Version/1'.repeat(100_000));
        expect(performance.now() - started).toBeLessThan(100);
    });

    it.each(cases)('should describe %s', (userAgent, expected) => {
        expect(describeUserAgent(userAgent)).toEqual(expected);
    });
});
