import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { ShotSplitSkeleton } from "./shot-split-skeleton";

const stageSource = readFileSync(new URL("./unified-studio-stage.tsx", import.meta.url), "utf8");

test("拆镜头骨架屏在三种视图模式下均渲染骨架动效", () => {
    for (const mode of ["list", "grid", "preview"] as const) {
        const markup = renderToStaticMarkup(<ShotSplitSkeleton viewMode={mode} />);
        assert.match(markup, /data-shot-split-skeleton="true"/);
        assert.match(markup, /studio-skeleton/);
        assert.match(markup, /正在 AI 拆分镜头…/);
        assert.match(markup, /正在解析剧本并生成分镜草稿，请稍候…/);
    }
});

test("拆镜头骨架屏传入运行中操作时展示标题、场次进度与当前场次", () => {
    const markup = renderToStaticMarkup(
        <ShotSplitSkeleton
            viewMode="list"
            operation={{
                operationId: "op-split-1",
                projectId: "proj-1",
                kind: "splitShots",
                title: "正在拆分镜头（共 5 场）",
                model: "gpt-6.2-sol",
                status: "running",
                totalCount: 5,
                completedCount: 1,
                failedCount: 0,
                startedAt: Date.now(),
                items: [
                    { id: "scene-1", name: "第1场 · 后颈无伤", status: "done" },
                    { id: "scene-2", name: "第2场 · 天光断了", status: "running" },
                ],
            }}
        />,
    );

    assert.match(markup, /正在拆分镜头（共 5 场）/);
    assert.match(markup, /1\/5/);
    assert.match(markup, /第2场 · 天光断了/);
});

test("一体化工作台在空镜头且拆镜头进行中时切换为骨架屏", () => {
    assert.match(stageSource, /const runningSplitOp = useMemo\(/);
    assert.match(stageSource, /op\.kind === "splitShots"\s*&& op\.status === "running"/);
    assert.match(stageSource, /const isSplittingShots = isLocalSplitting \|\| Boolean\(runningSplitOp\) \|\| isAgentSplitting \|\| Boolean\(isPipelineSplitting\);/);
    assert.match(stageSource, /episodeShots\.length === 0 \? \(\s*isSplittingShots \? \(\s*<ShotSplitSkeleton/);
});
