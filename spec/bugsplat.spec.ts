import { describe, it, expect, beforeEach, afterEach, vi, Mock } from 'vitest';
import {
    appendAttachment,
    BugSplat,
    DEFAULT_DEDUPE_WINDOW_MS,
    tryParseResponseJson,
} from '../src/bugsplat';
import { createExceptionChain } from '../src/bugsplat-exception-chain';

describe('tryParseResponseJson', () => {
    const values: unknown[] = [
        12,
        '12',
        [],
        {},
        true,
        [
            { type: 'person', value: { name: 'peter', age: 17 } },
            { type: 'person', value: { name: 'kris', age: 24 } },
        ],
    ];
    it('should return result of json method if no error occurs', async () => {
        const inputs = values.map(async (value) => {
            const result = await tryParseResponseJson({
                json: async () => value,
            });
            expect(result).toBe(value);
        });
        Promise.all(inputs);
    });

    it('should return an empty object if an error occurs', () => {
        const inputs = values.map(async () => {
            const result = await tryParseResponseJson({
                json: async () => {
                    throw new Error('parsing error');
                },
            });
            expect(JSON.stringify(result)).toBe('{}');
        });
        Promise.all(inputs);
    });
});

describe('BugSplat', function () {
    const database = 'fred';
    const appName = 'my-node-crasher';
    const appVersion = '1.0.0.0';
    const expectedCrashId = 73180;

    let bugsplat: BugSplat;
    let appendSpy: Mock;
    let fakeFormData;
    let fakeCrashResponse;
    let fakeSuccessResponseBody;
    let fetchSpy: Mock;

    beforeEach(() => {
        appendSpy = vi.fn();
        fakeFormData = { append: appendSpy, toString: () => 'BugSplat rocks!' };
        fakeCrashResponse = {
            status: 'success',
            current_server_time: 1,
            message: 'BugSplat rocks!',
            url: 'bugsplat.rocks/yes-its-true',
            crash_id: expectedCrashId,
        };
        fakeSuccessResponseBody = {
            status: 200,
            json: async () => fakeCrashResponse,
            ok: true,
        };
        bugsplat = new BugSplat(database, appName, appVersion);
        // @ts-expect-error -- accessing private field for test mocking
        bugsplat._formData = () => fakeFormData;
        fetchSpy = vi.fn();
        // @ts-expect-error -- accessing private field for test mocking
        bugsplat._fetch = fetchSpy;
    });

    describe('post', () => {
        it('should use injectable _fetch instead of globalThis.fetch', async () => {
            const customFetch = vi.fn().mockResolvedValue(fakeSuccessResponseBody);
            const globalFetchSpy = vi.fn().mockResolvedValue(fakeSuccessResponseBody);
            vi.stubGlobal('fetch', globalFetchSpy);
            // @ts-expect-error -- accessing private field for test
            bugsplat._fetch = customFetch;

            await bugsplat.post(new Error('BugSplat!'));

            expect(customFetch).toHaveBeenCalledOnce();
            expect(customFetch).toHaveBeenCalledWith(
                `https://${database}.bugsplat.com/post/js/`,
                expect.objectContaining({
                    method: 'POST',
                    body: fakeFormData,
                })
            );
            expect(globalFetchSpy).not.toHaveBeenCalled();
        });

        it('should call fetch url containing database', async () => {
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post(new Error('BugSplat!'));

            expect(fetchSpy).toHaveBeenCalledWith(
                `https://${database}.bugsplat.com/post/js/`,
                expect.anything()
            );
        });

        it('should call fetch with method and body', async () => {
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post(new Error('BugSplat!'));

            expect(fetchSpy).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({
                    method: 'POST',
                    body: fakeFormData,
                })
            );
        });

        it('should append correct form data fields', async () => {
            const appKey = 'myKey';
            const user = 'myUser';
            const email = 'my@email.com';
            const description = 'myDescription';
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post(new Error('BugSplat!'), {
                appKey,
                user,
                email,
                description,
            });

            expect(appendSpy).toHaveBeenCalledWith('database', database);
            expect(appendSpy).toHaveBeenCalledWith('appName', appName);
            expect(appendSpy).toHaveBeenCalledWith('appVersion', appVersion);
            expect(appendSpy).not.toHaveBeenCalledWith('callstack', expect.anything());
            expect(appendSpy).toHaveBeenCalledWith('appKey', appKey);
            expect(appendSpy).toHaveBeenCalledWith('user', user);
            expect(appendSpy).toHaveBeenCalledWith('email', email);
            expect(appendSpy).toHaveBeenCalledWith('description', description);
        });

        it('should not append a callstack field', async () => {
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post(new Error('BugSplat!'), {});

            expect(appendSpy.mock.calls.map(([name]) => name)).not.toContain('callstack');
        });

        it('should carry the posted error stack in exception entry 0', async () => {
            const expectedError = new Error('BugSplat!');
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post(expectedError, {});

            const [, json] = appendSpy.mock.calls.find(([name]) => name === 'exceptions')!;
            expect(JSON.parse(json).exceptions[0].stack).toBe(expectedError.stack);
        });

        it('should append the exception chain as JSON', async () => {
            const cause = Object.assign(new Error('duplicate key value violates unique constraint'), {
                code: '23505',
                constraint_name: 'users_email_key',
            });
            const expectedError = new Error('Failed query: insert into users', { cause });
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post(expectedError);

            expect(appendSpy).toHaveBeenCalledWith('exceptions', expect.any(String));
            const [, json] = appendSpy.mock.calls.find(([name]) => name === 'exceptions')!;
            expect(JSON.parse(json).exceptions).toEqual([
                {
                    id: 0,
                    parentId: null,
                    source: null,
                    type: 'Error',
                    message: 'Failed query: insert into users',
                    stack: expectedError.stack,
                    properties: {},
                },
                {
                    id: 1,
                    parentId: 0,
                    source: 'cause',
                    type: 'Error',
                    message: 'duplicate key value violates unique constraint',
                    stack: cause.stack,
                    properties: { code: '23505', constraint_name: 'users_email_key' },
                },
            ]);
        });

        it('should build exception entry 0 from the Error created for a string', async () => {
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post('Error without a stack!');

            const [, json] = appendSpy.mock.calls.find(([name]) => name === 'exceptions')!;
            const exceptions = JSON.parse(json).exceptions;
            expect(exceptions).toHaveLength(1);
            expect(exceptions[0]).toMatchObject({
                id: 0,
                parentId: null,
                source: null,
                type: 'Error',
                message: 'Error without a stack!',
                properties: {},
            });
            expect(exceptions[0].stack).toMatch(/at BugSplat\./);
        });

        it('should still post when an error property getter throws', async () => {
            const error = new Error('BugSplat!');
            Object.defineProperty(error, 'bad', {
                enumerable: true,
                get() {
                    throw new Error('nope');
                },
            });
            Object.defineProperty(error, 'cause', {
                get() {
                    throw new Error('nope');
                },
            });
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            const result = await bugsplat.post(error);

            expect(result.error).toBeNull();
            expect(fetchSpy).toHaveBeenCalledOnce();
            const [, json] = appendSpy.mock.calls.find(([name]) => name === 'exceptions')!;
            expect(JSON.parse(json).exceptions).toEqual([
                expect.objectContaining({ id: 0, message: 'BugSplat!', properties: {} }),
            ]);
        });
    });

    describe('dedupe', () => {
        beforeEach(() => {
            vi.useFakeTimers();
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        it('should skip an identical error posted within the window', async () => {
            const error = new Error('Request failed');

            await bugsplat.post(error);
            const result = await bugsplat.post(error);

            expect(fetchSpy).toHaveBeenCalledOnce();
            expect(result.skipped).toBe(true);
            expect(result.response).toBeNull();
            expect(result.error?.message).toBe('BugSplat Error: Duplicate report skipped');
        });

        it('should skip a duplicate while the first post is still in flight', async () => {
            let resolveFetch: (value: unknown) => void = () => undefined;
            fetchSpy.mockReturnValueOnce(new Promise((resolve) => (resolveFetch = resolve)));
            const error = new Error('Request failed');

            const first = bugsplat.post(error);
            const second = await bugsplat.post(error);
            resolveFetch(fakeSuccessResponseBody);
            await first;

            expect(fetchSpy).toHaveBeenCalledOnce();
            expect(second.skipped).toBe(true);
        });

        it('should skip a duplicate before calling beforePost or logging', async () => {
            const hook = vi.fn((report) => report);
            const logSpy = vi.spyOn(console, 'log');
            bugsplat.setBeforePost(hook);
            const error = new Error('Request failed');

            await bugsplat.post(error);
            hook.mockClear();
            logSpy.mockClear();
            await bugsplat.post(error);

            expect(hook).not.toHaveBeenCalled();
            expect(logSpy).not.toHaveBeenCalled();
        });

        it('should post an error thrown repeatedly by the same code once', async () => {
            const poll = async () => {
                throw new Error('Request failed');
            };

            for (let i = 0; i < 5; i++) {
                await poll().catch((error) => bugsplat.post(error));
            }

            expect(fetchSpy).toHaveBeenCalledOnce();
        });

        it('should post errors with a different message or top frame', async () => {
            const first = new Error('Request failed');
            const otherMessage = new Error('Request timed out');
            const otherStack = new Error('Request failed');
            otherStack.stack = 'Error: Request failed\n    at elsewhere (file.js:1:1)';
            first.stack = 'Error: Request failed\n    at poll (file.js:9:9)';

            await bugsplat.post(first);
            await bugsplat.post(otherMessage);
            await bugsplat.post(otherStack);

            expect(fetchSpy).toHaveBeenCalledTimes(3);
        });

        it('should ignore frames below the top frame', async () => {
            const first = new Error('Request failed');
            first.stack = 'Error: Request failed\n    at poll (file.js:1:1)\n    at main (file.js:2:2)\n    at file.js:3:3';
            const later = new Error('Request failed');
            later.stack = 'Error: Request failed\n    at poll (file.js:1:1)\n    at async main (file.js:2:2)';

            await bugsplat.post(first);
            await bugsplat.post(later);

            expect(fetchSpy).toHaveBeenCalledOnce();
        });

        it('should match top frames in the JavaScriptCore and Firefox format', async () => {
            const first = new Error('Request failed');
            first.stack = 'poll@https://app.js/bundle.js:1:1\nmain@https://app.js/bundle.js:2:2';
            const later = new Error('Request failed');
            later.stack = 'poll@https://app.js/bundle.js:1:1\nother@https://app.js/bundle.js:5:5';
            const elsewhere = new Error('Request failed');
            elsewhere.stack = 'fetchFeed@https://app.js/bundle.js:7:7';

            await bugsplat.post(first);
            await bugsplat.post(later);
            await bugsplat.post(elsewhere);

            expect(fetchSpy).toHaveBeenCalledTimes(2);
        });

        it('should post the same error again once the window has passed', async () => {
            const error = new Error('Request failed');

            await bugsplat.post(error);
            vi.advanceTimersByTime(DEFAULT_DEDUPE_WINDOW_MS);
            await bugsplat.post(error);

            expect(fetchSpy).toHaveBeenCalledTimes(2);
        });

        it('should use the window set with setDedupeWindow', async () => {
            const error = new Error('Request failed');
            bugsplat.setDedupeWindow(1000);

            await bugsplat.post(error);
            vi.advanceTimersByTime(999);
            await bugsplat.post(error);
            vi.advanceTimersByTime(1);
            await bugsplat.post(error);

            expect(fetchSpy).toHaveBeenCalledTimes(2);
        });

        it('should post every error when the window is 0', async () => {
            const error = new Error('Request failed');
            bugsplat.setDedupeWindow(0);

            await bugsplat.post(error);
            await bugsplat.post(error);

            expect(fetchSpy).toHaveBeenCalledTimes(2);
        });

        it('should not take a location in the message for the top frame', async () => {
            const first = new Error('Failed to parse file.js:12:34');
            first.stack = 'Error: Failed to parse file.js:12:34\n    at parse (parser.js:1:1)';
            const elsewhere = new Error('Failed to parse file.js:12:34');
            elsewhere.stack = 'Error: Failed to parse file.js:12:34\n    at load (loader.js:2:2)';

            await bugsplat.post(first);
            await bugsplat.post(elsewhere);

            expect(fetchSpy).toHaveBeenCalledTimes(2);
        });

        it('should post the error again after beforePost cancelled it', async () => {
            const hook = vi.fn().mockReturnValueOnce(null).mockImplementation((report) => report);
            bugsplat.setBeforePost(hook);
            const error = new Error('Request failed');

            const cancelled = await bugsplat.post(error);
            await bugsplat.post(error);

            expect(cancelled.skipped).toBe(true);
            expect(fetchSpy).toHaveBeenCalledOnce();
        });

        it('should post the error again after the upload failed', async () => {
            fetchSpy.mockResolvedValueOnce({ status: 500, ok: false, json: async () => ({}) });
            const error = new Error('Request failed');

            const failed = await bugsplat.post(error);
            await bugsplat.post(error);

            expect(failed.error?.message).toBe('BugSplat Error: Unknown error');
            expect(fetchSpy).toHaveBeenCalledTimes(2);
        });

        it('should post the error again after fetch threw', async () => {
            fetchSpy.mockRejectedValueOnce(new Error('offline'));
            const error = new Error('Request failed');

            await expect(bugsplat.post(error)).rejects.toThrow('offline');
            await bugsplat.post(error);

            expect(fetchSpy).toHaveBeenCalledTimes(2);
        });

        it('should keep a newer reservation when an older post fails', async () => {
            let rejectFetch: (reason: unknown) => void = () => undefined;
            fetchSpy.mockReturnValueOnce(new Promise((_, reject) => (rejectFetch = reject)));
            const error = new Error('Request failed');

            const first = bugsplat.post(error);
            bugsplat.setDedupeWindow(DEFAULT_DEDUPE_WINDOW_MS);
            await bugsplat.post(error);
            rejectFetch(new Error('offline'));
            await expect(first).rejects.toThrow('offline');
            const third = await bugsplat.post(error);

            expect(fetchSpy).toHaveBeenCalledTimes(2);
            expect(third.skipped).toBe(true);
        });

        it('should post an error whose name getter throws', async () => {
            const error = new Error('Request failed');
            error.stack = 'Error: Request failed\n    at poll (file.js:1:1)';
            Object.defineProperty(error, 'name', {
                get() {
                    throw new Error('getter');
                },
            });

            await bugsplat.post(error);
            await bugsplat.post(error);

            expect(fetchSpy).toHaveBeenCalledTimes(2);
        });

        it('should not match a string against an Error with the same parts', async () => {
            const error = new Error('Request failed');
            error.stack = 'Error: Request failed\n    at poll (file.js:1:1)';

            await bugsplat.post(error);
            await bugsplat.post('Error\nRequest failed\n    at poll (file.js:1:1)');

            expect(fetchSpy).toHaveBeenCalledTimes(2);
        });

        it('should skip the same string message posted again', async () => {
            await bugsplat.post('Request failed');
            await bugsplat.post('Request failed');

            expect(fetchSpy).toHaveBeenCalledOnce();
        });
    });

    describe('beforePost', () => {
        it('should pass the merged report (defaults + options) to the hook', async () => {
            const error = new Error('BugSplat!');
            const attachments = [{ filename: 'a.txt', data: new Blob(['a']) }];
            const hook = vi.fn((report) => report);
            bugsplat.setDefaultAppKey('defaultAppKey');
            bugsplat.setDefaultUser('defaultUser');
            bugsplat.setDefaultEmail('default@email.com');
            bugsplat.setDefaultDescription('defaultDescription');
            bugsplat.setDefaultAttributes({ env: 'production' });
            bugsplat.setBeforePost(hook);
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post(error, { user: 'overridenUser', attachments });

            expect(hook).toHaveBeenCalledOnce();
            expect(hook).toHaveBeenCalledWith({
                error,
                exceptions: createExceptionChain(error),
                appKey: 'defaultAppKey',
                user: 'overridenUser',
                email: 'default@email.com',
                description: 'defaultDescription',
                attributes: { env: 'production' },
                attachments,
            });
        });

        it('should post the report returned by the hook', async () => {
            const blob = new Blob(['hooked']);
            bugsplat.setBeforePost((report) => ({
                ...report,
                exceptions: report.exceptions.map((entry) => ({
                    ...entry,
                    message: entry.message.replace(/params: .*/g, 'params: [redacted]'),
                    stack: entry.stack?.replace(/params: .*/g, 'params: [redacted]'),
                })),
                description: 'hooked description',
                attributes: { redacted: 'true' },
                attachments: [{ filename: 'hooked.txt', data: blob }],
            }));
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post(
                new Error('Failed query: select 1\nparams: ["jane@example.com"]'),
                { description: 'original description' }
            );

            expect(fetchSpy).toHaveBeenCalledOnce();
            expect(appendSpy).toHaveBeenCalledWith(
                'exceptions',
                expect.stringContaining('params: [redacted]')
            );
            expect(appendSpy).not.toHaveBeenCalledWith(
                'exceptions',
                expect.stringContaining('jane@example.com')
            );
            expect(appendSpy).toHaveBeenCalledWith('description', 'hooked description');
            expect(appendSpy).toHaveBeenCalledWith(
                'attributes',
                JSON.stringify({ redacted: 'true' })
            );
            expect(appendSpy).toHaveBeenCalledWith('hooked.txt', blob, 'hooked.txt');
        });

        it('should post a report mutated in place without touching default attributes', async () => {
            const defaults = { env: 'production' };
            bugsplat.setDefaultAttributes(defaults);
            bugsplat.setBeforePost((report) => {
                report.attributes!.extra = 'x';
                return report;
            });
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post(new Error('BugSplat!'));

            expect(appendSpy).toHaveBeenCalledWith(
                'attributes',
                JSON.stringify({ env: 'production', extra: 'x' })
            );
            expect(defaults).toEqual({ env: 'production' });
        });

        it('should skip fetch and resolve with skipped when the hook returns null', async () => {
            const errorToPost = new Error('BugSplat!');
            bugsplat.setBeforePost(() => null);

            const result = await bugsplat.post(errorToPost);

            expect(fetchSpy).not.toHaveBeenCalled();
            expect(appendSpy).not.toHaveBeenCalled();
            expect(result.skipped).toBe(true);
            expect(result.error?.message).toEqual(
                'BugSplat Error: Report skipped by beforePost hook'
            );
            expect(result.response).toBeNull();
            expect(result.original).toBe(errorToPost);
        });

        it('should treat undefined from the hook as a skip', async () => {
            bugsplat.setBeforePost(() => undefined);

            const result = await bugsplat.post(new Error('BugSplat!'));

            expect(fetchSpy).not.toHaveBeenCalled();
            expect(result.skipped).toBe(true);
        });

        it('should await an async hook', async () => {
            bugsplat.setBeforePost(async (report) => {
                await new Promise((resolve) => setTimeout(resolve, 1));
                return { ...report, description: 'async description' };
            });
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post(new Error('BugSplat!'));

            expect(appendSpy).toHaveBeenCalledWith('description', 'async description');
        });

        it('should skip when an async hook resolves null', async () => {
            bugsplat.setBeforePost(async () => null);

            const result = await bugsplat.post(new Error('BugSplat!'));

            expect(fetchSpy).not.toHaveBeenCalled();
            expect(result.skipped).toBe(true);
        });

        it('should post the original report if the hook throws', async () => {
            const consoleErrorSpy = vi
                .spyOn(console, 'error')
                .mockImplementation(() => {});
            const hookError = new Error('hook bug');
            bugsplat.setBeforePost(() => {
                throw hookError;
            });
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            const result = await bugsplat.post(new Error('BugSplat!'), {
                description: 'original description',
            });

            expect(fetchSpy).toHaveBeenCalledOnce();
            expect(appendSpy).toHaveBeenCalledWith('description', 'original description');
            expect(result.error).toBeNull();
            expect(result.skipped).toBeUndefined();
            expect(consoleErrorSpy).toHaveBeenCalledWith(
                expect.stringContaining('beforePost'),
                hookError
            );
            consoleErrorSpy.mockRestore();
        });

        it('should post the original report if an async hook rejects', async () => {
            const consoleErrorSpy = vi
                .spyOn(console, 'error')
                .mockImplementation(() => {});
            bugsplat.setBeforePost(async () => {
                throw new Error('async hook bug');
            });
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            const result = await bugsplat.post(new Error('BugSplat!'));

            expect(fetchSpy).toHaveBeenCalledOnce();
            expect(result.error).toBeNull();
            consoleErrorSpy.mockRestore();
        });

        it('should clear the hook when setBeforePost is called with null', async () => {
            const hook = vi.fn(() => null);
            bugsplat.setBeforePost(hook);
            bugsplat.setBeforePost(null);
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            const result = await bugsplat.post(new Error('BugSplat!'));

            expect(hook).not.toHaveBeenCalled();
            expect(fetchSpy).toHaveBeenCalledOnce();
            expect(result.error).toBeNull();
            expect(result.skipped).toBeUndefined();
        });
    });

    describe('postFeedback', () => {
        it('should POST to /api/post/feedback', async () => {
            fetchSpy.mockClear();
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);
            await bugsplat.postFeedback('My feedback');

            const url = fetchSpy.mock.calls[0][0];
            expect(url).toEqual(`https://${database}.bugsplat.com/post/feedback/`);
            expect(fetchSpy.mock.calls[0][1].method).toEqual('POST');
        });

        it('should append title to form data', async () => {
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);
            await bugsplat.postFeedback('My feedback');

            expect(appendSpy).toHaveBeenCalledWith('title', 'My feedback');
        });
    });

    describe('when options.attributes is set', () => {
        it('should append JSON-serialized attributes', async () => {
            const attributes = { foo: 'bar', baz: 'qux' };
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post(new Error('BugSplat!'), { attributes });

            expect(appendSpy).toHaveBeenCalledWith(
                'attributes',
                JSON.stringify(attributes)
            );
        });

        it('should not append attributes if empty object', async () => {
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);
            await bugsplat.post(new Error('BugSplat!'), { attributes: {} });

            expect(appendSpy).not.toHaveBeenCalledWith(
                'attributes',
                expect.anything()
            );
        });

        it('should use default attributes if options.attributes is not set', async () => {
            const attributes = { env: 'production' };
            bugsplat.setDefaultAttributes(attributes);
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post(new Error('BugSplat!'), {});

            expect(appendSpy).toHaveBeenCalledWith(
                'attributes',
                JSON.stringify(attributes)
            );
        });

        it('should use options.attributes over default attributes', async () => {
            const defaultAttributes = { env: 'production' };
            const overrideAttributes = { env: 'staging' };
            bugsplat.setDefaultAttributes(defaultAttributes);
            fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

            await bugsplat.post(new Error('BugSplat!'), {
                attributes: overrideAttributes,
            });

            expect(appendSpy).toHaveBeenCalledWith(
                'attributes',
                JSON.stringify(overrideAttributes)
            );
        });
    });

    it('should use default appKey if options.appKey is not set', async () => {
        bugsplat.setDefaultAppKey('defaultAppKey');
        fetchSpy.mockResolvedValue(fakeSuccessResponseBody);
        await bugsplat.post(new Error('BugSplat!'), {});
        expect(appendSpy).toHaveBeenCalledWith('appKey', 'defaultAppKey');
    });

    it('should use options.appKey if set', async () => {
        fetchSpy.mockResolvedValue(fakeSuccessResponseBody);
        await bugsplat.post(new Error('BugSplat!'), { appKey: 'overridenAppKey' });
        expect(appendSpy).toHaveBeenCalledWith('appKey', 'overridenAppKey');
    });

    it('should use default user if options.user is not set', async () => {
        bugsplat.setDefaultUser('defaultUser');
        fetchSpy.mockResolvedValue(fakeSuccessResponseBody);
        await bugsplat.post(new Error('BugSplat!'), {});
        expect(appendSpy).toHaveBeenCalledWith('user', 'defaultUser');
    });

    it('should use options.user if set', async () => {
        fetchSpy.mockResolvedValue(fakeSuccessResponseBody);
        await bugsplat.post(new Error('BugSplat!'), { user: 'overridenUser' });
        expect(appendSpy).toHaveBeenCalledWith('user', 'overridenUser');
    });

    it('should use default email if options.email is not set', async () => {
        bugsplat.setDefaultEmail('defaultEmail');
        fetchSpy.mockResolvedValue(fakeSuccessResponseBody);
        await bugsplat.post(new Error('BugSplat!'), {});
        expect(appendSpy).toHaveBeenCalledWith('email', 'defaultEmail');
    });

    it('should use options.email if set', async () => {
        fetchSpy.mockResolvedValue(fakeSuccessResponseBody);
        await bugsplat.post(new Error('BugSplat!'), { email: 'overridenEmail' });
        expect(appendSpy).toHaveBeenCalledWith('email', 'overridenEmail');
    });

    it('should use default description if options.description is not set', async () => {
        bugsplat.setDefaultDescription('defaultDescription');
        fetchSpy.mockResolvedValue(fakeSuccessResponseBody);
        await bugsplat.post(new Error('BugSplat!'), {});
        expect(appendSpy).toHaveBeenCalledWith('description', 'defaultDescription');
    });

    it('should use options.description if set', async () => {
        fetchSpy.mockResolvedValue(fakeSuccessResponseBody);
        await bugsplat.post(new Error('BugSplat!'), { description: 'overridenDescription' });
        expect(appendSpy).toHaveBeenCalledWith('description', 'overridenDescription');
    });

    it('should return response body and original error on success', async () => {
        const errorToPost = new Error('BugSplat!');
        fetchSpy.mockResolvedValue(fakeSuccessResponseBody);

        const result = await bugsplat.post(errorToPost, {});

        expect(result.error).toBeNull();
        if (!result.error) {
            expect(result.response.crash_id).toEqual(expectedCrashId);
        }
        expect(result.original).toBe(errorToPost);
    });

    it('should return error if post returns 400', async () => {
        fetchSpy.mockResolvedValue({
            status: 400,
            json: async () => ({}),
        });

        const result = await bugsplat.post(new Error('BugSplat!'), {});

        expect(result.error).not.toBeNull();
        expect(result.error!.message).toEqual('BugSplat Error: Bad request');
    });

    it('should return error if post returns 429', async () => {
        fetchSpy.mockResolvedValue({
            status: 429,
            json: async () => ({}),
        });

        const result = await bugsplat.post(new Error('BugSplat!'), {});

        expect(result.error).not.toBeNull();
        expect(result.error!.message).toEqual(
            'BugSplat Error: Rate limit of one crash per second exceeded'
        );
    });

    it('should return error for unknown error', async () => {
        fetchSpy.mockResolvedValue({
            status: 500,
            json: async () => ({}),
            ok: false,
        });

        const result = await bugsplat.post(new Error('BugSplat!'), {});

        expect(result.error).not.toBeNull();
        expect(result.error!.message).toEqual('BugSplat Error: Unknown error');
    });

    it('should return error if response is invalid', async () => {
        fetchSpy.mockResolvedValue({
            status: 200,
            json: async () => ({}),
            ok: true,
        });

        const result = await bugsplat.post(new Error('BugSplat!'), {});

        expect(result.error).not.toBeNull();
        expect(result.error!.message).toEqual('BugSplat Error: Invalid response received');
    });
});

describe('appendAttachment', () => {
    let append: Mock;
    let body: FormData;

    beforeEach(() => {
        append = vi.fn();
        body = { append } as unknown as FormData;
    });

    it('wraps a Uint8Array in a Blob before appending', () => {
        const bytes = new Uint8Array([0x42, 0x53]);
        appendAttachment(body, { filename: 'data.bin', data: bytes });
        expect(append).toHaveBeenCalledTimes(1);
        const [filename, value, postedName] = append.mock.calls[0];
        expect(filename).toBe('data.bin');
        expect(value).toBeInstanceOf(Blob);
        expect(postedName).toBe('data.bin');
    });

    it('uploads only the bytes covered by a Uint8Array view, not the whole backing buffer', async () => {
        // Build a Uint8Array that is a subarray view into a larger buffer.
        const underlying = new Uint8Array([0x00, 0x00, 0x42, 0x53, 0x00, 0x00]);
        const view = underlying.subarray(2, 4); // just [0x42, 0x53]
        appendAttachment(body, { filename: 'data.bin', data: view });
        const [, value] = append.mock.calls[0];
        expect(value).toBeInstanceOf(Blob);
        expect((value as Blob).size).toBe(2);
        const bytes = new Uint8Array(await (value as Blob).arrayBuffer());
        expect(Array.from(bytes)).toEqual([0x42, 0x53]);
    });

    it('passes a Blob through with filename', () => {
        const blob = new Blob(['hello']);
        appendAttachment(body, { filename: 'hello.txt', data: blob });
        expect(append).toHaveBeenCalledWith('hello.txt', blob, 'hello.txt');
    });

    it('appends a React Native file ref in {uri, name, type} shape', () => {
        appendAttachment(body, {
            filename: 'screenshot.png',
            data: { uri: 'file:///tmp/shot.png', type: 'image/png' },
        });
        expect(append).toHaveBeenCalledWith(
            'screenshot.png',
            { uri: 'file:///tmp/shot.png', type: 'image/png', name: 'screenshot.png' },
            'screenshot.png'
        );
    });

    it('handles a file ref with no type', () => {
        appendAttachment(body, {
            filename: 'log.txt',
            data: { uri: 'file:///tmp/log.txt' },
        });
        expect(append).toHaveBeenCalledWith(
            'log.txt',
            { uri: 'file:///tmp/log.txt', type: undefined, name: 'log.txt' },
            'log.txt'
        );
    });
});
