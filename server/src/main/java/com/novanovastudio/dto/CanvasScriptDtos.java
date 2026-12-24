package com.novanovastudio.dto;

import java.util.List;

/**
 * 画布剧本上传解析与全能创作数据结构。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-23 12:15
 */
public final class CanvasScriptDtos {

    /** 禁止实例化工具类。 */
    private CanvasScriptDtos() {
    }

    /**
     * 剧本一级章节。
     *
     * @param id 章节稳定标识
     * @param key 语义键（outline / characters / scenes / props / episodes / body）
     * @param title 章节展示标题
     * @param content 章节 Markdown 正文
     */
    public record ScriptSection(String id, String key, String title, String content) {
    }

    /**
     * 剧本场次元数据。
     *
     * @param sceneCode 场次编号，如 1-1
     * @param title 场次标题
     * @param location 地点
     * @param timeOfDay 时间段
     * @param interiorExterior 内/外景
     * @param characters 出场人物列表
     * @param content 场次正文
     */
    public record ScriptSceneMeta(String sceneCode, String title, String location,
                                  String timeOfDay, String interiorExterior,
                                  List<String> characters, String content) {
    }

    /**
     * 剧本分集元数据。
     *
     * @param episodeNumber 集号（从 1 起）
     * @param title 分集标题
     * @param summary 剧情梗概
     * @param scenes 分集下属场次
     * @param rawContent 分集完整正文
     */
    public record ScriptEpisodeMeta(int episodeNumber, String title, String summary,
                                    List<ScriptSceneMeta> scenes, String rawContent) {
    }

    /**
     * 剧本抽取的资产元数据。
     *
     * @param kind 资产类别（character / scene / prop）
     * @param name 资产名称
     * @param description 资产设定描述
     */
    public record ScriptAssetMeta(String kind, String name, String description) {
    }

    /**
     * 上传解析完成的画布剧本数据。
     *
     * @param title 剧本标题
     * @param createdDate 创建日期（yyyy/MM/dd）
     * @param fileName 原始文件名
     * @param sourceFormat 来源文件扩展名（doc / docx / txt / md）
     * @param markdown 完整 Markdown 原文
     * @param sections 一级章节列表
     * @param episodes 解析出的分集列表
     * @param assets 解析出的去重资产列表
     */
    public record ParsedCanvasScript(String title, String createdDate, String fileName,
                                     String sourceFormat, String markdown,
                                     List<ScriptSection> sections,
                                     List<ScriptEpisodeMeta> episodes,
                                     List<ScriptAssetMeta> assets) {
    }
}
