import * as vscode from 'vscode';
import { getConfig, getApiKey, ProxyConfig, ReasoningEffort } from './config';
import {
    planLabel,
    ProxyModelConfig,
    DEFAULT_REASONING_EFFORTS,
    resolveBaseUrl,
    usesVisionProxy,
} from './models';
import {
    describeImages,
    streamResponses,
    ResponseInputItem,
    ResponseTool,
    InputTextPart,
    InputImagePart,
    OutputTextPart,
} from './api';

/** 模型信息刷新事件，切换 reasoning effort 后触发 */
let _onDidChangeEmitter = new vscode.EventEmitter<void>();

/** 日志输出渠道 */
let logChannel: vscode.OutputChannel | undefined;
function getLog(): vscode.OutputChannel {
    if (!logChannel) {
        logChannel = vscode.window.createOutputChannel('Vision Proxy');
    }
    return logChannel;
}
function log(msg: string): void {
    getLog().appendLine(`[${new Date().toISOString()}] ${msg}`);
}

interface ImageAttachment {
    data: Buffer;
    mimeType: string;
}

/** Volcengine Ark Responses API accepts at most this many top-level input items. */
export const MAX_RESPONSES_INPUT_ITEMS = 1000;

export interface LimitedResponsesInput {
    inputItems: ResponseInputItem[];
    droppedItems: number;
}

/**
 * Keep the newest input history within Ark's hard limit. Function calls and
 * their outputs are treated as an atomic group so truncation never creates an
 * orphaned function_call_output at the cutoff boundary.
 */
export function limitResponsesInputItems(
    inputItems: readonly ResponseInputItem[],
    maxItems: number = MAX_RESPONSES_INPUT_ITEMS
): LimitedResponsesInput {
    const limit = Math.max(1, Math.floor(maxItems));
    if (inputItems.length <= limit) {
        return { inputItems: [...inputItems], droppedItems: 0 };
    }

    const callIndices = new Map<string, number[]>();
    const outputIndices = new Map<string, number[]>();
    for (let index = 0; index < inputItems.length; index++) {
        const item = inputItems[index];
        if (item.type === 'function_call') {
            const indices = callIndices.get(item.call_id) ?? [];
            indices.push(index);
            callIndices.set(item.call_id, indices);
        } else if (item.type === 'function_call_output') {
            const indices = outputIndices.get(item.call_id) ?? [];
            indices.push(index);
            outputIndices.set(item.call_id, indices);
        }
    }

    const dependencyGroupByIndex = new Map<number, readonly number[]>();
    for (const [callId, calls] of callIndices) {
        const outputs = outputIndices.get(callId);
        if (!outputs?.length) continue;
        const group = [...calls, ...outputs].sort((a, b) => a - b);
        for (const index of group) {
            dependencyGroupByIndex.set(index, group);
        }
    }

    const retainedIndices = new Set<number>();
    for (let index = inputItems.length - 1; index >= 0; index--) {
        if (retainedIndices.has(index)) continue;
        const group = dependencyGroupByIndex.get(index) ?? [index];
        const newIndices = group.filter((groupIndex) => !retainedIndices.has(groupIndex));
        if (retainedIndices.size + newIndices.length > limit) break;
        for (const groupIndex of newIndices) retainedIndices.add(groupIndex);
    }

    const limitedItems = inputItems.filter((_item, index) => retainedIndices.has(index));
    return {
        inputItems: limitedItems,
        droppedItems: inputItems.length - limitedItems.length,
    };
}

/**
 * 把 VS Code LanguageModelChatRequestMessage[] 转换为 Responses API 的
 * ResponseInputItem[]，同时提取所有图片附件。
 */
export async function convertMessagesToResponsesInput(
    messages: readonly vscode.LanguageModelChatRequestMessage[],
    selectedModel: ProxyModelConfig,
    config: ProxyConfig,
    visionApiKey: string | undefined,
    token: vscode.CancellationToken
): Promise<{ inputItems: ResponseInputItem[]; imageDescription: string | undefined }> {
    const allImages: ImageAttachment[] = [];
    const inputItems: ResponseInputItem[] = [];

    for (const msg of messages) {
        const isAssistant = msg.role === vscode.LanguageModelChatMessageRole.Assistant;
        const textParts: string[] = [];
        const imageParts: ImageAttachment[] = [];
        const toolCalls: { callId: string; name: string; input: object }[] = [];
        let toolResult: {
            callId: string;
            content: string;
            images: ImageAttachment[];
        } | undefined;

        for (const part of msg.content) {
            if (part instanceof vscode.LanguageModelTextPart) {
                textParts.push(part.value);
            } else if (part instanceof vscode.LanguageModelDataPart) {
                const mimeType = part.mimeType ?? 'application/octet-stream';
                if (mimeType.startsWith('image/')) {
                    imageParts.push({
                        data: Buffer.from(part.data),
                        mimeType,
                    });
                }
            } else if (part instanceof vscode.LanguageModelToolCallPart) {
                toolCalls.push({
                    callId: part.callId,
                    name: part.name,
                    input: part.input ?? {},
                });
            } else if (part instanceof vscode.LanguageModelToolResultPart) {
                // Tool result 可能包含图片（如截图工具），需要提取图片走视觉代理
                let toolTextContent = '';
                const toolImages: ImageAttachment[] = [];
                const content = part.content as unknown;
                if (typeof content === 'string') {
                    toolTextContent = content;
                } else if (Array.isArray(content)) {
                    for (const c of content) {
                        if (c instanceof vscode.LanguageModelTextPart) {
                            toolTextContent += c.value;
                        } else if (c instanceof vscode.LanguageModelDataPart) {
                            const mime = c.mimeType ?? 'application/octet-stream';
                            if (mime.startsWith('image/')) {
                                toolImages.push({
                                    data: Buffer.from(c.data),
                                    mimeType: mime,
                                });
                            }
                        }
                    }
                } else {
                    toolTextContent = JSON.stringify(content);
                }
                if (usesVisionProxy(selectedModel)) {
                    allImages.push(...toolImages);
                }
                // 纯文本模型先插入占位符；多模态模型会在工具结果后直接接收图片。
                if (toolImages.length > 0 && usesVisionProxy(selectedModel)) {
                    const placeholder = `\n[Tool result contains ${toolImages.length} image(s), vision description will be appended]`;
                    toolResult = {
                        callId: part.callId,
                        content: toolTextContent + placeholder,
                        images: toolImages,
                    };
                } else {
                    toolResult = {
                        callId: part.callId,
                        content: toolTextContent,
                        images: toolImages,
                    };
                }
            }
        }

        if (usesVisionProxy(selectedModel)) {
            allImages.push(...imageParts);
        }

        // --- Tool result -> function_call_output ---
        if (toolResult) {
            inputItems.push({
                type: 'function_call_output',
                call_id: toolResult.callId,
                output: toolResult.content,
            });
            if (selectedModel.supportsVision && toolResult.images.length > 0) {
                inputItems.push({
                    type: 'message',
                    role: 'user',
                    content: [
                        {
                            type: 'input_text',
                            text: `以下是工具 ${toolResult.callId} 返回的 ${toolResult.images.length} 张图片：`,
                        },
                        ...toolResult.images.map(toInputImagePart),
                    ],
                });
            }
            continue;
        }

        // --- Assistant message ---
        if (isAssistant) {
            // If there's text, emit a message item
            const text = textParts.join('\n');
            if (text.length > 0) {
                inputItems.push({
                    type: 'message',
                    role: 'assistant',
                    content: [{ type: 'output_text', text } as OutputTextPart],
                });
            }
            // Emit function_call items for each tool call
            for (const tc of toolCalls) {
                inputItems.push({
                    type: 'function_call',
                    call_id: tc.callId,
                    name: tc.name,
                    arguments: JSON.stringify(tc.input),
                });
            }
            continue;
        }

        // --- User message (may contain images) ---
        // 多模态模型直接接收图片；纯文本模型只接收占位符和后续视觉描述。
        const role = 'user' as 'user';
        if (imageParts.length > 0) {
            const textContent = textParts.join('\n');
            if (selectedModel.supportsVision) {
                const content: (InputTextPart | InputImagePart)[] = [];
                if (textContent.length > 0) {
                    content.push({ type: 'input_text', text: textContent });
                }
                content.push(...imageParts.map(toInputImagePart));
                inputItems.push({ type: 'message', role, content });
            } else {
                const placeholder = `[此消息包含 ${imageParts.length} 张图片，视觉描述见下方]`;
                const combined = textContent.length > 0
                    ? `${textContent}\n${placeholder}`
                    : placeholder;
                inputItems.push({
                    type: 'message',
                    role,
                    content: [{ type: 'input_text', text: combined }],
                });
            }
        } else if (textParts.length > 0) {
            inputItems.push({
                type: 'message',
                role,
                content: [{ type: 'input_text', text: textParts.join('\n') }],
            });
        }
    }

    // 如果有图片，先调视觉模型描述，再把描述追加到最后一条用户消息
    let imageDescription: string | undefined;
    if (allImages.length > 0) {
        try {
            if (!visionApiKey) {
                throw new Error(
                    `未配置 ${planLabel(config.visionModelPlan)} API Key，无法调用视觉代理模型`
                );
            }
            imageDescription = await describeImages(
                resolveBaseUrl(
                    config.visionModelPlan,
                    config.agentPlanBaseUrl,
                    config.codingPlanBaseUrl
                ),
                visionApiKey,
                config.visionModel,
                allImages,
                config.visionPrompt,
                config.visionReasoningEffort,
                {
                    token,
                    requestTimeoutMs: config.requestTimeoutMs,
                    maxRetries: config.maxRetries,
                    onRetry: (info) => log(
                        `[vision retry] attempt ${info.failedAttempt}/${info.maxAttempts} failed: ` +
                        `${info.error.message}; retrying attempt ${info.nextAttempt} in ${info.delayMs}ms`
                    ),
                }
            );
        } catch (e) {
            imageDescription = `[Image Description unavailable: ${(e as Error).message}]`;
        }

        if (imageDescription) {
            const descBlock = `\n\n[Image Description: ${imageDescription}]\n`;
            // 找最后一个包含图片占位符的 input item（可能是 user message 或 function_call_output）
            // 优先追加到最后一条 user message，如果没有则追加到含图片的 tool result
            let appended = false;
            for (let i = inputItems.length - 1; i >= 0; i--) {
                const item = inputItems[i];
                if (item.type === 'message' && item.role === 'user') {
                    const content = item.content as (InputTextPart | InputImagePart)[];
                    let lastTextIdx = -1;
                    for (let j = content.length - 1; j >= 0; j--) {
                        if (content[j].type === 'input_text') {
                            lastTextIdx = j;
                            break;
                        }
                    }
                    if (lastTextIdx >= 0) {
                        content[lastTextIdx] = {
                            type: 'input_text',
                            text: (content[lastTextIdx] as InputTextPart).text + descBlock,
                        };
                    } else {
                        content.push({ type: 'input_text', text: descBlock });
                    }
                    appended = true;
                    break;
                }
            }
            // 如果没有 user message（纯 tool result 场景），追加到最后一个 function_call_output
            if (!appended) {
                for (let i = inputItems.length - 1; i >= 0; i--) {
                    const item = inputItems[i];
                    if (item.type === 'function_call_output') {
                        item.output += descBlock;
                        break;
                    }
                }
            }
        }
    }

    return { inputItems, imageDescription };
}

function toInputImagePart(image: ImageAttachment): InputImagePart {
    return {
        type: 'input_image',
        image_url: `data:${image.mimeType};base64,${image.data.toString('base64')}`,
    };
}

export class VisionProxyChatProvider implements vscode.LanguageModelChatProvider {
    readonly onDidChangeLanguageModelChatInformation = _onDidChangeEmitter.event;

    constructor(private context: vscode.ExtensionContext) {}

    async provideLanguageModelChatResponse(
        model: vscode.LanguageModelChatInformation,
        messages: readonly vscode.LanguageModelChatRequestMessage[],
        options: vscode.ProvideLanguageModelChatResponseOptions,
        progress: vscode.Progress<vscode.LanguageModelResponsePart>,
        token: vscode.CancellationToken
    ): Promise<void> {
        const config = getConfig();
        const selectedModel = config.models.find(
            (configuredModel) => configuredModel.id === model.id && configuredModel.enabled
        );
        if (!selectedModel) {
            progress.report(new vscode.LanguageModelTextPart(
                `[Vision Proxy] 找不到模型配置 "${model.id}"。请检查 vsionproxy.models 后重新选择模型。`
            ));
            return;
        }

        const apiKey = await getApiKey(this.context, selectedModel.plan);
        if (!apiKey) {
            progress.report(new vscode.LanguageModelTextPart(
                `[Vision Proxy] 未配置 ${planLabel(selectedModel.plan)} API Key。` +
                '请运行命令 "Vision Proxy: Set Plan API Key" 完成设置。'
            ));
            return;
        }
        const baseUrl = resolveBaseUrl(
            selectedModel.plan,
            config.agentPlanBaseUrl,
            config.codingPlanBaseUrl
        );

        // 从 modelConfiguration (Copilot UI 选择) 或 modelOptions 读取 reasoning effort
        // DeepSeek 扩展使用 modelConfiguration，回退到配置项
        const modelCfg = (options as any).modelConfiguration as { reasoningEffort?: string } | undefined;
        const modelOpts = options.modelOptions ?? {};
        const effortFromUI = modelCfg?.reasoningEffort ?? modelOpts.reasoningEffort;
        const supportedReasoningEfforts = selectedModel.reasoningEfforts ?? DEFAULT_REASONING_EFFORTS;
        const requestedEffort = isReasoningEffort(effortFromUI)
            ? effortFromUI
            : config.reasoningEffort;
        const reasoningEffort: ReasoningEffort = supportedReasoningEfforts.includes(requestedEffort)
            ? requestedEffort
            : supportedReasoningEfforts.includes('high')
                ? 'high'
                : supportedReasoningEfforts[0];

        log(
            `provideLanguageModelChatResponse: selected=${selectedModel.id}, ` +
            `model=${selectedModel.model}, plan=${selectedModel.plan}, ` +
            `nativeVision=${selectedModel.supportsVision}, messages=${messages.length}, ` +
            `${options.tools?.length ?? 0} tools, toolMode=${options.toolMode}, ` +
            `reasoningEffort=${selectedModel.supportsReasoning ? reasoningEffort : 'disabled'}, ` +
            `modelOptions=${JSON.stringify(modelOpts)}`
        );

        // 转换消息并处理图片
        const visionApiKey = selectedModel.supportsVision
            ? undefined
            : await getApiKey(this.context, config.visionModelPlan);
        const converted = await convertMessagesToResponsesInput(
            messages,
            selectedModel,
            config,
            visionApiKey,
            token
        );
        const { inputItems, droppedItems } = limitResponsesInputItems(converted.inputItems);

        if (token.isCancellationRequested) return;

        log(`Converted to ${inputItems.length} responses input items`);
        if (droppedItems > 0) {
            log(
                `Input history exceeded Ark's ${MAX_RESPONSES_INPUT_ITEMS}-item limit; ` +
                `dropped ${droppedItems} oldest item(s)`
            );
        }

        // 转换工具定义（Responses API 格式：flat，不嵌套在 function 下）
        // parameters 必须是有效对象，undefined 会导致 400 错误
        const tools: ResponseTool[] | undefined = options.tools?.map(t => ({
            type: 'function' as const,
            name: t.name,
            description: t.description,
            parameters: (t.inputSchema && Object.keys(t.inputSchema).length > 0)
                ? t.inputSchema as object
                : { type: 'object', properties: {} },
        }));

        const toolChoice: 'auto' | 'required' | undefined =
            options.toolMode === vscode.LanguageModelChatToolMode.Required
                ? 'required'
                : 'auto';

        log(
            `Calling model=${selectedModel.model}, plan=${planLabel(selectedModel.plan)}, ` +
            `baseUrl=${baseUrl}, inputItems=${inputItems.length}, ` +
            `tools=${tools?.length ?? 0}, timeoutMs=${config.requestTimeoutMs}, ` +
            `maxRetries=${config.maxRetries}`
        );

        // 流式调用纯文本模型（Responses API）
        try {
            await streamResponses(
                baseUrl,
                apiKey,
                selectedModel.model,
                inputItems,
                {
                    onText: (delta) => {
                        if (!token.isCancellationRequested) {
                            progress.report(new vscode.LanguageModelTextPart(delta));
                        }
                    },
                    onToolCall: (tc) => {
                        if (token.isCancellationRequested) return;
                        let input: object = {};
                        try {
                            input = tc.arguments ? JSON.parse(tc.arguments) : {};
                        } catch {
                            input = {};
                        }
                        progress.report(new vscode.LanguageModelToolCallPart(tc.id, tc.name, input));
                    },
                    onReasoning: (delta) => {
                        // 推理摘要仅记录到日志，不发送给用户
                        log(`[reasoning] ${delta}`);
                    },
                    onUsage: (usage) => {
                        // 参考 DeepSeek V4 的做法，通过 LanguageModelDataPart + MIME 'usage'
                        // 将 token 用量传回给 Copilot Chat，让上下文窗口显示正确用量
                        try {
                            const data = {
                                prompt_tokens: usage.prompt_tokens,
                                completion_tokens: usage.completion_tokens,
                                total_tokens: usage.total_tokens,
                                prompt_tokens_details: {
                                    cached_tokens: usage.cached_tokens ?? 0,
                                },
                            };
                            progress.report(new vscode.LanguageModelDataPart(
                                new TextEncoder().encode(JSON.stringify(data)),
                                'usage'
                            ));
                            log(`[usage] prompt=${usage.prompt_tokens} completion=${usage.completion_tokens} total=${usage.total_tokens}`);
                        } catch (e) {
                            log(`[usage] Failed to report: ${(e as Error).message}`);
                        }
                    },
                },
                {
                    token,
                    maxOutputTokens: selectedModel.maxOutputTokens,
                    tools,
                    toolChoice,
                    reasoningEffort: selectedModel.supportsReasoning
                        ? reasoningEffort
                        : undefined,
                    requestTimeoutMs: config.requestTimeoutMs,
                    maxRetries: config.maxRetries,
                    onRetry: (info) => log(
                        `[text retry] attempt ${info.failedAttempt}/${info.maxAttempts} failed: ` +
                        `${info.error.message}; retrying attempt ${info.nextAttempt} in ${info.delayMs}ms`
                    ),
                }
            );
        } catch (e) {
            const msg = (e as Error).message;
            log(`Error: ${msg}`);
            progress.report(new vscode.LanguageModelTextPart(`\n\n[Vision Proxy Error] ${msg}`));
        }
    }

    async provideTokenCount(
        _model: vscode.LanguageModelChatInformation,
        _text: string | vscode.LanguageModelChatRequestMessage,
        _token: vscode.CancellationToken
    ): Promise<number> {
        // 参考 DeepSeek V4 的做法，正确处理字符串和消息对象
        if (typeof _text === 'string') {
            return Math.max(1, Math.ceil(_text.length / 4));
        }
        // 处理 LanguageModelChatRequestMessage
        if (!_text?.content || !Array.isArray(_text.content)) {
            return 1;
        }
        let totalChars = 0;
        for (const part of _text.content) {
            if (part instanceof vscode.LanguageModelTextPart) {
                totalChars += part.value.length;
            } else if (part instanceof vscode.LanguageModelToolCallPart) {
                totalChars += part.callId.length + part.name.length;
                try {
                    totalChars += JSON.stringify(part.input ?? {}).length;
                } catch {
                    totalChars += 2;
                }
            } else if (part instanceof vscode.LanguageModelToolResultPart) {
                totalChars += part.callId.length;
                const content = part.content as unknown;
                if (Array.isArray(content)) {
                    for (const item of content) {
                        if (item instanceof vscode.LanguageModelTextPart) {
                            totalChars += item.value.length;
                        }
                    }
                } else if (typeof content === 'string') {
                    totalChars += content.length;
                }
            } else if (part instanceof vscode.LanguageModelDataPart) {
                // 图片等数据：用固定估算值，不按字节算（图片会被视觉模型转成文字）
                const mime = part.mimeType ?? '';
                if (mime.startsWith('image/')) {
                    totalChars += 1020;
                } else {
                    totalChars += Math.min(part.data?.byteLength ?? 0, 10000);
                }
            }
        }
        return Math.max(1, Math.ceil(totalChars / 4));
    }

    async provideLanguageModelChatInformation(
        _options: vscode.PrepareLanguageModelChatModelOptions,
        _token: vscode.CancellationToken
    ): Promise<vscode.LanguageModelChatInformation[]> {
        const config = getConfig();
        const [agentPlanApiKey, codingPlanApiKey] = await Promise.all([
            getApiKey(this.context, 'agentPlan'),
            getApiKey(this.context, 'codingPlan'),
        ]);
        const configuredPlans = new Set([
            ...(agentPlanApiKey ? ['agentPlan' as const] : []),
            ...(codingPlanApiKey ? ['codingPlan' as const] : []),
        ]);

        return config.models
            .filter((configuredModel) =>
                configuredModel.enabled && configuredPlans.has(configuredModel.plan)
            )
            .map((configuredModel) => {
                const visionDetail = configuredModel.supportsVision
                    ? '原生多模态'
                    : `图片经 ${config.visionModel} 视觉代理`;
                const information: any = {
                    id: configuredModel.id,
                    name: configuredModel.name,
                    family: configuredModel.family,
                    version: configuredModel.version,
                    detail: `${planLabel(configuredModel.plan)} · ${visionDetail}`,
                    maxInputTokens: configuredModel.maxInputTokens,
                    maxOutputTokens: configuredModel.maxOutputTokens,
                    capabilities: {
                        imageInput: true,
                        toolCalling: true,
                        agentMode: true,
                    } as vscode.LanguageModelChatCapabilities,
                    isBYOK: true,
                    isUserSelectable: true,
                };

                if (configuredModel.supportsReasoning) {
                    const reasoningEfforts = configuredModel.reasoningEfforts ?? DEFAULT_REASONING_EFFORTS;
                    const defaultEffort = reasoningEfforts.includes(config.reasoningEffort)
                        ? config.reasoningEffort
                        : reasoningEfforts.includes('high')
                            ? 'high'
                            : reasoningEfforts[0];
                    information.supportsReasoningEffort = reasoningEfforts;
                    information.reasoningEffortFormat = 'responses';
                    information.configurationSchema = {
                        properties: {
                            reasoningEffort: {
                                type: 'string',
                                title: '推理强度',
                                enum: reasoningEfforts,
                                enumItemLabels: reasoningEfforts.map(reasoningEffortLabel),
                                enumDescriptions: reasoningEfforts.map(reasoningEffortDescription),
                                default: defaultEffort,
                                group: 'navigation',
                            },
                        },
                    };
                }

                return information as vscode.LanguageModelChatInformation;
            });
    }
}

function isReasoningEffort(value: unknown): value is ReasoningEffort {
    return value === 'minimal' || value === 'low' || value === 'medium' ||
        value === 'high' || value === 'max';
}

function reasoningEffortLabel(effort: ReasoningEffort): string {
    return effort.charAt(0).toUpperCase() + effort.slice(1);
}

function reasoningEffortDescription(effort: ReasoningEffort): string {
    switch (effort) {
        case 'minimal': return '最少推理，速度最快';
        case 'low': return '轻度推理，速度较快';
        case 'medium': return '平衡推理深度和速度';
        case 'high': return '增强推理，质量优先';
        case 'max': return '最深度推理，适合复杂任务';
    }
}

/** 触发模型列表刷新（reasoning effort 切换后调用） */
export function refreshModelInfo(): void {
    _onDidChangeEmitter.fire();
}
