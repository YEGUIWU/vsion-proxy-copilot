'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const {
    ResponsesApiError,
    describeImages,
    streamResponses,
} = require('../out/api');

const INPUT = [{
    type: 'message',
    role: 'user',
    content: [{ type: 'input_text', text: 'hello' }],
}];

async function createServer(handler) {
    const server = http.createServer(handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    return {
        baseUrl: `http://127.0.0.1:${address.port}/api/v3`,
        close: () => new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
        }),
    };
}

function sendCompletedStream(res, text) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end([
        'event: response.output_text.delta',
        `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: text })}`,
        '',
        'event: response.completed',
        `data: ${JSON.stringify({
            type: 'response.completed',
            response: {
                usage: { input_tokens: 3, output_tokens: 1, total_tokens: 4 },
            },
        })}`,
        '',
        '',
    ].join('\n'));
}

test('retries an HTTP 500 and preserves retry diagnostics', async (t) => {
    let attempts = 0;
    const retryEvents = [];
    const server = await createServer((_req, res) => {
        attempts++;
        if (attempts === 1) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                error: {
                    code: 'InternalServiceError',
                    message: 'Unexpected error. Request id: request-500',
                    type: 'InternalServerError',
                },
            }));
            return;
        }
        sendCompletedStream(res, 'ok');
    });
    t.after(server.close);

    let text = '';
    await streamResponses(server.baseUrl, 'test-key', 'test-model', INPUT, {
        onText: (delta) => (text += delta),
    }, {
        maxRetries: 2,
        retryBaseDelayMs: 1,
        requestTimeoutMs: 1000,
        onRetry: (info) => retryEvents.push(info),
    });

    assert.equal(attempts, 2);
    assert.equal(text, 'ok');
    assert.equal(retryEvents.length, 1);
    assert.match(retryEvents[0].error.message, /InternalServiceError/);
    assert.match(retryEvents[0].error.message, /request-500/);
});

test('does not retry a non-transient HTTP 400', async (t) => {
    let attempts = 0;
    const server = await createServer((_req, res) => {
        attempts++;
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            error: {
                code: 'InvalidParameter',
                message: 'Bad input. Request id: request-400',
            },
        }));
    });
    t.after(server.close);

    await assert.rejects(
        streamResponses(server.baseUrl, 'test-key', 'test-model', INPUT, {}, {
            maxRetries: 2,
            retryBaseDelayMs: 1,
            requestTimeoutMs: 1000,
        }),
        (error) => {
            assert.ok(error instanceof ResponsesApiError);
            assert.equal(error.statusCode, 400);
            assert.equal(error.apiCode, 'InvalidParameter');
            assert.equal(error.requestId, 'request-400');
            return true;
        }
    );
    assert.equal(attempts, 1);
});

test('retries a transient response.failed event before output', async (t) => {
    let attempts = 0;
    const server = await createServer((_req, res) => {
        attempts++;
        if (attempts === 1) {
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            res.end([
                'event: response.failed',
                `data: ${JSON.stringify({
                    type: 'response.failed',
                    response: {
                        error: {
                            code: 'InternalServiceError',
                            message: 'Temporary upstream failure',
                        },
                    },
                })}`,
                '',
                '',
            ].join('\n'));
            return;
        }
        sendCompletedStream(res, 'recovered');
    });
    t.after(server.close);

    let text = '';
    await streamResponses(server.baseUrl, 'test-key', 'test-model', INPUT, {
        onText: (delta) => (text += delta),
    }, {
        maxRetries: 1,
        retryBaseDelayMs: 1,
        requestTimeoutMs: 1000,
    });

    assert.equal(attempts, 2);
    assert.equal(text, 'recovered');
});

test('abandons an idle request and retries instead of waiting indefinitely', async (t) => {
    let attempts = 0;
    const retryEvents = [];
    const server = await createServer((_req, res) => {
        attempts++;
        if (attempts === 1) {
            // Deliberately leave the first response idle until the client timeout aborts it.
            return;
        }
        sendCompletedStream(res, 'after-timeout');
    });
    t.after(server.close);

    let text = '';
    await streamResponses(server.baseUrl, 'test-key', 'test-model', INPUT, {
        onText: (delta) => (text += delta),
    }, {
        maxRetries: 1,
        retryBaseDelayMs: 1,
        requestTimeoutMs: 1000,
        onRetry: (info) => retryEvents.push(info),
    });

    assert.equal(attempts, 2);
    assert.equal(text, 'after-timeout');
    assert.equal(retryEvents.length, 1);
    assert.match(retryEvents[0].error.message, /超时/);
});

test('does not replay a request after visible output was delivered', async (t) => {
    let attempts = 0;
    const server = await createServer((_req, res) => {
        attempts++;
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end([
            'event: response.output_text.delta',
            `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'partial' })}`,
            '',
            'event: response.failed',
            `data: ${JSON.stringify({
                type: 'response.failed',
                response: {
                    error: {
                        code: 'InternalServiceError',
                        message: 'Failed after output',
                    },
                },
            })}`,
            '',
            '',
        ].join('\n'));
    });
    t.after(server.close);

    let text = '';
    await assert.rejects(streamResponses(server.baseUrl, 'test-key', 'test-model', INPUT, {
        onText: (delta) => (text += delta),
    }, {
        maxRetries: 2,
        retryBaseDelayMs: 1,
        requestTimeoutMs: 1000,
    }), /Failed after output/);

    assert.equal(text, 'partial');
    assert.equal(attempts, 1);
});

test('retries transient failures for non-streaming vision requests', async (t) => {
    let attempts = 0;
    const server = await createServer((_req, res) => {
        attempts++;
        res.writeHead(attempts === 1 ? 503 : 200, { 'Content-Type': 'application/json' });
        if (attempts === 1) {
            res.end(JSON.stringify({ error: { code: 'ServiceUnavailable', message: 'Try later' } }));
        } else {
            res.end(JSON.stringify({
                output: [{
                    type: 'message',
                    role: 'assistant',
                    content: [{ type: 'output_text', text: 'image description' }],
                }],
            }));
        }
    });
    t.after(server.close);

    const description = await describeImages(
        server.baseUrl,
        'test-key',
        'vision-model',
        [{ data: Buffer.from('image'), mimeType: 'image/png' }],
        'describe',
        'low',
        { maxRetries: 1, retryBaseDelayMs: 1, requestTimeoutMs: 1000 }
    );

    assert.equal(attempts, 2);
    assert.equal(description, 'image description');
});
