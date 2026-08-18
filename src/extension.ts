import * as vscode from 'vscode';
import { VisionProxyChatProvider, refreshModelInfo } from './provider';
import {
    CONFIG_SECTION,
    clearApiKey,
    getApiKey,
    getConfig,
    setApiKey,
} from './config';
import { planLabel, PlanType } from './models';

export function activate(context: vscode.ExtensionContext) {
    const provider = new VisionProxyChatProvider(context);

    context.subscriptions.push(
        vscode.lm.registerLanguageModelChatProvider('vsionproxy', provider)
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('vsionproxy.setApiKey', async () => {
            const plan = await pickPlan('选择要配置 API Key 的套餐');
            if (!plan) return;
            const input = await vscode.window.showInputBox({
                prompt: `请输入火山方舟 ${planLabel(plan)} API Key`,
                password: true,
                placeHolder: 'ark-xxxxxxxx...',
                ignoreFocusOut: true,
            });
            if (input === undefined) return;
            if (input.trim().length === 0) {
                vscode.window.showWarningMessage('API Key 不能为空');
                return;
            }
            await setApiKey(context, plan, input);
            refreshModelInfo();
            vscode.window.showInformationMessage(
                `Vision Proxy: ${planLabel(plan)} API Key 已保存到 SecretStorage`
            );
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('vsionproxy.clearApiKey', async () => {
            const plan = await pickPlan('选择要清除 API Key 的套餐');
            if (!plan) return;
            await clearApiKey(context, plan);
            refreshModelInfo();
            vscode.window.showInformationMessage(
                `Vision Proxy: ${planLabel(plan)} API Key 已清除`
            );
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('vsionproxy.showStatus', async () => {
            const config = getConfig();
            const [agentPlanApiKey, codingPlanApiKey] = await Promise.all([
                getApiKey(context, 'agentPlan'),
                getApiKey(context, 'codingPlan'),
            ]);
            const enabledModels = config.models.filter((model) => model.enabled);
            const visibleModels = enabledModels.filter((model) =>
                model.plan === 'agentPlan' ? agentPlanApiKey : codingPlanApiKey
            );
            const lines = [
                'Vision Proxy 状态',
                `  Agent Plan API Key: ${agentPlanApiKey ? '已配置' : '未配置'}`,
                `  Agent Plan Base URL: ${config.agentPlanBaseUrl}`,
                `  Coding Plan API Key: ${codingPlanApiKey ? '已配置' : '未配置'}`,
                `  Coding Plan Base URL: ${config.codingPlanBaseUrl}`,
                `  视觉代理模型: ${config.visionModel} (${planLabel(config.visionModelPlan)})`,
                `  当前可见模型: ${visibleModels.length} / 已启用配置: ${enabledModels.length}`,
                ...visibleModels.map((model) =>
                    `    - ${model.name}: ${model.model} / ${planLabel(model.plan)} / ` +
                    (model.supportsVision ? '原生多模态' : '视觉代理')
                ),
                `  无数据超时: ${Math.ceil(config.requestTimeoutMs / 1000)} 秒`,
                `  瞬时错误重试: ${config.maxRetries} 次`,
                '',
                '可在设置中编辑 vsionproxy.models，保存后模型选择器会自动刷新。',
            ];
            const output = vscode.window.createOutputChannel('Vision Proxy');
            output.show(true);
            output.appendLine(lines.join('\n'));
        })
    );

    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration(CONFIG_SECTION)) {
                refreshModelInfo();
            }
        })
    );
}

async function pickPlan(placeHolder: string): Promise<PlanType | undefined> {
    const selected = await vscode.window.showQuickPick([
        {
            label: 'Agent Plan',
            description: 'https://ark.cn-beijing.volces.com/api/plan/v3',
            plan: 'agentPlan' as const,
        },
        {
            label: 'Coding Plan',
            description: 'https://ark.cn-beijing.volces.com/api/coding/v3',
            plan: 'codingPlan' as const,
        },
    ], { placeHolder, ignoreFocusOut: true });
    return selected?.plan;
}

export function deactivate() {}
