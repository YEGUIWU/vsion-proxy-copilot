import * as vscode from 'vscode';
import {
    DEFAULT_AGENT_PLAN_BASE_URL,
    DEFAULT_CODING_PLAN_BASE_URL,
    DEFAULT_MODELS,
    normalizeModels,
    PlanType,
    ProxyModelConfig,
    ReasoningEffort,
} from './models';

export const CONFIG_SECTION = 'vsionproxy';
export const LEGACY_API_KEY_SECRET = 'vsionproxy.apiKey';
export const PLAN_API_KEY_SECRETS: Record<PlanType, string> = {
    agentPlan: 'vsionproxy.agentPlanApiKey',
    codingPlan: 'vsionproxy.codingPlanApiKey',
};

export type { ReasoningEffort } from './models';

export interface ProxyConfig {
    agentPlanBaseUrl: string;
    codingPlanBaseUrl: string;
    models: ProxyModelConfig[];
    visionModel: string;
    visionModelPlan: PlanType;
    visionPrompt: string;
    stream: boolean;
    reasoningEffort: ReasoningEffort;
    visionReasoningEffort: ReasoningEffort;
    requestTimeoutMs: number;
    maxRetries: number;
}

export function getConfig(): ProxyConfig {
    const cfg = vscode.workspace.getConfiguration(CONFIG_SECTION);
    const explicitAgentPlanBaseUrl = configuredValue<string>(cfg, 'agentPlanBaseUrl');
    const explicitCodingPlanBaseUrl = configuredValue<string>(cfg, 'codingPlanBaseUrl');
    const legacyBaseUrl = configuredValue<string>(cfg, 'baseUrl');
    const explicitModels = configuredValue<unknown[]>(cfg, 'models');

    let models = normalizeModels(
        explicitModels ?? cfg.get<unknown[]>('models', [...DEFAULT_MODELS])
    );

    // Preserve an explicitly configured pre-0.1 text model until the user
    // replaces it with vsionproxy.models.
    const legacyTextModel = configuredValue<string>(cfg, 'textModel')?.trim();
    if (explicitModels === undefined && legacyTextModel) {
        const legacyMaxInput = configuredValue<number>(cfg, 'maxInputTokens');
        const legacyMaxOutput = configuredValue<number>(cfg, 'maxOutputTokens');
        models = normalizeModels([
            {
                ...models[0],
                id: `${legacyTextModel}-agent-plan`,
                name: `${legacyTextModel} (Agent Plan)`,
                model: legacyTextModel,
                maxInputTokens: legacyMaxInput ?? models[0].maxInputTokens,
                maxOutputTokens: legacyMaxOutput ?? models[0].maxOutputTokens,
            },
            ...models.slice(1),
        ]);
    }

    return {
        // The old baseUrl pointed at Agent Plan, so keep it as a migration
        // fallback only when the new Agent Plan setting has not been set.
        agentPlanBaseUrl: normalizedUrl(
            explicitAgentPlanBaseUrl ?? legacyBaseUrl,
            DEFAULT_AGENT_PLAN_BASE_URL
        ),
        codingPlanBaseUrl: normalizedUrl(
            explicitCodingPlanBaseUrl,
            DEFAULT_CODING_PLAN_BASE_URL
        ),
        models,
        visionModel: cfg.get<string>('visionModel', 'doubao-seed-2.0-pro').trim(),
        visionModelPlan: cfg.get<PlanType>('visionModelPlan', 'agentPlan') === 'codingPlan'
            ? 'codingPlan'
            : 'agentPlan',
        visionPrompt: cfg.get<string>('visionPrompt', '请详细描述这张图片的所有可见内容。'),
        stream: cfg.get<boolean>('stream', true),
        reasoningEffort: cfg.get<ReasoningEffort>('reasoningEffort', 'high'),
        visionReasoningEffort: cfg.get<ReasoningEffort>('visionReasoningEffort', 'low'),
        requestTimeoutMs: Math.max(1000, cfg.get<number>('requestTimeoutSeconds', 300) * 1000),
        maxRetries: Math.max(0, Math.min(5, Math.floor(cfg.get<number>('maxRetries', 2)))),
    };
}

export async function getApiKey(
    context: vscode.ExtensionContext,
    plan: PlanType
): Promise<string | undefined> {
    const planSecret = await context.secrets.get(PLAN_API_KEY_SECRETS[plan]);
    if (planSecret?.trim()) return planSecret.trim();

    const cfg = vscode.workspace.getConfiguration(CONFIG_SECTION);
    const planSetting = cfg.get<string>(
        plan === 'agentPlan' ? 'agentPlanApiKey' : 'codingPlanApiKey',
        ''
    );
    if (planSetting.trim()) return planSetting.trim();

    // The pre-0.1 endpoint was Agent Plan. Do not silently reuse its key for
    // Coding Plan because the subscriptions can have different credentials.
    if (plan === 'agentPlan') {
        const legacySecret = await context.secrets.get(LEGACY_API_KEY_SECRET);
        if (legacySecret?.trim()) return legacySecret.trim();
        const legacySetting = cfg.get<string>('apiKey', '');
        return legacySetting.trim() || undefined;
    }
    return undefined;
}

export async function setApiKey(
    context: vscode.ExtensionContext,
    plan: PlanType,
    key: string
): Promise<void> {
    await context.secrets.store(PLAN_API_KEY_SECRETS[plan], key.trim());
    if (plan === 'agentPlan') {
        await context.secrets.delete(LEGACY_API_KEY_SECRET);
    }
}

export async function clearApiKey(
    context: vscode.ExtensionContext,
    plan: PlanType
): Promise<void> {
    await context.secrets.delete(PLAN_API_KEY_SECRETS[plan]);
    if (plan === 'agentPlan') {
        await context.secrets.delete(LEGACY_API_KEY_SECRET);
    }
}

function configuredValue<T>(
    cfg: vscode.WorkspaceConfiguration,
    key: string
): T | undefined {
    const inspected = cfg.inspect<T>(key);
    return inspected?.workspaceFolderValue ??
        inspected?.workspaceValue ??
        inspected?.globalValue;
}

function normalizedUrl(value: string | undefined, fallback: string): string {
    return value?.trim().replace(/\/$/, '') || fallback;
}
