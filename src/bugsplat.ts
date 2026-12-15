import { createExceptionChain } from './bugsplat-exception-chain';
import type {
    BeforePostHook,
    BugSplatAttachment,
    BugSplatFileRef,
    BugSplatOptions,
    BugSplatReport,
} from './bugsplat-options';
import {
    type BugSplatResponse,
    type BugSplatResponseBody,
    type BugSplatResponseType,
    validateResponseBody,
} from './bugsplat-response';

/**
 * Attempt to parse a response body as json
 * @returns parsed body or an empty object if an error occurred while parsing
 */
export async function tryParseResponseJson(response: {
    json(): Promise<unknown>;
}): Promise<unknown> {
    let parsed: unknown;
    try {
        parsed = await response.json();
    } catch {
        parsed = {};
    }
    return parsed;
}

const isError = (val: unknown): val is Error => Boolean((val as Error)?.stack);

function isFileRef(data: unknown): data is BugSplatFileRef {
    return typeof data === 'object' && data !== null && typeof (data as BugSplatFileRef).uri === 'string';
}

/**
 * Append an attachment to a multipart body in whatever shape the runtime's
 * FormData expects:
 *
 * - `Uint8Array` → wrapped in a `Blob` so browsers send it as a file part.
 * - `BugSplatFileRef` → React Native's `{ uri, type, name }` file-upload
 *   shape; RN's fetch streams the file from the URI. Not supported in
 *   browsers — pass a `Blob` there instead.
 * - `Blob` → appended with filename so the part has a `Content-Disposition`
 *   `filename=` header and reaches the server as an upload.
 */
export function appendAttachment(body: FormData, attachment: BugSplatAttachment): void {
    const { filename, data } = attachment;

    if (data instanceof Uint8Array) {
        // Pass the view itself, not `data.buffer`, so subarray views upload only
        // their own bytes (byteOffset..byteOffset+byteLength) rather than the
        // entire underlying ArrayBuffer. Cast narrows the buffer type to
        // ArrayBuffer — SharedArrayBuffer-backed views are not expected here.
        body.append(filename, new Blob([data as Uint8Array<ArrayBuffer>]), filename);
        return;
    }

    if (isFileRef(data)) {
        body.append(
            filename,
            { uri: data.uri, type: data.type, name: filename } as unknown as Blob,
            filename
        );
        return;
    }

    body.append(filename, data, filename);
}

/**
 * The first `file:line:column` frame of an error's stack, or the whole stack
 * when no frame has that shape. Frames below the top differ between the first
 * throw and later throws from the same code, so only the top frame identifies
 * it. V8 starts the stack with `name: message`, which is skipped so a message
 * such as `Failed to parse file.js:12:34` is not taken for a frame.
 */
function topFrame(error: Error): string {
    const stack = error.stack ?? '';
    const header = String(error);
    const frames = stack.startsWith(header) ? stack.slice(header.length) : stack;
    return frames.split('\n').find((line) => /:\d+:\d+\)?\s*$/.test(line)) ?? stack;
}

/**
 * Default for `BugSplat.setDedupeWindow`.
 */
export const DEFAULT_DEDUPE_WINDOW_MS = 60_000;

/**
 * BugSplat crash and feedback posting client.
 */
export class BugSplat {
    private _formData = () => new FormData();
    private _fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis);

    private _appKey = '';
    private _attributes: Record<string, string> = {};
    private _description = '';
    private _email = '';
    private _user = '';
    private _beforePost: BeforePostHook | null = null;
    private _dedupeWindowMs = DEFAULT_DEDUPE_WINDOW_MS;
    private _lastSent = new Map<string, { sentAt: number }>();
    private _inFlight = new Set<Promise<unknown>>();

    constructor(
        public readonly database: string,
        public readonly application: string,
        public readonly version: string
    ) {}

    /**
     * Posts an arbitrary Error object to BugSplat
     * @param errorToPost - Error object or a message to be sent to BugSplat
     * @param options - Additional parameters that can be sent to BugSplat
     */
    async post(
        errorToPost: Error | string,
        options?: BugSplatOptions
    ): Promise<BugSplatResponse> {
        options = options || {};

        const error = isError(errorToPost) ? errorToPost : new Error(errorToPost);
        const reservation = this._reserve(errorToPost);
        if (reservation === 'duplicate') {
            return {
                error: new Error('BugSplat Error: Duplicate report skipped'),
                response: null,
                original: errorToPost,
                skipped: true,
            };
        }

        const posting = this._post(errorToPost, error, options);
        this._inFlight.add(posting);
        try {
            const result = await posting;
            if (result.error) {
                this._release(reservation);
            }
            return result;
        } catch (postError) {
            this._release(reservation);
            throw postError;
        } finally {
            this._inFlight.delete(posting);
        }
    }

    /**
     * Resolves once every report `post()` has started so far has finished uploading,
     * whether it succeeded or not. A duplicate is skipped as soon as it is posted, even
     * while the report it duplicates is still uploading, so await this before the
     * process exits.
     */
    async flush(): Promise<void> {
        await Promise.allSettled([...this._inFlight]);
    }

    private async _post(
        errorToPost: Error | string,
        error: Error,
        options: BugSplatOptions
    ): Promise<BugSplatResponse> {
        let report: BugSplatReport = {
            error,
            exceptions: createExceptionChain(error),
            appKey: options.appKey || this._appKey,
            user: options.user || this._user,
            email: options.email || this._email,
            description: options.description || this._description,
            attributes: { ...(options.attributes || this._attributes) },
            attachments: [...(options.attachments || [])],
        };

        if (this._beforePost) {
            let hooked: BugSplatReport | null | undefined = report;
            try {
                hooked = await this._beforePost(report);
            } catch (hookError) {
                console.error(
                    'BugSplat beforePost hook threw, sending the report unmodified:',
                    hookError
                );
            }
            if (!hooked) {
                console.log('BugSplat post skipped by beforePost hook');
                return {
                    error: new Error('BugSplat Error: Report skipped by beforePost hook'),
                    response: null,
                    original: errorToPost,
                    skipped: true,
                };
            }
            report = hooked;
        }

        const url = this._getEnv('BUGSPLAT_CRASH_POST_URL') || `https://${this.database}.bugsplat.com/post/js/`;
        const body = this._formData();
        body.append('database', this.database);
        body.append('appName', this.application);
        body.append('appVersion', this.version);
        body.append('appKey', report.appKey ?? '');
        body.append('user', report.user ?? '');
        body.append('email', report.email ?? '');
        body.append('description', report.description ?? '');
        body.append('exceptions', JSON.stringify({ exceptions: report.exceptions }));
        const attributes = report.attributes ?? {};
        if (Object.keys(attributes).length > 0) {
            body.append('attributes', JSON.stringify(attributes));
        }
        for (const attachment of report.attachments ?? []) {
            appendAttachment(body, attachment);
        }

        console.log('BugSplat Error:', errorToPost);
        console.log('BugSplat Url:', url);

        const response = await this._fetch(url, { method: 'POST', body });
        const json = await tryParseResponseJson(response);

        console.log('BugSplat POST status code:', response.status);
        console.log('BugSplat POST response body:', json);

        if (response.status === 400) {
            return this._createReturnValue(
                new Error('BugSplat Error: Bad request'),
                json,
                errorToPost
            );
        }

        if (response.status === 429) {
            return this._createReturnValue(
                new Error(
                    'BugSplat Error: Rate limit of one crash per second exceeded'
                ),
                json,
                errorToPost
            );
        }

        if (!response.ok) {
            return this._createReturnValue(
                new Error('BugSplat Error: Unknown error'),
                json,
                errorToPost
            );
        }

        if (!validateResponseBody(json)) {
            return this._createReturnValue(
                new Error('BugSplat Error: Invalid response received'),
                json,
                errorToPost
            );
        }

        return this._createReturnValue(null, json, errorToPost);
    }

    /**
     * Posts user feedback to BugSplat
     * @param title - Feedback title, used as the stack key for grouping
     * @param options - Additional parameters for the feedback submission
     */
    async postFeedback(
        title: string,
        options?: BugSplatOptions
    ): Promise<BugSplatResponse> {
        options = options || {};

        const appKey = options.appKey || this._appKey;
        const user = options.user || this._user;
        const email = options.email || this._email;
        const description = options.description || this._description;
        const attributes = options.attributes || this._attributes;
        const baseUrl = this._getEnv('BUGSPLAT_FEEDBACK_POST_URL') || `https://${this.database}.bugsplat.com/post/feedback/`;

        const body = this._formData();
        body.append('database', this.database);
        body.append('appName', this.application);
        body.append('appVersion', this.version);
        body.append('title', title);
        body.append('appKey', appKey);
        body.append('user', user);
        body.append('email', email);
        body.append('description', description);
        if (Object.keys(attributes).length > 0) {
            body.append('attributes', JSON.stringify(attributes));
        }
        for (const attachment of options.attachments || []) {
            appendAttachment(body, attachment);
        }

        console.log('BugSplat Feedback:', title);

        const response = await this._fetch(baseUrl, { method: 'POST', body });
        const json = await tryParseResponseJson(response);

        if (!response.ok) {
            return this._createReturnValue(
                new Error('BugSplat Error: Failed to post feedback'),
                json,
                title
            );
        }

        if (!validateResponseBody(json)) {
            return this._createReturnValue(
                new Error('BugSplat Error: Invalid response received'),
                json,
                title
            );
        }

        return this._createReturnValue(null, json, title);
    }

    /**
     * Additional metadata that can be queried via BugSplat's web application
     */
    setDefaultAppKey(appKey: string): void {
        this._appKey = appKey;
    }

    /**
     * Key/value attributes to attach to crash and feedback reports.
     * These are searchable via BugSplat's web application.
     */
    setDefaultAttributes(attributes: Record<string, string>): void {
        this._attributes = attributes;
    }

    /**
     * Additional info about your crash that gets reset after every post
     */
    setDefaultDescription(description: string): void {
        this._description = description;
    }

    /**
     * The email of your user
     */
    setDefaultEmail(email: string): void {
        this._email = email;
    }

    /**
     * The name or id of your user
     */
    setDefaultUser(user: string): void {
        this._user = user;
    }

    /**
     * Hook that runs right before each `post()` request is sent. Receives the
     * report with defaults and per-call options already merged. Return the
     * (possibly modified) report to send it, or `null`/`undefined` to cancel;
     * a cancelled post resolves with `skipped: true` and makes no request.
     * May be async. If the hook throws, the report is sent unmodified.
     * Pass `null` to remove the hook.
     */
    setBeforePost(hook: BeforePostHook | null): void {
        this._beforePost = hook;
    }

    /**
     * Sets how long, in milliseconds, an error is remembered after it is posted.
     * Posting an error with the same name, message and top stack frame (or the
     * same string) within the window
     * makes no request and resolves with `skipped: true`, so an error thrown in
     * a loop is reported once. Defaults to 60 seconds; pass `0` to post every error.
     */
    setDedupeWindow(ms: number): void {
        this._dedupeWindowMs = ms;
        this._lastSent.clear();
    }

    /**
     * Records that `errorToPost` is being posted, or returns `'duplicate'` when
     * the same error was posted within the dedupe window. The returned
     * reservation is passed to `_release` if the post does not succeed.
     */
    private _reserve(
        errorToPost: Error | string
    ): 'duplicate' | { key: string; entry: { sentAt: number } } | null {
        if (this._dedupeWindowMs <= 0) {
            return null;
        }

        const now = Date.now();
        let key: string;
        try {
            // Tagged and JSON-encoded so a string cannot collide with an Error's key and a
            // newline inside one part cannot shift it into the next.
            key = isError(errorToPost)
                ? JSON.stringify(['error', String(errorToPost.name), String(errorToPost.message), topFrame(errorToPost)])
                : JSON.stringify(['string', String(errorToPost)]);
        } catch {
            // A throwing name/message getter or toString(): post it without dedupe.
            return null;
        }
        const lastSent = this._lastSent.get(key);
        if (lastSent !== undefined && now - lastSent.sentAt < this._dedupeWindowMs) {
            return 'duplicate';
        }

        for (const [sentKey, { sentAt }] of this._lastSent) {
            if (now - sentAt >= this._dedupeWindowMs) {
                this._lastSent.delete(sentKey);
            }
        }
        const entry = { sentAt: now };
        this._lastSent.set(key, entry);
        return { key, entry };
    }

    /**
     * Forgets a reservation from `_reserve` so the error can be posted again
     * right away. A newer reservation for the same key is left in place.
     */
    private _release(reservation: { key: string; entry: { sentAt: number } } | null): void {
        if (reservation && this._lastSent.get(reservation.key) === reservation.entry) {
            this._lastSent.delete(reservation.key);
        }
    }

    private _getEnv(key: string): string | undefined {
        return typeof process !== 'undefined' ? process.env?.[key] : undefined;
    }

    private _createReturnValue<ErrorType extends Error | null>(
        error: ErrorType,
        response: ErrorType extends null ? BugSplatResponseBody : unknown,
        original: Error | string
    ): BugSplatResponseType<ErrorType> {
        return {
            error,
            response,
            original,
        };
    }
}
