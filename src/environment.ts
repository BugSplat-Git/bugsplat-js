/**
 * The parts of the JavaScript global scope that say which runtime and OS a report comes from.
 * `detectEnvironment()` reads them from `globalThis`; tests pass their own.
 */
export interface EnvironmentGlobals {
    process?: {
        platform?: string;
        arch?: string;
        versions?: Record<string, string | undefined>;
    };
    navigator?: {
        userAgent?: string;
        product?: string;
        userAgentData?: {
            brands?: Array<{ brand: string; version: string }>;
            platform?: string;
        };
    };
    Deno?: {
        version?: { deno?: string };
        build?: { os?: string; arch?: string };
    };
}

// BugSplat's environment column is 255 characters wide.
const MAX_LENGTH = 255;

const PLATFORM_NAMES: Record<string, string> = {
    darwin: 'macOS',
    win32: 'Windows',
    windows: 'Windows',
    linux: 'Linux',
    android: 'Android',
    freebsd: 'FreeBSD',
    openbsd: 'OpenBSD',
    sunos: 'SunOS',
    aix: 'AIX',
};

const ARCH_NAMES: Record<string, string> = {
    x86_64: 'x64',
    aarch64: 'arm64',
    ia32: 'x86',
};

/**
 * The runtime and OS this code runs in, in the form BugSplat's native SDKs use for the
 * `environment` field: `Node.js 22.11.0 macOS arm64`, `Chrome 131 Windows`, `Safari 18.1 iOS 18.1`.
 * Empty when the runtime can't be identified.
 */
export function detectEnvironment(
    globals: EnvironmentGlobals = globalThis as EnvironmentGlobals,
): string {
    try {
        return describeEnvironment(globals).slice(0, MAX_LENGTH);
    } catch {
        return '';
    }
}

function describeEnvironment(globals: EnvironmentGlobals): string {
    const { process, navigator, Deno } = globals;

    if (Deno?.version?.deno) {
        return join(
            `Deno ${Deno.version.deno}`,
            platformName(Deno.build?.os),
            archName(Deno.build?.arch),
        );
    }

    // React Native defines `navigator` but no user agent; its SDKs know the device better.
    if (navigator?.product === 'ReactNative') {
        return '';
    }

    const versions = process?.versions;
    const runtime = versions?.electron
        ? `Electron ${versions.electron}`
        : versions?.bun
          ? `Bun ${versions.bun}`
          : versions?.node
            ? `Node.js ${versions.node}`
            : '';
    if (runtime) {
        return join(
            runtime,
            platformName(process?.platform),
            archName(process?.arch),
        );
    }

    if (navigator?.userAgent) {
        return describeUserAgent(navigator.userAgent);
    }

    return '';
}

// Real user agents are a few hundred characters; anything past this is not worth parsing.
const MAX_USER_AGENT_LENGTH = 512;

/**
 * Browser and OS from a user agent string. Order matters: Edge and Opera also claim Chrome,
 * and Chrome claims Safari. The patterns avoid unbounded wildcards, so a crafted user agent
 * can't make matching slow.
 */
export function describeUserAgent(fullUserAgent: string): string {
    const userAgent = fullUserAgent.slice(0, MAX_USER_AGENT_LENGTH);
    const browsers: Array<[string, RegExp]> = [
        ['Electron', /Electron\/([\d.]+)/],
        ['Edge', /Edg(?:e|A|iOS)?\/([\d.]+)/],
        ['Opera', /(?:OPR|OPT)\/([\d.]+)/],
        ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
        ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/],
        ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
        ['Safari', /Version\/([\d.]+)/],
    ];

    let browser = '';
    for (const [name, pattern] of browsers) {
        const match = userAgent.match(pattern);
        if (match && (name !== 'Safari' || userAgent.includes('Safari/'))) {
            browser = `${name} ${displayVersion(match[1], name)}`;
            break;
        }
    }

    return join(browser, userAgentOs(userAgent));
}

function userAgentOs(userAgent: string): string {
    const ios = /iPhone|iPad|iPod/.test(userAgent)
        ? userAgent.match(/CPU (?:iPhone )?OS (\d+(?:_\d+)*)/)
        : null;
    if (ios) {
        return `iOS ${ios[1].replace(/_/g, '.')}`;
    }
    // Chrome's reduced user agent reports "Android 10; K" on every Android version, so that one says
    // nothing about the version.
    const android = userAgent.match(/Android ([\d.]+)(; K\))?/);
    if (android) {
        return android[2] ? 'Android' : `Android ${android[1]}`;
    }
    if (/CrOS/.test(userAgent)) {
        return 'ChromeOS';
    }
    if (/Windows/.test(userAgent)) {
        return 'Windows';
    }
    // Safari on iPadOS reports itself as a Mac; the version in the user agent is frozen, so leave it out.
    if (/Macintosh|Mac OS X/.test(userAgent)) {
        return 'macOS';
    }
    if (/Linux/.test(userAgent)) {
        return 'Linux';
    }
    return '';
}

// Chromium and Firefox user agents carry only a meaningful major version (Chromium zeroes the rest).
function displayVersion(version: string, browser: string): string {
    return browser === 'Safari' || browser === 'Electron'
        ? version
        : version.split('.')[0];
}

function platformName(platform?: string): string {
    return platform ? (PLATFORM_NAMES[platform] ?? platform) : '';
}

function archName(arch?: string): string {
    return arch ? (ARCH_NAMES[arch] ?? arch) : '';
}

function join(...parts: Array<string>): string {
    return parts.filter((part) => !!part).join(' ');
}
