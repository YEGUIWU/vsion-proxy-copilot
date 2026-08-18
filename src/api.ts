import * as https from 'https';
import * as http from 'http';
import { URL } from 'url';
import { ReasoningEffort } from './config';

// ---------------------------------------------------------------------------
// Responses API types
// ---------------------------------------------------------------------------

/** Content part for input messages */
export interface InputTextPart {
    type: 'input_text';
    text: string;
}

export interface InputImagePart {
    type: 'input_image';
    image_url: string;
}

export interface OutputTextPart {
    type: 'output_text';
    text: string;
}

export type InputContentPart = InputTextPart | InputImagePart;
export type OutputContentPart = OutputTextPart;

/** Input item: a message (user / assistant / system / developer) */
export interface ResponseMessageItem {
    type: 'message';
    role: 'user' | 'assistant' | 'system' | 'developer';
    content: InputContentPart[] | OutputContentPart[];
}

/** Input item: a function call (previously made by the assistant) */
export interface ResponseFunctionCallItem {
    type: 'function_call';
    call_id: string;
    name: string;
    arguments: string;
}

/** Input item: function call output (tool result) */
export interface ResponseFunctionCallOutputItem {
    type: 'function_call_output';
    call_id: string;
    output: string;
}

export type ResponseInputItem =
    | ResponseMessageItem
    | ResponseFunctionCallItem
    | ResponseFunctionCallOutputItem;

/** Tool definition (Responses API – flat, not nested under `function`). */
export interface ResponseTool {
    type: 'function';
    name: string;
    description?: string;
    parameters: object;
}

/** Request body for the Responses API */
export interface ResponsesRequest {
    model: string;
    input: ResponseInputItem[] | string;
    stream?: boolean;
    reasoning?: { effort: ReasoningEffort };
    max_output_tokens?: number;
    store?: boolean;
    tools?: ResponseTool[];
    tool_choice?: 'auto' | 'required';
}

export interface RetryInfo {
    failedAttempt: number;
    nextAttempt: number;
    maxAttempts: number;
    delayMs: number;
    error: Error;
}

export interface ResponsesTransportOptions {
    token?: { isCancellationRequested: boolean };
    requestTimeoutMs?: number;
    maxRetries?: number;
    retryBaseDelayMs?: number;
    onRetry?: (info: RetryInfo) => void;
}

interface ApiErrorBody {
    error?: {
        code?: string;
        message?: string;
        request_id?: string;
        type?: string;
    };
}

interface RetryTaggedError extends Error {
    code?: string;
    retryable?: boolean;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_DELAY_MS = 1000;
const MAX_RETRY_DELAY_MS = 30 * 1000;

/** Structured API error that preserves fields needed for diagnostics and retry. */
export class ResponsesApiError extends Error {
    constructor(
        message: string,
        readonly statusCode?: number,
        readonly apiCode?: string,
        readonly requestId?: string,
        readonly responseBody?: string,
        readonly retryAfterMs?: number
    ) {
        super(message);
        this.name = 'ResponsesApiError';
    }
}

class RequestTimeoutError extends Error {
    readonly code = 'ETIMEDOUT';

    constructor(timeoutMs: number) {
        super(`上游请求在 ${Math.ceil(timeoutMs / 1000)} 秒内没有返回数据，已超时`);
        this.name = 'RequestTimeoutError';
    }
}

class RequestCancelledError extends Error {
    constructor() {
        super('Request cancelled');
        this.name = 'RequestCancelledError';
    }
}

// ---------------------------------------------------------------------------
// Image description (non-streaming, vision model)
// ---------------------------------------------------------------------------

/**
 * Send a non-streaming responses request to the vision model to describe images.
 * Returns the text description.
 */
export async function describeImages(
    baseUrl: string,
    apiKey: string,
    model: string,
    images: { data: Buffer; mimeType: string }[],
    prompt: string,
    reasoningEffort: ReasoningEffort = 'low',
    transportOptions: ResponsesTransportOptions = {}
): Promise<string> {
    const contentParts: (InputImagePart | InputTextPart)[] = [];
    for (const img of images) {
        const base64 = img.data.toString('base64');
        contentParts.push({
            type: 'input_image',
            image_url: `data:${img.mimeType};base64,${base64}`,
        });
    }
    contentParts.push({ type: 'input_text', text: prompt });

    const body: ResponsesRequest = {
        model,
        input: [
            {
                type: 'message',
                role: 'user',
                content: contentParts,
            },
        ],
        stream: false,
        reasoning: { effort: reasoningEffort },
        store: false,
    };

    const resp = await sendResponsesRequest(baseUrl, apiKey, body, transportOptions);
    for (const item of resp.output ?? []) {
        if (item.type === 'message' && Array.isArray(item.content)) {
            for (const part of item.content) {
                if (part.type === 'output_text' && part.text) {
                    return part.text;
                }
            }
        }
    }
    return '';
}

// ---------------------------------------------------------------------------
// Streaming text model call
// ---------------------------------------------------------------------------

/** Streaming response callbacks */
export interface StreamCallbacks {
    onText?: (text: string) => void;
    onToolCall?: (toolCall: { id: string; name: string; arguments: string }) => void;
    onReasoning?: (text: string) => void;
    onUsage?: (usage: TokenUsage) => void;
}

/** Token usage data from the API response */
export interface TokenUsage {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    cached_tokens?: number;
}

/**
 * Send a streaming responses request to the text model.
 * Text deltas and tool calls are delivered via callbacks.
 */
export async function streamResponses(
    baseUrl: string,
    apiKey: string,
    model: string,
    input: ResponseInputItem[],
    callbacks: StreamCallbacks,
    options: ResponsesTransportOptions & {
        maxOutputTokens?: number;
        tools?: ResponseTool[];
        toolChoice?: 'auto' | 'required';
        reasoningEffort?: ReasoningEffort;
    } = {}
): Promise<void> {
    const body: ResponsesRequest = {
        model,
        input,
        stream: true,
        store: false,
    };
    if (options.reasoningEffort) {
        body.reasoning = { effort: options.reasoningEffort };
    }
    if (options.maxOutputTokens && options.maxOutputTokens > 0) {
        body.max_output_tokens = options.maxOutputTokens;
    }
    if (options.tools && options.tools.length > 0) {
        body.tools = options.tools;
        body.tool_choice = options.toolChoice ?? 'auto';
    }

    try {
        await executeWithRetry(
            () => streamResponsesOnce(baseUrl, apiKey, body, callbacks, options),
            options
        );
    } catch (error) {
        if (error instanceof RequestCancelledError || options.token?.isCancellationRequested) {
            return;
        }
        throw error;
    }
}

function streamResponsesOnce(
    baseUrl: string,
    apiKey: string,
    body: ResponsesRequest,
    callbacks: StreamCallbacks,
    options: ResponsesTransportOptions
): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        const url = buildResponsesUrl(baseUrl);
        const postData = JSON.stringify(body);
        const lib = url.protocol === 'https:' ? https : http;
        const timeoutMs = normalizeTimeout(options.requestTimeoutMs);
        let settled = false;
        let streamDone = false;
        let deliveredUserOutput = false;
        let cancellationTimer: NodeJS.Timeout | undefined;

        const finish = (error?: Error): void => {
            if (settled) return;
            settled = true;
            if (cancellationTimer) clearInterval(cancellationTimer);
            if (error) reject(error);
            else resolve();
        };

        const req = lib.request(
            {
                hostname: url.hostname,
                port: url.port || (url.protocol === 'https:' ? 443 : 80),
                path: url.pathname + (url.search || ''),
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`,
                    'Content-Length': Buffer.byteLength(postData),
                    'Accept': 'text/event-stream',
                },
            },
            (res) => {
                res.setTimeout(timeoutMs, () => {
                    const error = tagRetryable(new RequestTimeoutError(timeoutMs), !deliveredUserOutput);
                    res.destroy(error);
                    req.destroy(error);
                    finish(error);
                });

                if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
                    let errBody = '';
                    res.setEncoding('utf8');
                    res.on('data', (chunk: string) => (errBody += chunk));
                    res.on('end', () => finish(createHttpError(
                        res.statusCode,
                        res.statusMessage,
                        errBody,
                        res.headers
                    )));
                    res.on('error', (error) => finish(tagRetryable(toError(error), true)));
                    return;
                }

                let buffer = '';
                const functionCallMap = new Map<string, { call_id: string; name: string; arguments: string }>();

                const failStream = (error: Error): void => {
                    streamDone = true;
                    const tagged = tagRetryable(error, !deliveredUserOutput);
                    res.destroy();
                    req.destroy();
                    finish(tagged);
                };

                const processEvent = (event: string): void => {
                    if (streamDone || !event.trim()) return;
                    let eventType = '';
                    const dataLines: string[] = [];
                    for (const line of event.split(/\r?\n/)) {
                        const trimmed = line.trim();
                        if (trimmed.startsWith('event:')) {
                            eventType = trimmed.slice(6).trim();
                        } else if (trimmed.startsWith('data:')) {
                            dataLines.push(trimmed.slice(5).trim());
                        }
                    }
                    const dataStr = dataLines.join('\n');
                    if (!dataStr || dataStr === '[DONE]') return;

                    let data: any;
                    try {
                        data = JSON.parse(dataStr);
                    } catch {
                        return;
                    }

                    const type = data.type || eventType;
                    switch (type) {
                        case 'response.output_text.delta': {
                            if (data.delta) {
                                deliveredUserOutput = true;
                                callbacks.onText?.(data.delta);
                            }
                            break;
                        }
                        case 'response.reasoning_summary_text.delta':
                        case 'response.reasoning_text.delta': {
                            if (data.delta) callbacks.onReasoning?.(data.delta);
                            break;
                        }
                        case 'response.output_item.added': {
                            const item = data.item;
                            if (item && item.type === 'function_call') {
                                functionCallMap.set(item.id, {
                                    call_id: item.call_id ?? '',
                                    name: item.name ?? '',
                                    arguments: item.arguments ?? '',
                                });
                            }
                            break;
                        }
                        case 'response.function_call_arguments.delta': {
                            const existing = functionCallMap.get(data.item_id);
                            if (existing && data.delta) existing.arguments += data.delta;
                            break;
                        }
                        case 'response.function_call_arguments.done': {
                            const existing = functionCallMap.get(data.item_id);
                            if (existing) {
                                if (data.arguments) existing.arguments = data.arguments;
                                if (data.name) existing.name = data.name;
                            }
                            break;
                        }
                        case 'response.output_item.done': {
                            const item = data.item;
                            if (item && item.type === 'function_call') {
                                const existing = functionCallMap.get(item.id);
                                deliveredUserOutput = true;
                                callbacks.onToolCall?.({
                                    id: item.call_id ?? existing?.call_id ?? '',
                                    name: item.name ?? existing?.name ?? '',
                                    arguments: item.arguments ?? existing?.arguments ?? '',
                                });
                            }
                            break;
                        }
                        case 'response.completed': {
                            const usage = data.response?.usage;
                            if (usage) {
                                callbacks.onUsage?.({
                                    prompt_tokens: usage.input_tokens ?? 0,
                                    completion_tokens: usage.output_tokens ?? 0,
                                    total_tokens: usage.total_tokens ?? 0,
                                    cached_tokens: usage.input_tokens_details?.cached_tokens ?? 0,
                                });
                            }
                            streamDone = true;
                            res.destroy();
                            req.destroy();
                            finish();
                            break;
                        }
                        case 'response.failed': {
                            failStream(createEventError(data.response?.error, 'Response failed'));
                            break;
                        }
                        case 'response.incomplete': {
                            const reason = data.response?.incomplete_details?.reason ?? 'incomplete';
                            failStream(new Error(`Response incomplete: ${reason}`));
                            break;
                        }
                        case 'error': {
                            failStream(createEventError(data.error ?? data, 'Unknown API error'));
                            break;
                        }
                    }
                };

                res.setEncoding('utf8');
                res.on('data', (chunk: string) => {
                    if (streamDone || options.token?.isCancellationRequested) return;
                    buffer += chunk;
                    const events = buffer.split(/\r?\n\r?\n/);
                    buffer = events.pop() ?? '';
                    for (const event of events) processEvent(event);
                });

                res.on('end', () => {
                    if (streamDone || settled) return;
                    if (buffer.trim()) processEvent(buffer);
                    if (streamDone || settled) return;
                    if (options.token?.isCancellationRequested || deliveredUserOutput) {
                        finish();
                    } else {
                        finish(tagRetryable(new Error('上游流式响应在完成事件之前已断开'), true));
                    }
                });
                res.on('error', (error) => {
                    if (options.token?.isCancellationRequested) finish();
                    else finish(tagRetryable(toError(error), !deliveredUserOutput));
                });
            }
        );

        req.setTimeout(timeoutMs, () => {
            const error = tagRetryable(new RequestTimeoutError(timeoutMs), !deliveredUserOutput);
            req.destroy(error);
            finish(error);
        });

        if (options.token) {
            cancellationTimer = setInterval(() => {
                if (options.token!.isCancellationRequested) {
                    req.destroy();
                    finish();
                }
            }, 100);
        }

        req.on('error', (error) => {
            if (options.token?.isCancellationRequested) finish();
            else finish(tagRetryable(toError(error), !deliveredUserOutput));
        });
        req.write(postData);
        req.end();
    });
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Non-streaming responses API response shape (partial) */
interface ResponsesApiBody extends ApiErrorBody {
    output?: Array<{
        type: string;
        role?: string;
        content?: Array<{ type: string; text?: string }>;
    }>;
}

async function sendResponsesRequest(
    baseUrl: string,
    apiKey: string,
    body: ResponsesRequest,
    options: ResponsesTransportOptions
): Promise<ResponsesApiBody> {
    return executeWithRetry(
        () => sendResponsesRequestOnce(baseUrl, apiKey, body, options.requestTimeoutMs),
        options
    );
}

function sendResponsesRequestOnce(
    baseUrl: string,
    apiKey: string,
    body: ResponsesRequest,
    requestedTimeoutMs?: number
): Promise<ResponsesApiBody> {
    return new Promise((resolve, reject) => {
        const url = buildResponsesUrl(baseUrl);
        const postData = JSON.stringify(body);
        const lib = url.protocol === 'https:' ? https : http;
        const timeoutMs = normalizeTimeout(requestedTimeoutMs);
        let settled = false;

        const finish = (error?: Error, value?: ResponsesApiBody): void => {
            if (settled) return;
            settled = true;
            if (error) reject(error);
            else resolve(value ?? {});
        };

        const req = lib.request(
            {
                hostname: url.hostname,
                port: url.port || (url.protocol === 'https:' ? 443 : 80),
                path: url.pathname + (url.search || ''),
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`,
                    'Content-Length': Buffer.byteLength(postData),
                },
            },
            (res) => {
                let data = '';
                res.setTimeout(timeoutMs, () => {
                    const error = new RequestTimeoutError(timeoutMs);
                    res.destroy(error);
                    req.destroy(error);
                    finish(error);
                });
                res.setEncoding('utf8');
                res.on('data', (chunk: string) => (data += chunk));
                res.on('end', () => {
                    if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
                        finish(createHttpError(res.statusCode, res.statusMessage, data, res.headers));
                        return;
                    }
                    try {
                        const parsed = JSON.parse(data) as ResponsesApiBody;
                        if (parsed.error) {
                            finish(createEventError(parsed.error, 'Response failed'));
                        } else {
                            finish(undefined, parsed);
                        }
                    } catch (error) {
                        finish(tagRetryable(new Error(`Failed to parse response: ${toError(error).message}`), true));
                    }
                });
                res.on('error', (error) => finish(tagRetryable(toError(error), true)));
            }
        );

        req.setTimeout(timeoutMs, () => {
            const error = new RequestTimeoutError(timeoutMs);
            req.destroy(error);
            finish(error);
        });
        req.on('error', (error) => finish(tagRetryable(toError(error), true)));
        req.write(postData);
        req.end();
    });
}

async function executeWithRetry<T>(
    operation: () => Promise<T>,
    options: ResponsesTransportOptions
): Promise<T> {
    const maxRetries = normalizeMaxRetries(options.maxRetries);
    const maxAttempts = maxRetries + 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (options.token?.isCancellationRequested) throw new RequestCancelledError();
        try {
            return await operation();
        } catch (error) {
            const normalized = toError(error);
            if (options.token?.isCancellationRequested) throw new RequestCancelledError();
            if (attempt >= maxAttempts || !isRetryableError(normalized)) throw normalized;

            const delayMs = retryDelayMs(
                normalized,
                attempt,
                options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS
            );
            options.onRetry?.({
                failedAttempt: attempt,
                nextAttempt: attempt + 1,
                maxAttempts,
                delayMs,
                error: normalized,
            });
            const shouldContinue = await waitForRetry(delayMs, options.token);
            if (!shouldContinue) throw new RequestCancelledError();
        }
    }

    throw new Error('Request failed after all retry attempts');
}

function buildResponsesUrl(baseUrl: string): URL {
    return new URL(
        baseUrl.endsWith('/responses')
            ? baseUrl
            : `${baseUrl.replace(/\/$/, '')}/responses`
    );
}

function normalizeTimeout(timeoutMs?: number): number {
    if (!Number.isFinite(timeoutMs) || !timeoutMs || timeoutMs <= 0) {
        return DEFAULT_REQUEST_TIMEOUT_MS;
    }
    return Math.max(1000, Math.floor(timeoutMs));
}

function normalizeMaxRetries(maxRetries?: number): number {
    if (!Number.isFinite(maxRetries)) return DEFAULT_MAX_RETRIES;
    return Math.max(0, Math.min(5, Math.floor(maxRetries!)));
}

function tagRetryable(error: Error, retryable: boolean): Error {
    (error as RetryTaggedError).retryable = retryable;
    return error;
}

function isRetryableError(error: Error): boolean {
    const tagged = error as RetryTaggedError;
    if (tagged.retryable === false) return false;
    if (error instanceof ResponsesApiError) {
        if (error.statusCode && (error.statusCode === 408 || error.statusCode === 425 ||
            error.statusCode === 429 || error.statusCode >= 500)) {
            return true;
        }
        return /Internal(Service)?Error|ServiceUnavailable|Timeout|Throttl/i.test(error.apiCode ?? '');
    }
    if (error instanceof RequestTimeoutError) return true;
    return tagged.retryable === true ||
        /ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|EPIPE/.test(tagged.code ?? '');
}

function retryDelayMs(error: Error, failedAttempt: number, requestedBaseDelayMs: number): number {
    const baseDelayMs = Number.isFinite(requestedBaseDelayMs)
        ? Math.max(0, requestedBaseDelayMs)
        : DEFAULT_RETRY_BASE_DELAY_MS;
    const exponentialDelay = Math.min(
        MAX_RETRY_DELAY_MS,
        baseDelayMs * Math.pow(2, failedAttempt - 1)
    );
    if (error instanceof ResponsesApiError && error.retryAfterMs !== undefined) {
        return Math.max(exponentialDelay, error.retryAfterMs);
    }
    return exponentialDelay;
}

async function waitForRetry(
    delayMs: number,
    token?: { isCancellationRequested: boolean }
): Promise<boolean> {
    const deadline = Date.now() + delayMs;
    while (Date.now() < deadline) {
        if (token?.isCancellationRequested) return false;
        await new Promise<void>((resolve) => setTimeout(resolve, Math.min(100, deadline - Date.now())));
    }
    return !token?.isCancellationRequested;
}

function createHttpError(
    statusCode: number | undefined,
    statusMessage: string | undefined,
    responseBody: string,
    headers: http.IncomingHttpHeaders
): ResponsesApiError {
    let apiCode: string | undefined;
    let upstreamMessage = responseBody.trim() || statusMessage || 'Request failed';
    let requestId = headerValue(headers['x-request-id']);

    try {
        const parsed = JSON.parse(responseBody) as ApiErrorBody;
        apiCode = parsed.error?.code;
        upstreamMessage = parsed.error?.message || upstreamMessage;
        requestId = parsed.error?.request_id || requestId;
    } catch {
        // Preserve non-JSON response bodies as the diagnostic message.
    }

    requestId = requestId || extractRequestId(upstreamMessage);
    const prefix = statusCode ? `HTTP ${statusCode}` : 'API error';
    const codeSuffix = apiCode ? ` ${apiCode}` : '';
    const requestSuffix = requestId && !upstreamMessage.toLowerCase().includes(requestId.toLowerCase())
        ? ` (request id: ${requestId})`
        : '';

    return new ResponsesApiError(
        `${prefix}${codeSuffix}: ${upstreamMessage}${requestSuffix}`,
        statusCode,
        apiCode,
        requestId,
        responseBody,
        parseRetryAfter(headers['retry-after'])
    );
}

function createEventError(errorBody: any, fallback: string): ResponsesApiError {
    const apiCode = typeof errorBody?.code === 'string' ? errorBody.code : undefined;
    const upstreamMessage = typeof errorBody?.message === 'string' ? errorBody.message : fallback;
    const requestId = (typeof errorBody?.request_id === 'string' ? errorBody.request_id : undefined) ||
        extractRequestId(upstreamMessage);
    const codeSuffix = apiCode ? ` ${apiCode}` : '';
    const requestSuffix = requestId && !upstreamMessage.toLowerCase().includes(requestId.toLowerCase())
        ? ` (request id: ${requestId})`
        : '';
    return new ResponsesApiError(
        `API error${codeSuffix}: ${upstreamMessage}${requestSuffix}`,
        undefined,
        apiCode,
        requestId,
        JSON.stringify({ error: errorBody })
    );
}

function extractRequestId(message: string): string | undefined {
    return /request[ _-]?id\s*[:=]\s*([A-Za-z0-9_-]+)/i.exec(message)?.[1];
}

function parseRetryAfter(value: string | string[] | undefined): number | undefined {
    const raw = headerValue(value);
    if (!raw) return undefined;
    const seconds = Number(raw);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const timestamp = Date.parse(raw);
    if (!Number.isNaN(timestamp)) return Math.max(0, timestamp - Date.now());
    return undefined;
}

function headerValue(value: string | string[] | undefined): string | undefined {
    return Array.isArray(value) ? value[0] : value;
}

function toError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error));
}
