import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const canvasPageSource = readFileSync(new URL("./canvas-client-page.tsx", import.meta.url), "utf8");
const canvasAgentOpsSource = readFileSync(new URL("../utils/canvas-agent-ops.ts", import.meta.url), "utf8");
const promptPanelSource = readFileSync(new URL("../components/canvas-node-prompt-panel.tsx", import.meta.url), "utf8");
const imageSettingsPopoverSource = readFileSync(new URL("../components/canvas-image-settings-popover.tsx", import.meta.url), "utf8");
const videoSettingsPopoverSource = readFileSync(new URL("../components/canvas-video-settings-popover.tsx", import.meta.url), "utf8");
const imageSettingsPanelSource = readFileSync(new URL("../../generation/components/image-settings-panel.tsx", import.meta.url), "utf8");
const videoSettingsPanelSource = readFileSync(new URL("../../generation/components/video-settings-panel.tsx", import.meta.url), "utf8");
const imageTaskProviderSource = readFileSync(new URL("../../../services/api/image-task-provider.ts", import.meta.url), "utf8");
const interactionSelectorLine = canvasPageSource.split("\n").find((line) => line.includes("PROMPT_PANEL_INTERACTION_IGNORE_SELECTOR")) || "";

test("画布提示面板将模型选择器 Portal 识别为内部交互", () => {
    assert.ok(interactionSelectorLine.includes('[data-slot="select-content"]'), "提示面板交互白名单缺少 Radix Select Portal 标识");
});

test("节点内部按下鼠标时不提前关闭提示面板", () => {
    assert.ok(interactionSelectorLine.includes(".react-flow__node"), "提示面板交互白名单缺少 React Flow 节点标识");
});

test("连线参考内容不会自动写入节点提示词", () => {
    assert.ok(!promptPanelSource.includes("buildInitialPrompt"), "节点提示面板仍会根据连线自动构建提示词");
    assert.ok(!promptPanelSource.includes("prevLabelsRef"), "节点提示面板仍保留连线标签自动同步状态");
    assert.ok(promptPanelSource.includes("onInsert={() => promptEditorRef.current?.insertAtCursor(reference.label)}"), "参考缩略图未保留点击后插入提示词功能");
});

test("节点提示词回显时隐藏引用标签反引号", () => {
    assert.ok(promptPanelSource.includes("stripPromptReferenceDelimiters(text, requiredLabels)"), "提示词编辑器仍会回显引用标签两侧的反引号");
    assert.ok(promptPanelSource.includes('new RegExp("`+("'), "引用标签反引号清理规则不完整");
});

test("节点提示词输入@时打开画布资产引用面板", () => {
    assert.ok(promptPanelSource.includes("onMentionInput"), "提示编辑器未监听@引用输入");
    assert.ok(promptPanelSource.includes("beforeCursor.match(/@([^\\s@]*)$/)"), "@引用输入未解析搜索关键词");
    assert.ok(promptPanelSource.includes("<MentionAssetMenu"), "@引用面板未渲染");
    assert.ok(promptPanelSource.includes("replaceTextRange(range.start, range.end, label)"), "资产选择未替换@查询并插入引用标签");
});

test("@引用面板定位在光标右上侧", () => {
    assert.ok(promptPanelSource.includes("caretRect"), "提示编辑器未暴露@光标位置");
    assert.ok(promptPanelSource.includes("translateY(calc(-100% - 0.5rem))"), "@引用面板未定位到光标上方");
    assert.ok(!promptPanelSource.includes("top-[8.75rem]"), "@引用面板仍使用固定的节点位置");
    assert.ok(promptPanelSource.includes('aria-label={translate("canvas.searchCanvasAssets")}'), "@引用面板缺少可输入的搜索框");
    assert.ok(promptPanelSource.includes("onQueryChange={(value) =>"), "@引用面板搜索关键词未同步");
});

test("@引用面板默认高亮首项并支持键盘上下导航与滚动定位", () => {
    assert.ok(promptPanelSource.includes("const orderedMentionCandidates = useMemo(() => groupMentionCandidates(filteredMentionCandidates).flatItems"), "未按展示分组顺序对齐键盘导航候选项");
    assert.ok(promptPanelSource.includes("const activeMentionIndex = Math.min(mentionHighlightedIndex, Math.max(0, orderedMentionCandidates.length - 1))"), "未钳制当前高亮索引");
    assert.ok(promptPanelSource.includes("const reference = orderedMentionCandidates[activeMentionIndex]"), "回车确认未按当前展示顺序和钳制索引选择资产");
    assert.ok(promptPanelSource.includes("style={{ background: highlighted ? theme.toolbar.itemHover : \"transparent\", color: theme.node.text }}"), "高亮项背景与面板同色（theme.node.fill === theme.node.panel），导致视觉上看不到默认选中");
    assert.ok(promptPanelSource.includes("aria-selected={highlighted}"), "选项 aria-selected 未反映当前高亮状态");
    assert.ok(promptPanelSource.includes("scrollIntoView({ block: \"nearest\" })"), "键盘上下切换时未自动滚动到高亮项");
    assert.ok(promptPanelSource.includes("if (!mentionMenuOpen || event.nativeEvent.isComposing) return false;"), "输入法组合态下未跳过@菜单按键拦截");
});

test("节点@引用选择建立画布连线且避免重复连接", () => {
    assert.ok(canvasPageSource.includes("connectMentionReference"), "画布未提供@引用连线处理");
    assert.ok(canvasPageSource.includes("normalizeCanvasConnection(sourceNodeId, targetNodeId"), "@引用未复用画布连线规范化逻辑");
    assert.ok(canvasPageSource.includes("connectionsRef.current.some((item) => item.source.nodeId === connection.source.nodeId && item.target.nodeId === connection.target.nodeId)"), "@引用未检查重复连线");
    assert.ok(canvasPageSource.includes('source: { ...normalizedConnection.source, portId: "right" }') && canvasPageSource.includes('target: { ...normalizedConnection.target, portId: "left" }'), "@引用连线未固定使用右侧输出点和左侧输入点");
    assert.ok(promptPanelSource.includes("onMentionSelect(reference)"), "资产选择未调用连线回调");
});

test("节点提示面板展示已持久化的生成参考图", () => {
    assert.ok(promptPanelSource.includes("buildNodeGenerationReferences(node)"), "提示面板未读取节点已保存的生成参考图");
    assert.ok(promptPanelSource.includes("canInsert: false"), "已保存的生成参考图不应作为连线标签写回提示词");
});

test("节点提示面板将参考内容显示在文本输入框上方", () => {
    const referenceContentIndex = promptPanelSource.indexOf('translate("canvas.referenceContent")');
    const promptEditorIndex = promptPanelSource.search(/<PromptEditor\s+ref=/);

    assert.ok(referenceContentIndex >= 0, "提示面板缺少参考内容区域");
    assert.ok(promptEditorIndex >= 0, "提示面板缺少文本输入框");
    assert.ok(referenceContentIndex < promptEditorIndex, "参考内容区域未移动到文本输入框上方");
    assert.ok(promptPanelSource.includes('className="mb-3 min-w-0 border-b pb-3"'), "参考内容区域未使用底部分隔布局");
});

test("节点参考内容按顺序显示序号并支持移除连线引用", () => {
    assert.ok(promptPanelSource.includes("index={index + 1}"), "参考内容未按展示顺序生成序号");
    assert.ok(promptPanelSource.includes('className="absolute right-1 top-1 grid size-4 place-items-center rounded-sm opacity-0'), "参考内容删除按钮未定位在卡片内侧右上角");
    assert.ok(promptPanelSource.includes("onRemoveReference(reference)"), "参考内容删除操作未回调连线移除逻辑");
    assert.ok(canvasPageSource.includes("removeNodeReferenceConnection(promptPanelNode.id, reference.nodeId)"), "节点参考删除未删除对应连线");
});

test("视频节点参考图和音频支持预览", () => {
    assert.match(promptPanelSource, /const canPreview = !canInsert && \(reference\.kind === "image" \|\| reference\.kind === "audio"\)/, "视频节点未识别可预览的参考图或音频");
    assert.ok(promptPanelSource.includes('translate("canvas.enlarge", { value0: reference.label })') && promptPanelSource.includes('translate("canvas.play", { value0: reference.label })'), "参考图或音频缺少预览入口");
    assert.ok(promptPanelSource.includes("setReferencePreview(reference)"), "参考图点击后未打开预览");
});

test("图片和视频节点提供AI提示词优化入口", () => {
    assert.ok(promptPanelSource.includes('title={translate("canvas.optimizePromptWithAI")}'), "提示面板缺少AI提示词优化说明");
    assert.ok(promptPanelSource.includes("<Sparkles"), "提示面板缺少Sparkles图标");
    assert.match(promptPanelSource, /onGeneratePrompt\(\s*node\.id,\s*mode,\s*prompt\.trim\(\),\s*updatePrompt,/, "优化结果未回填当前节点输入框");
});

test("文本图片和视频节点的发送按钮显示积分消耗", () => {
    assert.ok(promptPanelSource.includes("const creditCost =") && promptPanelSource.includes("requestCreditCost({"), "提示面板未根据当前节点配置计算积分消耗");
    assert.ok(promptPanelSource.includes("taskCount: normalizeVideoGenerationCount(config.count)"), "视频节点积分未按实际创建的视频任务数量累计");
    assert.ok(promptPanelSource.includes("normalizeModelOptionValue(generation?.model"), "画布节点模型未规范化为积分配置使用的渠道模型标识");
    assert.ok(canvasPageSource.includes("const model = normalizeModelOptionValue(generation?.model"), "画布实际生成任务未使用与积分计算一致的渠道模型标识");
    assert.ok(promptPanelSource.includes("<CreditCostDisplay creditCost={creditCost}"), "发送按钮未显示积分图标与数值");
    assert.ok(promptPanelSource.includes("!min-w-[88px]"), "发送按钮宽度不足，积分内容可能被压缩隐藏");
});

test("节点生成工具和提交操作保持在同一行", () => {
    assert.ok(promptPanelSource.includes('className="mt-2 flex min-w-0 items-center gap-2"'), "节点生成工具栏仍允许提交操作换行");
    assert.ok(promptPanelSource.includes('className="flex min-w-0 flex-1 items-center gap-2"'), "节点生成配置区未预留提交操作空间");
    assert.ok(promptPanelSource.includes('className="!h-10 !min-w-0 !max-w-[180px] flex-1"'), "模型选择器未限制宽度，长模型名称会挤压提交操作");
    assert.ok(promptPanelSource.includes('buttonClassName="!h-10 !w-[140px]'), "节点生成设置按钮未限制稳定宽度");
    assert.ok(promptPanelSource.includes("iconOnly"), "节点风格入口未切换为仅图标模式");
});

test("设定图节点存在上游资源时允许空输入生成", () => {
    assert.ok(promptPanelSource.includes("canGenerateWithoutPrompt"), "提示面板缺少设定图上游内容生成开关");
    assert.ok(promptPanelSource.includes("const canSubmit = Boolean(prompt.trim()) || canGenerateWithoutPrompt"), "提示面板未允许使用上游内容提交空输入");
    assert.ok(canvasPageSource.includes("hasNodeGenerationInputs(promptPanelNode.id, nodes, connections"), "画布未根据通用上游资源解析结果启用设定图空输入生成");
    assert.ok(canvasPageSource.includes("canGenerateWithoutPrompt={promptPanelCanGenerateWithoutPrompt}"), "设定图空输入能力未传入提示面板");
    assert.ok(canvasPageSource.includes("!promptPanelNode.generation.settingGraph"), "普通图片节点未与设定图节点区分空输入规则");
});

test("设定图请求提交前合并上游内容并拒绝完全空提示词", () => {
    assert.ok(canvasPageSource.includes("resolveNodeGenerationPrompt(nodeId, nodesRef.current, connectionsRef.current, prompt, true"), "设定图请求未解析节点自身输入和上游内容");
    assert.ok(canvasPageSource.includes("resolveNodeGenerationPrompt(nodeId, nodesRef.current, connectionsRef.current, prompt, true"), "设定图请求未使用图片引用提示词解析能力");
    assert.ok(canvasPageSource.includes('message.warning(translate("canvas.enterAGenerationDescriptionOrConnectAnUpstreamNode"))'), "完全空的设定图请求缺少明确提示");
    assert.match(canvasPageSource, /sendAgentMessage\(\s*effectivePrompt,/, "设定图请求未使用合并后的最终提示词");
});

test("切换节点时提示面板按节点隔离编辑器状态", () => {
    assert.ok(canvasPageSource.includes("key={promptPanelNode.id}"), "提示面板未按节点ID重新挂载，可能残留上一个节点的编辑器状态");
});

test("节点提示词提交后保留编辑器内容", () => {
    const submitSource = promptPanelSource.slice(promptPanelSource.indexOf("const submit = () =>"), promptPanelSource.indexOf("const addReferenceFiles ="));

    assert.ok(submitSource.length > 0, "未定位到提示面板提交逻辑");
    assert.ok(!submitSource.includes('setPrompt("")'), "提交生成后仍清空提示词输入框，切换节点后会被节点数据回填，出现提示词消失又出现");
    assert.ok(!submitSource.includes("setSelectedStyles([])"), "提交生成后仍清空风格选择，切换节点后会被节点数据回填");
});

test("画布新增和生成节点统一使用避让重叠布局", () => {
    assert.ok(canvasPageSource.includes("findNonOverlappingCanvasNodePosition"), "画布新增节点未接入统一避让重叠布局");
    assert.ok(canvasAgentOpsSource.includes("findNonOverlappingCanvasNodePosition"), "Agent 新增节点未接入统一避让重叠布局");
});

test("画布图片设置按画质清晰度比例和限定数量排列", () => {
    assert.ok(imageSettingsPanelSource.includes('<Field label={translate("generation.quality")}'), "图片设置缺少独立画质配置");
    assert.ok(imageSettingsPanelSource.includes('<Field label={translate("generation.resolution")}'), "图片设置缺少1K、2K、4K清晰度配置");
    assert.ok(imageSettingsPanelSource.includes('<Field label={translate("generation.aspectRatio")}'), "图片设置缺少独立比例配置");
    assert.ok(!imageSettingsPanelSource.includes('<Field label="尺寸"'), "图片设置仍保留像素尺寸配置");
    assert.ok(!imageSettingsPanelSource.includes("explicitSize"), "比例选项仍混合分辨率和宽高比");
    assert.ok(imageSettingsPanelSource.includes("const IMAGE_COUNT_PRESETS = [1, 2, 4]"), "生成数量未严格限制为1、2、4");
    assert.ok(imageSettingsPopoverSource.includes("width={420}"), "图片设置浮层宽度不足以容纳五列比例布局");
    assert.ok(imageTaskProviderSource.includes("resolution: config.imageResolution"), "图片清晰度未传入后端任务参数");
});

test("画布视频设置按比例清晰度时长和限定数量排列", () => {
    assert.ok(videoSettingsPanelSource.includes('<Field label={translate("generation.aspectRatio")}'), "视频设置缺少独立比例配置");
    assert.ok(videoSettingsPanelSource.includes('<Field label={translate("generation.resolution")}'), "视频设置缺少清晰度配置");
    assert.ok(videoSettingsPanelSource.includes('<Field label={translate("generation.videoDuration")}'), "视频设置缺少滑块时长配置");
    assert.ok(videoSettingsPanelSource.includes("<Slider"), "视频时长未使用滑块控件");
    assert.ok(videoSettingsPanelSource.includes("max={durationRange.max}"), "视频生成最长时长未使用当前模型支持的最大值");
    assert.ok(videoSettingsPanelSource.includes("onChange={setDurationDraft}"), "拖动视频时长仍会直接更新画布节点");
    assert.ok(videoSettingsPanelSource.includes("onChangeComplete={commitDuration}"), "视频时长拖动结束后未提交节点配置");
    assert.ok(videoSettingsPanelSource.includes("const VIDEO_COUNT_PRESETS = [1, 2, 4]"), "视频生成数量未严格限制为1、2、4");
    assert.ok(!videoSettingsPanelSource.includes("生成音频"), "视频节点设置仍包含生成音频配置");
    assert.ok(videoSettingsPopoverSource.includes("width={420}"), "视频设置浮层宽度不足以容纳五列比例布局");
    assert.ok(canvasPageSource.includes("Array.from({ length: count }"), "视频生成数量未用于创建对应数量的节点任务");
});

test("画布点击浮层使用不透明背景", () => {
    assert.ok(videoSettingsPopoverSource.includes("<SettingsPopoverShell"), "视频设置未复用统一浮层容器");
    assert.ok(promptPanelSource.includes("background: theme.node.panel"), "节点提示面板仍使用透明工具栏背景");
});

test("节点提示词编辑器完整保留用户原有的换行和排版", () => {
    assert.ok(!promptPanelSource.includes(".prompt-editor div{display:inline!important}"), "提示词编辑器仍强制将块级换行折叠为行内");
    assert.ok(!promptPanelSource.includes(".prompt-editor br{display:none!important}"), "提示词编辑器仍隐藏换行标签");
    assert.ok(!promptPanelSource.includes('replace(/\\n/g, "")'), "提示词编辑器仍在提取或复制文本时删除换行符");
    assert.ok(!promptPanelSource.includes("onSubmit()"), "提示词编辑器按回车仍会直接触发提交执行");
    assert.ok(promptPanelSource.includes("extractPromptDOMText"), "提示词编辑器未通过保留排版的纯文本提取函数读取内容");
    assert.ok(promptPanelSource.includes("insertPlainTextAtSelection"), "提示词编辑器粘贴或换行时未按纯文本保留原有排版");
});

test("提示词弹窗内输入@时在弹窗中打开画布资产引用", () => {
    assert.ok(promptPanelSource.includes("onPromptModalOpenChange"), "弹窗开关未同步到引用菜单");
    assert.ok(promptPanelSource.includes("editorModalOpen"), "引用菜单未区分弹窗和节点面板");
    assert.ok(promptPanelSource.includes("modalEditorHostRef"), "弹窗内未挂载可定位@光标的编辑器");
    assert.ok(promptPanelSource.includes("readMentionAnchor"), "弹窗@引用未按光标定位");
    assert.ok(promptPanelSource.includes("cloneElement(mentionMenu"), "弹窗未渲染@引用面板");
    assert.ok(promptPanelSource.includes("keyboard={!mentionMenuOpen}"), "引用面板打开时按 Esc 会先关掉弹窗");
    assert.ok(!promptPanelSource.includes("<textarea"), "提示词弹窗仍使用无法识别@引用的纯文本框");
});

test("放大提示词时在编辑器上方展示当前节点的媒体，点击后保留光标或替换 @ 查询", () => {
    const bar = promptPanelSource.slice(promptPanelSource.indexOf("modalReferenceBar={"), promptPanelSource.indexOf("placeholder={isolatedPrompt"));
    assert.match(bar, /editorModalOpen && displayReferences\.length > 0/, "无参考内容时不应占用弹窗空间");
    assert.match(bar, /displayReferences\.map\(\(\{ reference \}\)/, "连线和已保存的媒体应按节点面板顺序展示");
    assert.ok(bar.includes("<ReferenceThumbnail") && bar.includes("overflow-x-auto"), "缩略图应支持横向滚动");
    assert.ok(bar.includes("onMouseDown={(event) => event.preventDefault()}"), "点击资源时不应抢走编辑器焦点");
    assert.ok(bar.includes("chooseMention(reference)") && bar.includes("insertAtCursor(reference.label)"), "未按当前编辑状态插入引用");
    assert.match(promptPanelSource, /\{modalReferenceBar\}\s*<div\s+ref=\{modalEditorHostRef\}/, "资源栏应位于编辑区上方且不影响 @ 菜单定位");
});

test("节点提示词输入框放大图标改为弹窗查看并编辑提示词", () => {
    assert.ok(promptPanelSource.includes('title="弹窗查看提示词"'), "输入框工具栏缺少弹窗查看提示词按钮");
    assert.ok(promptPanelSource.includes("setModalOpen(true)"), "点击放大图标未打开提示词弹窗");
    assert.ok(promptPanelSource.includes("open={promptModalOpen}"), "未渲染提示词弹窗");
    assert.ok(promptPanelSource.includes('aria-label="弹窗缩小字体"') && promptPanelSource.includes('aria-label="弹窗放大字体"'), "提示词弹窗缺少放大和缩小字体按钮");
    assert.ok(promptPanelSource.includes("mask={{ closable: true }}"), "提示词弹窗未使用新版 mask.closable 属性");
    assert.ok(interactionSelectorLine.includes(".ant-modal-root"), "提示面板交互白名单缺少弹窗根容器，点击弹窗遮罩可能误关面板");
});

test("放大提示词弹窗内的引用悬浮预览通过 Portal 挂载到 body 且层级高于弹窗", () => {
    const start = promptPanelSource.indexOf("function PromptReferencePreviewPopover(");
    const end = promptPanelSource.indexOf("function refChipThumbHTML(", start);
    const popoverSource = start >= 0 && end > start ? promptPanelSource.slice(start, end) : "";

    assert.ok(promptPanelSource.includes('import { createPortal } from "react-dom";'), "未引入 createPortal");
    assert.ok(popoverSource.length > 0, "未定位到 PromptReferencePreviewPopover 组件");
    assert.ok(popoverSource.includes("createPortal(") && popoverSource.includes("document.body"), "引用悬浮预览未通过 createPortal 挂载到 document.body，会被放大弹窗遮挡");
    assert.ok(popoverSource.includes("z-[2000]"), "引用悬浮预览层级低于预期");
});
