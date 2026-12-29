package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.ScriptDtos;
import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** 视觉资产单一载体纯名格式化、角色性别桥接与别名安全复用单元测试。 */
class ComicDramaSingleAssetTest {

    private static ScriptDtos.Character buildCharacter(
            String id, String name, String gender, String age, String occupation,
            String appearance, String habits, String speechStyle) {
        return new ScriptDtos.Character(
                id, name, gender, "", age, occupation, "lead", "", "", "", "", "", "",
                appearance, habits, speechStyle, "", "", 0);
    }

    @Test
    void formatAssetDisplayNameAlwaysReturnsPureAssetName() {
        assertEquals("陈钥", ComicDramaPromptReferences.formatAssetDisplayName("陈钥", "默认外观"));
        assertEquals("陈钥", ComicDramaPromptReferences.formatAssetDisplayName("陈钥", "战损状态"));
        assertEquals("陈钥", ComicDramaPromptReferences.formatAssetDisplayName("陈钥-初始版本", "常服"));
        assertEquals("伊莱", ComicDramaPromptReferences.formatAssetDisplayName("  伊莱 ", "夜雨"));
        assertEquals("雨夜斗篷", ComicDramaPromptReferences.formatAssetDisplayName(" ", "雨夜斗篷"));
    }

    @Test
    void buildCharacterVisualDescriptionPrefixesGenderForAllEnums() {
        assertTrue(ComicDramaService.buildCharacterVisualDescription(
                buildCharacter("c1", "陈钥", "male", "24", "实验体", "短发苍白", "低头捏手指", "克制"),
                "").startsWith("性别特征：男性；短发苍白；年龄：24；职业：实验体；习惯动作：低头捏手指"));
        assertTrue(ComicDramaService.buildCharacterVisualDescription(
                buildCharacter("c2", "伊莱", "female", "", "", "白大褂", "", ""),
                "").startsWith("性别特征：女性；白大褂"));
        assertTrue(ComicDramaService.buildCharacterVisualDescription(
                buildCharacter("c3", "铁甲卫", "masculine", "", "", "重型机甲", "", ""),
                "").startsWith("性别特征：非人类，偏男性特征（男性向外观）；重型机甲"));
        assertTrue(ComicDramaService.buildCharacterVisualDescription(
                buildCharacter("c4", "星灵", "feminine", "", "", "半透明光体", "", ""),
                "").startsWith("性别特征：非人类，偏女性特征（女性向外观）；半透明光体"));
        assertTrue(ComicDramaService.buildCharacterVisualDescription(
                buildCharacter("c5", "影人", "androgynous", "", "", "模糊轮廓", "", ""),
                "").startsWith("性别特征：中性气质外观；模糊轮廓"));
        assertTrue(ComicDramaService.buildCharacterVisualDescription(
                buildCharacter("c6", "核心AI", "none", "", "", "蓝色立方体", "", ""),
                "").startsWith("性别特征：无性别非人类形态；蓝色立方体"));

        String unsetDesc = ComicDramaService.buildCharacterVisualDescription(
                buildCharacter("c7", "路人", "", "", "", "灰色风衣", "", ""),
                "");
        assertEquals("灰色风衣", unsetDesc);
    }

    @Test
    void buildCharacterVoicePreferenceOmitsGenderForNoneAndBlank() {
        JSONObject malePref = ComicDramaService.buildCharacterVoicePreference(
                buildCharacter("c1", "陈钥", "male", "24", "", "", "", "低沉冷静"));
        assertEquals("性别：男性；年龄：24；说话风格：低沉冷静", malePref.getString("voiceDescription"));

        JSONObject androgynousPref = ComicDramaService.buildCharacterVoicePreference(
                buildCharacter("c2", "影人", "androgynous", "", "", "", "", "空灵"));
        assertEquals("性别：中性；说话风格：空灵", androgynousPref.getString("voiceDescription"));

        JSONObject nonePref = ComicDramaService.buildCharacterVoicePreference(
                buildCharacter("c3", "核心AI", "none", "", "", "", "", "机械电子音"));
        assertEquals("说话风格：机械电子音", nonePref.getString("voiceDescription"));

        JSONObject blankPref = ComicDramaService.buildCharacterVoicePreference(
                buildCharacter("c4", "路人", "", "", "", "", "", ""));
        assertFalse(blankPref.containsKey("voiceDescription"));
    }

    @Test
    void explicitGenderDetectionAndPrependAreIdempotent() {
        assertTrue(ComicDramaService.hasExplicitGenderText("性别特征：男性；短发"));
        assertTrue(ComicDramaService.hasExplicitGenderText("成年女性，白大褂"));
        assertTrue(ComicDramaService.hasExplicitGenderText("无性别非人类"));
        assertFalse(ComicDramaService.hasExplicitGenderText("短发，身穿深灰外套"));

        assertEquals("性别特征：男性；短发，身穿深灰外套",
                ComicDramaService.prependGenderDescription("短发，身穿深灰外套", "male"));
        assertEquals("性别特征：男性；短发",
                ComicDramaService.prependGenderDescription("性别特征：男性；短发", "female"));
        assertEquals("短发，身穿深灰外套",
                ComicDramaService.prependGenderDescription("短发，身穿深灰外套", ""));
    }

    @Test
    void matchCharacterNameHandlesUniqueAliasesAndRejectsAmbiguity() {
        Map<String, String> exactMap = new LinkedHashMap<>();
        exactMap.put("陈钥", "char-chen");
        exactMap.put("伊莱", "char-eli");

        assertEquals("char-chen", ComicDramaService.matchCharacterName("陈钥", exactMap));
        assertEquals("char-chen", ComicDramaService.matchCharacterName("陈钥/第164号", exactMap));
        assertEquals("char-chen", ComicDramaService.matchCharacterName("陈钥（164号）", exactMap));
        assertEquals("char-eli", ComicDramaService.matchCharacterName("第2号｜伊莱", exactMap));
        assertNull(ComicDramaService.matchCharacterName("陈钥/伊莱", exactMap));
        assertNull(ComicDramaService.matchCharacterName("第164号", exactMap));
        assertNull(ComicDramaService.matchCharacterName("   ", exactMap));
    }
}
