'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
    DEFAULT_AGENT_PLAN_BASE_URL,
    DEFAULT_CODING_PLAN_BASE_URL,
    DEFAULT_MODELS,
    normalizeModels,
    resolveBaseUrl,
    usesVisionProxy,
} = require('../out/models');
const packageJson = require('../package.json');

test('default models cover both subscription endpoints and both vision routes', () => {
    assert.ok(DEFAULT_MODELS.some((model) => model.plan === 'agentPlan'));
    assert.ok(DEFAULT_MODELS.some((model) => model.plan === 'codingPlan'));
    assert.ok(DEFAULT_MODELS.some((model) => model.supportsVision));
    assert.ok(DEFAULT_MODELS.some((model) => usesVisionProxy(model)));
});

test('default settings include the requested models on their supported plans', () => {
    const modelsByPlan = Object.groupBy(DEFAULT_MODELS, (model) => model.plan);
    assert.deepEqual(
        new Set(modelsByPlan.agentPlan.map((model) => model.model)),
        new Set([
            'doubao-seed-2.0-pro',
            'glm-5.2',
            'deepseek-v4-pro',
            'deepseek-v4-flash',
            'doubao-seed-evolving',
            'kimi-k3',
            'glm-5.3',
        ])
    );
    assert.deepEqual(
        new Set(modelsByPlan.codingPlan.map((model) => model.model)),
        new Set([
            'doubao-seed-2.0-pro',
            'glm-5.2',
            'deepseek-v4-pro',
            'deepseek-v4-flash',
            'glm-5.3',
            'ark-code-latest',
        ])
    );

    const kimiK3 = DEFAULT_MODELS.find((model) => model.id === 'kimi-k3-agent-plan');
    assert.deepEqual(kimiK3, {
        id: 'kimi-k3-agent-plan',
        name: 'Kimi K3 (Agent Plan)',
        model: 'kimi-k3',
        plan: 'agentPlan',
        family: 'kimi',
        version: '3',
        maxInputTokens: 1000000,
        maxOutputTokens: 32768,
        supportsVision: true,
        supportsReasoning: true,
        enabled: true,
    });

    for (const modelId of [
        'deepseek-v4-flash-agent-plan',
        'deepseek-v4-flash-coding-plan',
        'glm-5.3-agent-plan',
        'glm-5.3-coding-plan',
    ]) {
        const model = DEFAULT_MODELS.find((candidate) => candidate.id === modelId);
        assert.ok(model, `${modelId} should be configured by default`);
        assert.equal(model.supportsVision, false);
        assert.equal(model.supportsReasoning, true);
        assert.deepEqual(model.reasoningEfforts, ['low', 'high', 'max']);
    }

    const manifestDefaults = packageJson.contributes.configuration.properties[
        'vsionproxy.models'
    ].default;
    assert.deepEqual(manifestDefaults, DEFAULT_MODELS);
});

test('normalizes custom models and generates stable unique IDs', () => {
    const models = normalizeModels([
        {
            model: 'kimi-k2.5',
            plan: 'codingPlan',
            supportsVision: true,
            maxInputTokens: 262144,
        },
        {
            id: 'codingPlan-kimi-k2.5',
            model: 'kimi-k2.5',
            plan: 'codingPlan',
            supportsVision: false,
        },
        {
            model: '',
        },
    ]);

    assert.equal(models.length, 2);
    assert.equal(models[0].id, 'codingplan-kimi-k2.5');
    assert.equal(models[1].id, 'codingplan-kimi-k2.5-2');
    assert.equal(models[0].plan, 'codingPlan');
    assert.equal(models[0].supportsVision, true);
    assert.equal(models[1].supportsVision, false);
});

test('unknown capability flags default to proxy-safe values', () => {
    const [model] = normalizeModels([{ model: 'future-model', plan: 'agentPlan' }]);
    assert.equal(model.supportsVision, false);
    assert.equal(model.supportsReasoning, false);
    assert.equal(usesVisionProxy(model), true);
});

test('normalizes model-specific reasoning levels and removes duplicates', () => {
    const [model] = normalizeModels([{
        model: 'reasoning-model',
        supportsReasoning: true,
        reasoningEfforts: ['low', 'max', 'low', 'invalid'],
    }]);
    assert.deepEqual(model.reasoningEfforts, ['low', 'max']);
});

test('resolves Agent Plan and Coding Plan Base URLs independently', () => {
    assert.equal(
        resolveBaseUrl('agentPlan', DEFAULT_AGENT_PLAN_BASE_URL, DEFAULT_CODING_PLAN_BASE_URL),
        DEFAULT_AGENT_PLAN_BASE_URL
    );
    assert.equal(
        resolveBaseUrl('codingPlan', DEFAULT_AGENT_PLAN_BASE_URL, DEFAULT_CODING_PLAN_BASE_URL),
        DEFAULT_CODING_PLAN_BASE_URL
    );
});
