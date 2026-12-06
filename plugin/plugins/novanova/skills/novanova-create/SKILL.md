---
name: novanova-create
description: Generate AI images and videos using NovaNova Studio MCP tools, manage reference consistency, and track async generation tasks. Use when the user asks to create images, videos, product shots, storyboards, or promotional clips with NovaNova.
---

# NovaNova Studio Creation Workflow

Follow this workflow whenever creating images or videos through the `novanova` MCP server.

## 1. Discover Models & Check Balance First
- Always call `list_models` before submitting a generation task. Never guess or hardcode model IDs, resolutions, or aspect ratios.
- Inspect `imageBillingConfiguration` / `videoBillingConfiguration` / `videoGenerationConstraints` returned by `list_models` to pick valid `resolution`, `aspectRatio`, and `duration` values.
- When planning multi-shot or batch generations, call `get_account_status` first to confirm credit balance.

## 2. Maintain Visual & Character Consistency
- If the user wants consistent characters, scenes, or styles across multiple shots:
  1. Call `list_references` (e.g. `libraryType: "character"` or `"scene"`) to check existing gallery assets, OR
  2. Call `generate_image` first to create a clean character/keyframe reference image, wait for completion, and pass its output URL in `referenceUrls` for subsequent `generate_image` or `generate_video` calls.

## 3. Choose the Right Video Mode
- No reference image -> `videoGenerationMode: "text-to-video"`
- One starting/reference image -> `videoGenerationMode: "image-to-video"`
- Start and end keyframes -> `videoGenerationMode: "first-last-frame-to-video"` with exactly 2 URLs in `referenceUrls` (first frame, then last frame)
- Multi-reference ingredients -> `videoGenerationMode: "reference-to-video"`

## 4. Handle Async Tasks Properly
- `generate_image` and `generate_video` return a `taskId` immediately.
- Call `get_task_status` with `waitSeconds: 15` to wait for completion.
- If the returned `status` is still `pending` or `running`, call `get_task_status` again with `waitSeconds: 15` until it reaches `success`, `failed`, or `canceled`.
- For `failed` tasks, inspect `errorMessage`, adjust parameters or model if needed, and report clearly to the user.

## 5. Present Outputs Clearly
- On `success`, extract the generated media URL(s) from `resultData` and present them directly to the user along with `taskId` and model used.
- Remind the user they can open NovaNova Studio web workspace (or Canvas) to further edit or upscale the generated assets.
