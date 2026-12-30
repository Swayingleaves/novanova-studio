package com.novanovastudio.dto;

import static org.junit.jupiter.api.Assertions.assertEquals;

import com.alibaba.fastjson2.JSON;
import org.junit.jupiter.api.Test;

/** 剧本角色性别 / 性别特征枚举归一化与历史快照兼容测试。 */
class ScriptCharacterGenderTest {

    @Test
    void normalizeGenderCoversEnumsSynonymsAndFallbacks() {
        assertEquals("male", ScriptDtos.Character.normalizeGender("male"));
        assertEquals("female", ScriptDtos.Character.normalizeGender("female"));
        assertEquals("masculine", ScriptDtos.Character.normalizeGender("masculine"));
        assertEquals("feminine", ScriptDtos.Character.normalizeGender("feminine"));
        assertEquals("androgynous", ScriptDtos.Character.normalizeGender("androgynous"));
        assertEquals("none", ScriptDtos.Character.normalizeGender("none"));

        assertEquals("male", ScriptDtos.Character.normalizeGender("男"));
        assertEquals("female", ScriptDtos.Character.normalizeGender("成年女性"));
        assertEquals("masculine", ScriptDtos.Character.normalizeGender("男性向"));
        assertEquals("feminine", ScriptDtos.Character.normalizeGender("偏女性特征"));
        assertEquals("androgynous", ScriptDtos.Character.normalizeGender("雌雄莫辨"));
        assertEquals("none", ScriptDtos.Character.normalizeGender("无性别非人类"));

        assertEquals("male", ScriptDtos.Character.normalizeGender("男(青年)"));
        assertEquals("female", ScriptDtos.Character.normalizeGender("女（法医）"));

        assertEquals("", ScriptDtos.Character.normalizeGender("unknown_value"));
        assertEquals("", ScriptDtos.Character.normalizeGender("   "));
        assertEquals("", ScriptDtos.Character.normalizeGender(null));
    }

    @Test
    void genderLabelsMatchVisualAndVoiceContracts() {
        assertEquals("男性", ScriptDtos.Character.genderVisualLabel("male"));
        assertEquals("女性", ScriptDtos.Character.genderVisualLabel("female"));
        assertEquals("非人类，偏男性特征（男性向外观）", ScriptDtos.Character.genderVisualLabel("masculine"));
        assertEquals("非人类，偏女性特征（女性向外观）", ScriptDtos.Character.genderVisualLabel("feminine"));
        assertEquals("中性气质外观", ScriptDtos.Character.genderVisualLabel("androgynous"));
        assertEquals("无性别非人类形态", ScriptDtos.Character.genderVisualLabel("none"));
        assertEquals("", ScriptDtos.Character.genderVisualLabel(""));

        assertEquals("男性", ScriptDtos.Character.genderVoiceLabel("male"));
        assertEquals("女性", ScriptDtos.Character.genderVoiceLabel("female"));
        assertEquals("偏男性特征", ScriptDtos.Character.genderVoiceLabel("masculine"));
        assertEquals("偏女性特征", ScriptDtos.Character.genderVoiceLabel("feminine"));
        assertEquals("中性", ScriptDtos.Character.genderVoiceLabel("androgynous"));
        assertEquals("", ScriptDtos.Character.genderVoiceLabel("none"));
        assertEquals("", ScriptDtos.Character.genderVoiceLabel(""));
    }

    @Test
    void legacyJsonWithoutGenderDeserializesSafely() {
        String legacyJson = """
                {
                  "id": "char-legacy-1",
                  "name": "陈钥",
                  "identity": "主角",
                  "age": "24",
                  "occupation": "实验体",
                  "roleType": "lead",
                  "sortOrder": 0
                }
                """;
        ScriptDtos.Character character = JSON.parseObject(legacyJson, ScriptDtos.Character.class);
        assertEquals("char-legacy-1", character.id());
        assertEquals("陈钥", character.name());
        assertEquals("", character.gender());

        String normalizedJson = """
                {
                  "id": "char-new-1",
                  "name": "伊莱",
                  "gender": "成年女性",
                  "sortOrder": 1
                }
                """;
        ScriptDtos.Character femaleCharacter = JSON.parseObject(normalizedJson, ScriptDtos.Character.class);
        assertEquals("female", femaleCharacter.gender());
    }
}
