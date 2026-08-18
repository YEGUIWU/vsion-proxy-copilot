export type PlanType = 'agentPlan' | 'codingPlan';
export type ReasoningEffort = 'minimal' | 'low' | 'medium' | 'high' | 'max';

export const DEFAULT_REASONING_EFFORTS: readonly ReasoningEffort[] = [
    'minimal',
    'low',
    'medium',
    'high',
];

export interface ProxyModelConfig {
    /** Stable ID exposed to VS Code. Must be unique across all configured models. */
    id: string;
    /** Display name shown in the Copilot model picker. */
    name: string;
    /** Model name sent to the Ark Responses API. */
    model: string;
    /** Subscription whose Base URL and API key are used. */
    plan: PlanType;
    family: string;
    version: string;
    maxInputTokens: number;
    maxOutputTokens: number;
    /** True means images are sent directly to this model. */
    supportsVision: boolean;
    /** True means the Responses API reasoning.effort option is sent. */
    supportsReasoning: boolean;
    /** Optional model-specific reasoning levels shown in the model picker. */
    reasoningEfforts?: ReasoningEffort[];
    enabled: boolean;
}

export interface RawProxyModelConfig {
    id?: unknown;
    name?: unknown;
    model?: unknown;
    plan?: unknown;
    family?: unknown;
    version?: unknown;
    maxInputTokens?: unknown;
    maxOutputTokens?: unknown;
    supportsVision?: unknown;
    supportsReasoning?: unknown;
    reasoningEfforts?: unknown;
    enabled?: unknown;
}

export const DEFAULT_AGENT_PLAN_BASE_URL = 'https://ark.cn-beijing.volces.com/api/plan/v3';
export const DEFAULT_CODING_PLAN_BASE_URL = 'https://ark.cn-beijing.volces.com/api/coding/v3';

export const DEFAULT_MODELS: readonly ProxyModelConfig[] = [
    {
        id: 'glm-5.2-agent-plan',
        name: 'GLM 5.2 (Agent Plan)',
        model: 'glm-5.2',
        plan: 'agentPlan',
        family: 'glm',
        version: '5.2',
        maxInputTokens: 1048576,
        maxOutputTokens: 128000,
        supportsVision: false,
        supportsReasoning: true,
        enabled: true,
    },
    {
        id: 'doubao-seed-2.0-pro-agent-plan',
        name: 'Doubao Seed 2.0 Pro (Agent Plan)',
        model: 'doubao-seed-2.0-pro',
        plan: 'agentPlan',
        family: 'doubao',
        version: '2.0',
        maxInputTokens: 262144,
        maxOutputTokens: 128000,
        supportsVision: true,
        supportsReasoning: true,
        enabled: true,
    },
    {
        id: 'deepseek-v4-pro-agent-plan',
        name: 'DeepSeek V4 Pro (Agent Plan)',
        model: 'deepseek-v4-pro',
        plan: 'agentPlan',
        family: 'deepseek',
        version: '4-pro',
        maxInputTokens: 262144,
        maxOutputTokens: 32768,
        supportsVision: false,
        supportsReasoning: false,
        enabled: true,
    },
    {
        id: 'deepseek-v4-flash-agent-plan',
        name: 'DeepSeek V4 Flash (Agent Plan)',
        model: 'deepseek-v4-flash',
        plan: 'agentPlan',
        family: 'deepseek',
        version: '4-flash',
        maxInputTokens: 1000000,
        maxOutputTokens: 384000,
        supportsVision: false,
        supportsReasoning: true,
        reasoningEfforts: ['low', 'high', 'max'],
        enabled: true,
    },
    {
        id: 'doubao-seed-evolving-agent-plan',
        name: 'Doubao Seed Evolving (Agent Plan)',
        model: 'doubao-seed-evolving',
        plan: 'agentPlan',
        family: 'doubao',
        version: 'evolving',
        maxInputTokens: 262144,
        maxOutputTokens: 128000,
        supportsVision: true,
        supportsReasoning: true,
        enabled: true,
    },
    {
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
    },
    {
        id: 'glm-5.3-agent-plan',
        name: 'GLM 5.3 (Agent Plan)',
        model: 'glm-5.3',
        plan: 'agentPlan',
        family: 'glm',
        version: '5.3',
        maxInputTokens: 1000000,
        maxOutputTokens: 128000,
        supportsVision: false,
        supportsReasoning: true,
        reasoningEfforts: ['low', 'high', 'max'],
        enabled: true,
    },
    {
        id: 'glm-5.2-coding-plan',
        name: 'GLM 5.2 (Coding Plan)',
        model: 'glm-5.2',
        plan: 'codingPlan',
        family: 'glm',
        version: '5.2',
        maxInputTokens: 1048576,
        maxOutputTokens: 128000,
        supportsVision: false,
        supportsReasoning: true,
        enabled: true,
    },
    {
        id: 'doubao-seed-2.0-pro-coding-plan',
        name: 'Doubao Seed 2.0 Pro (Coding Plan)',
        model: 'doubao-seed-2.0-pro',
        plan: 'codingPlan',
        family: 'doubao',
        version: '2.0',
        maxInputTokens: 262144,
        maxOutputTokens: 128000,
        supportsVision: true,
        supportsReasoning: true,
        enabled: true,
    },
    {
        id: 'deepseek-v4-pro-coding-plan',
        name: 'DeepSeek V4 Pro (Coding Plan)',
        model: 'deepseek-v4-pro',
        plan: 'codingPlan',
        family: 'deepseek',
        version: '4-pro',
        maxInputTokens: 262144,
        maxOutputTokens: 32768,
        supportsVision: false,
        supportsReasoning: false,
        enabled: true,
    },
    {
        id: 'deepseek-v4-flash-coding-plan',
        name: 'DeepSeek V4 Flash (Coding Plan)',
        model: 'deepseek-v4-flash',
        plan: 'codingPlan',
        family: 'deepseek',
        version: '4-flash',
        maxInputTokens: 1000000,
        maxOutputTokens: 384000,
        supportsVision: false,
        supportsReasoning: true,
        reasoningEfforts: ['low', 'high', 'max'],
        enabled: true,
    },
    {
        id: 'glm-5.3-coding-plan',
        name: 'GLM 5.3 (Coding Plan)',
        model: 'glm-5.3',
        plan: 'codingPlan',
        family: 'glm',
        version: '5.3',
        maxInputTokens: 1000000,
        maxOutputTokens: 128000,
        supportsVision: false,
        supportsReasoning: true,
        reasoningEfforts: ['low', 'high', 'max'],
        enabled: true,
    },
    {
        id: 'ark-code-latest-coding-plan',
        name: 'Ark Code Latest (Coding Plan)',
        model: 'ark-code-latest',
        plan: 'codingPlan',
        family: 'ark-code',
        version: 'latest',
        maxInputTokens: 262144,
        maxOutputTokens: 32768,
        // ark-code-latest can be switched in the console, so proxy images by
        // default. Users can set this to true when the selected target is known
        // to support image input.
        supportsVision: false,
        supportsReasoning: false,
        enabled: true,
    },
];

export function normalizeModels(
    rawModels: unknown,
    fallback: readonly ProxyModelConfig[] = DEFAULT_MODELS
): ProxyModelConfig[] {
    if (!Array.isArray(rawModels) || rawModels.length === 0) {
        return fallback.map((model) => ({ ...model }));
    }

    const normalized: ProxyModelConfig[] = [];
    const usedIds = new Set<string>();

    for (const rawValue of rawModels) {
        if (!rawValue || typeof rawValue !== 'object') continue;
        const raw = rawValue as RawProxyModelConfig;
        const model = stringValue(raw.model);
        if (!model) continue;

        const plan: PlanType = raw.plan === 'codingPlan' ? 'codingPlan' : 'agentPlan';
        const requestedId = stringValue(raw.id) || `${plan}-${model}`;
        const id = uniqueId(sanitizeId(requestedId), usedIds);
        usedIds.add(id);

        normalized.push({
            id,
            name: stringValue(raw.name) || `${model} (${planLabel(plan)})`,
            model,
            plan,
            family: stringValue(raw.family) || inferFamily(model),
            version: stringValue(raw.version) || 'custom',
            maxInputTokens: positiveInteger(raw.maxInputTokens, 262144),
            maxOutputTokens: positiveInteger(raw.maxOutputTokens, 32768),
            supportsVision: raw.supportsVision === true,
            supportsReasoning: raw.supportsReasoning === true,
            reasoningEfforts: normalizeReasoningEfforts(raw.reasoningEfforts),
            enabled: raw.enabled !== false,
        });
    }

    return normalized.length > 0
        ? normalized
        : fallback.map((model) => ({ ...model }));
}

export function planLabel(plan: PlanType): string {
    return plan === 'codingPlan' ? 'Coding Plan' : 'Agent Plan';
}

export function resolveBaseUrl(
    plan: PlanType,
    agentPlanBaseUrl: string,
    codingPlanBaseUrl: string
): string {
    return plan === 'codingPlan' ? codingPlanBaseUrl : agentPlanBaseUrl;
}

export function usesVisionProxy(model: ProxyModelConfig): boolean {
    return !model.supportsVision;
}

function stringValue(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function positiveInteger(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? Math.floor(value)
        : fallback;
}

function normalizeReasoningEfforts(value: unknown): ReasoningEffort[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const valid = new Set<ReasoningEffort>(['minimal', 'low', 'medium', 'high', 'max']);
    const normalized = value.filter(
        (effort): effort is ReasoningEffort => typeof effort === 'string' && valid.has(effort as ReasoningEffort)
    );
    return normalized.length > 0 ? [...new Set(normalized)] : undefined;
}

function sanitizeId(value: string): string {
    const sanitized = value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return sanitized || 'ark-model';
}

function uniqueId(baseId: string, usedIds: Set<string>): string {
    if (!usedIds.has(baseId)) return baseId;
    let suffix = 2;
    while (usedIds.has(`${baseId}-${suffix}`)) suffix++;
    return `${baseId}-${suffix}`;
}

function inferFamily(model: string): string {
    const normalized = model.toLowerCase();
    if (normalized.includes('doubao')) return 'doubao';
    if (normalized.includes('glm')) return 'glm';
    if (normalized.includes('kimi')) return 'kimi';
    if (normalized.includes('deepseek')) return 'deepseek';
    if (normalized.includes('minimax')) return 'minimax';
    if (normalized.includes('ark-code')) return 'ark-code';
    return 'ark';
}
