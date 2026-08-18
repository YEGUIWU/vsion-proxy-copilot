# Change Log

## [0.1.4] - 2026-08-17

### Added
- Add GLM 5.3 and the stable DeepSeek V4 Flash to Agent Plan and Coding Plan defaults
- Support model-specific reasoning levels, including the new `max` effort

### Changed
- Configure GLM 5.3 for 1M input / 128K output and DeepSeek V4 Flash for 1M input / 384K output
- Route images for both new text-only models through the configured vision proxy

## [0.1.3] - 2026-07-20

### Added
- Add Kimi K3 as a default Agent Plan model with native multimodal input, reasoning support, and a 1,000,000-token context window

## [0.1.2] - 2026-07-16

### Fixed
- Limit Responses API input history to Volcengine Ark's maximum of 1000 items
- Preserve function-call/output pairs when trimming old conversation history

## [0.1.1] - 2026-07-16

### Added
- Add default routes for Doubao Seed 2.0 Pro, GLM 5.2, and DeepSeek V4 Pro on both subscription plans
- Add Doubao Seed Evolving as a native-multimodal Agent Plan model

### Changed
- Only advertise a plan's models after that plan's API key is configured
- Refresh the Copilot model picker immediately after setting or clearing a plan key

## [0.1.0] - 2026-07-16

### Added
- Advertise multiple user-configurable Ark models in the Copilot model picker
- Route each model independently through Agent Plan or Coding Plan
- Store Agent Plan and Coding Plan API keys separately in SecretStorage
- Send images directly to models configured with native multimodal support
- Use the configured vision proxy only for models without native image input
- Refresh the model picker immediately after configuration changes

### Changed
- Split the legacy Base URL into Agent Plan and Coding Plan settings
- Make reasoning effort and token limits configurable per model
- Keep legacy single-model settings as migration fallbacks

## [0.0.9] - 2026-07-15

### Fixed
- Retry transient upstream failures (HTTP 429/5xx, timeouts, and connection resets) with exponential backoff
- Abort stalled upstream requests after a configurable idle timeout instead of waiting for the provider's 30-minute failure
- Preserve the upstream error code and request ID in diagnostics
- Avoid retrying after text or a tool call has already been delivered, preventing duplicate output

## [0.0.8] - 2026-07-10

### Added
- Extract images from tool results (e.g. screenshots from MCP tools) and process them through the vision proxy
- Image descriptions are appended to the correct location (user message or tool output) based on context
- Improved `provideTokenCount` implementation - properly handles all content part types
- Token usage reporting via `LanguageModelDataPart` with MIME `usage` for context window display

### Fixed
- Tool results containing images no longer cause "Model only support text input" errors
- Context window usage indicator now shows correct token counts

## [0.0.7] - 2026-07-10

## [0.0.5] - 2026-07-10

### Added
- Reasoning effort selector now appears natively in Copilot Chat input toolbar via `configurationSchema`
- Supports `minimal` / `low` / `medium` / `high` reasoning effort levels

### Removed
- Status bar item (`GLM: medium`) - reasoning effort is now controlled via the native Copilot Chat toolbar
- Model name no longer shows effort level suffix (e.g. `GLM 5.2` instead of `GLM 5.2 (High)`)

## [0.0.4] - 2026-07-10

### Added
- Status bar item showing current reasoning effort, click to switch
- Command "Vision Proxy: Set Reasoning Effort" with QuickPick for minimal/low/medium/high
- Model name in picker dynamically shows current effort (e.g. "GLM 5.2 (High)")
- Model list refreshes automatically when effort is changed

## [0.0.3] - 2026-07-10

### Added
- Reasoning effort can now be adjusted directly from the Copilot Chat model picker
- Reads `reasoningEffort` from `modelOptions` passed by VS Code UI, falls back to config setting

## [0.0.2] - 2026-07-10

### Fixed
- Improved configuration descriptions (removed misleading "advertised" wording)
- Updated base URL description to reflect Responses API

## [0.0.1] - 2026-07-10

### Initial Release

- Vision proxy for Copilot Chat: describes images with a vision model (doubao-seed-2.0-pro) before forwarding to a text-only model (GLM 5.2)
- Uses the OpenAI Responses API (`/responses` endpoint)
- Adjustable reasoning effort (`minimal` / `low` / `medium` / `high`) for both text and vision models
- Full tool-calling support for Copilot agent mode (function calls and outputs)
- Streaming responses with SSE event handling
- Image description via non-streaming vision model call
- API key stored securely in VS Code SecretStorage
