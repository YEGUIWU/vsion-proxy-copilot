'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

class EventEmitter {
    constructor() {
        this.event = () => ({ dispose() {} });
    }
    fire() {}
}

class LanguageModelTextPart {
    constructor(value) {
        this.value = value;
    }
}

class LanguageModelDataPart {
    constructor(data, mimeType) {
        this.data = data;
        this.mimeType = mimeType;
    }
}

class LanguageModelToolCallPart {
    constructor(callId, name, input) {
        this.callId = callId;
        this.name = name;
        this.input = input;
    }
}

class LanguageModelToolResultPart {
    constructor(callId, content) {
        this.callId = callId;
        this.content = content;
    }
}

const fakeVscode = {
    EventEmitter,
    LanguageModelTextPart,
    LanguageModelDataPart,
    LanguageModelToolCallPart,
    LanguageModelToolResultPart,
    LanguageModelChatMessageRole: {
        User: 1,
        Assistant: 2,
    },
    LanguageModelChatToolMode: {
        Required: 1,
    },
    window: {
        createOutputChannel: () => ({
            appendLine() {},
            show() {},
        }),
    },
    workspace: {
        getConfiguration: () => ({
            get: (_key, fallback) => fallback,
            inspect: () => undefined,
        }),
    },
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'vscode') return fakeVscode;
    return originalLoad.call(this, request, parent, isMain);
};

const api = require('../out/api');
const originalDescribeImages = api.describeImages;
const { getApiKey } = require('../out/config');
const {
    convertMessagesToResponsesInput,
    limitResponsesInputItems,
    MAX_RESPONSES_INPUT_ITEMS,
    VisionProxyChatProvider,
} = require('../out/provider');
Module._load = originalLoad;

const CONFIG = {
    agentPlanBaseUrl: 'https://agent.example/v3',
    codingPlanBaseUrl: 'https://coding.example/v3',
    models: [],
    visionModel: 'vision-model',
    visionModelPlan: 'agentPlan',
    visionPrompt: 'describe',
    stream: true,
    reasoningEffort: 'high',
    visionReasoningEffort: 'low',
    requestTimeoutMs: 1000,
    maxRetries: 0,
};

const MULTIMODAL_MODEL = {
    id: 'native-vision',
    name: 'Native Vision',
    model: 'native-vision',
    plan: 'agentPlan',
    family: 'test',
    version: '1',
    maxInputTokens: 1000,
    maxOutputTokens: 100,
    supportsVision: true,
    supportsReasoning: false,
    enabled: true,
};

test.after(() => {
    api.describeImages = originalDescribeImages;
});

test('Agent Plan and Coding Plan API keys are isolated', async () => {
    const secrets = new Map([
        ['vsionproxy.apiKey', 'legacy-agent-key'],
        ['vsionproxy.codingPlanApiKey', 'coding-key'],
    ]);
    const context = {
        secrets: {
            get: async (key) => secrets.get(key),
        },
    };

    assert.equal(await getApiKey(context, 'agentPlan'), 'legacy-agent-key');
    assert.equal(await getApiKey(context, 'codingPlan'), 'coding-key');

    secrets.delete('vsionproxy.codingPlanApiKey');
    assert.equal(await getApiKey(context, 'codingPlan'), undefined);
});

test('model picker only advertises models for plans with configured API keys', async () => {
    async function listedModels(secretEntries) {
        const secrets = new Map(secretEntries);
        const provider = new VisionProxyChatProvider({
            secrets: {
                get: async (key) => secrets.get(key),
            },
        });
        return provider.provideLanguageModelChatInformation(
            {},
            { isCancellationRequested: false }
        );
    }

    assert.deepEqual(await listedModels([]), []);

    const agentModels = await listedModels([
        ['vsionproxy.agentPlanApiKey', 'agent-key'],
    ]);
    assert.equal(agentModels.length, 7);
    assert.ok(agentModels.every((model) => model.detail.startsWith('Agent Plan')));

    const codingModels = await listedModels([
        ['vsionproxy.codingPlanApiKey', 'coding-key'],
    ]);
    assert.equal(codingModels.length, 6);
    assert.ok(codingModels.every((model) => model.detail.startsWith('Coding Plan')));

    const allModels = await listedModels([
        ['vsionproxy.agentPlanApiKey', 'agent-key'],
        ['vsionproxy.codingPlanApiKey', 'coding-key'],
    ]);
    assert.equal(allModels.length, 13);

    const glm53 = agentModels.find((model) => model.id === 'glm-5.3-agent-plan');
    assert.deepEqual(glm53.supportsReasoningEffort, ['low', 'high', 'max']);
    assert.deepEqual(glm53.configurationSchema.properties.reasoningEffort.enum, [
        'low',
        'high',
        'max',
    ]);
});

test('limits long Responses input to Ark maximum while keeping newest history', () => {
    const inputItems = Array.from({ length: MAX_RESPONSES_INPUT_ITEMS + 25 }, (_, index) => ({
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: `message-${index}` }],
    }));

    const result = limitResponsesInputItems(inputItems);

    assert.equal(result.inputItems.length, MAX_RESPONSES_INPUT_ITEMS);
    assert.equal(result.droppedItems, 25);
    assert.equal(result.inputItems[0].content[0].text, 'message-25');
    assert.equal(result.inputItems.at(-1).content[0].text, 'message-1024');
});

test('keeps a function call and its output together across the truncation boundary', () => {
    const inputItems = [
        {
            type: 'function_call',
            call_id: 'paired-call',
            name: 'read_file',
            arguments: '{}',
        },
        ...Array.from({ length: MAX_RESPONSES_INPUT_ITEMS }, (_, index) => ({
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: `message-${index}` }],
        })),
        {
            type: 'function_call_output',
            call_id: 'paired-call',
            output: 'file contents',
        },
    ];

    const result = limitResponsesInputItems(inputItems);
    const pairedItems = result.inputItems.filter((item) => item.call_id === 'paired-call');

    assert.equal(result.inputItems.length, MAX_RESPONSES_INPUT_ITEMS);
    assert.deepEqual(pairedItems.map((item) => item.type), [
        'function_call',
        'function_call_output',
    ]);
});

test('native multimodal models receive user images directly without proxy calls', async () => {
    let proxyCalls = 0;
    api.describeImages = async () => {
        proxyCalls++;
        return 'should not be called';
    };

    const messages = [{
        role: fakeVscode.LanguageModelChatMessageRole.User,
        content: [
            new LanguageModelTextPart('inspect this'),
            new LanguageModelDataPart(Buffer.from('image'), 'image/png'),
        ],
    }];

    const result = await convertMessagesToResponsesInput(
        messages,
        MULTIMODAL_MODEL,
        CONFIG,
        undefined,
        { isCancellationRequested: false }
    );

    assert.equal(proxyCalls, 0);
    assert.equal(result.inputItems.length, 1);
    assert.deepEqual(
        result.inputItems[0].content.map((part) => part.type),
        ['input_text', 'input_image']
    );
    assert.match(result.inputItems[0].content[1].image_url, /^data:image\/png;base64,/);
});

test('native multimodal models receive images from tool results directly', async () => {
    let proxyCalls = 0;
    api.describeImages = async () => {
        proxyCalls++;
        return 'should not be called';
    };

    const messages = [{
        role: fakeVscode.LanguageModelChatMessageRole.User,
        content: [
            new LanguageModelToolResultPart('tool-call-1', [
                new LanguageModelTextPart('screenshot'),
                new LanguageModelDataPart(Buffer.from('tool-image'), 'image/png'),
            ]),
        ],
    }];

    const result = await convertMessagesToResponsesInput(
        messages,
        MULTIMODAL_MODEL,
        CONFIG,
        undefined,
        { isCancellationRequested: false }
    );

    assert.equal(proxyCalls, 0);
    assert.equal(result.inputItems[0].type, 'function_call_output');
    assert.equal(result.inputItems[1].type, 'message');
    assert.equal(result.inputItems[1].content[1].type, 'input_image');
});

test('text-only models replace images with the configured vision description', async () => {
    let proxyCalls = 0;
    api.describeImages = async (baseUrl, apiKey, model) => {
        proxyCalls++;
        assert.equal(baseUrl, CONFIG.agentPlanBaseUrl);
        assert.equal(apiKey, 'vision-key');
        assert.equal(model, CONFIG.visionModel);
        return 'a detailed image description';
    };

    const messages = [{
        role: fakeVscode.LanguageModelChatMessageRole.User,
        content: [
            new LanguageModelTextPart('inspect this'),
            new LanguageModelDataPart(Buffer.from('image'), 'image/png'),
        ],
    }];

    const result = await convertMessagesToResponsesInput(
        messages,
        { ...MULTIMODAL_MODEL, id: 'text-only', supportsVision: false },
        CONFIG,
        'vision-key',
        { isCancellationRequested: false }
    );

    assert.equal(proxyCalls, 1);
    assert.equal(result.inputItems.length, 1);
    assert.deepEqual(
        result.inputItems[0].content.map((part) => part.type),
        ['input_text']
    );
    assert.match(result.inputItems[0].content[0].text, /a detailed image description/);
});
