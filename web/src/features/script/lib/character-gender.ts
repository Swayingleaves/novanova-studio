import { translateMessage } from "@/features/locale/translate";

/** 剧本人物性别/视觉性别特征标准枚举（与服务端 ScriptDtos.Character.normalizeGender 严格对齐）。 */
export type ScriptCharacterGender = "" | "male" | "female" | "masculine" | "feminine" | "androgynous" | "none";

export type GenderOptionItem = {
    value: Exclude<ScriptCharacterGender, "">;
    shortLabel: string;
    hint: string;
};

export type GenderOptionGroup = {
    label: string;
    options: GenderOptionItem[];
};

const VALID_GENDERS = new Set<string>(["male", "female", "masculine", "feminine", "androgynous", "none"]);

/** 返回 6 项标准性别枚举的分组下拉选项（人类常规 + 非人类/特殊设定）。 */
export function getCharacterGenderGroups(translate = translateMessage): GenderOptionGroup[] {
    return [
        {
            label: translate("script.genderGroupHuman"),
            options: [
                { value: "male", shortLabel: translate("script.genderMale"), hint: translate("script.genderMaleHint") },
                { value: "female", shortLabel: translate("script.genderFemale"), hint: translate("script.genderFemaleHint") },
            ],
        },
        {
            label: translate("script.genderGroupSpecial"),
            options: [
                { value: "masculine", shortLabel: translate("script.genderMasculine"), hint: translate("script.genderMasculineHint") },
                { value: "feminine", shortLabel: translate("script.genderFeminine"), hint: translate("script.genderFeminineHint") },
                { value: "androgynous", shortLabel: translate("script.genderAndrogynous"), hint: translate("script.genderAndrogynousHint") },
                { value: "none", shortLabel: translate("script.genderNone"), hint: translate("script.genderNoneHint") },
            ],
        },
    ];
}

/** 规范化前端展示用的性别枚举值，非法值回退空串。 */
export function normalizeCharacterGender(value?: string | null): ScriptCharacterGender {
    const trimmed = String(value || "").trim().toLowerCase();
    return VALID_GENDERS.has(trimmed) ? (trimmed as ScriptCharacterGender) : "";
}

/** 返回人物性别的中文/英文短标签；未设置返回空串。 */
export function getCharacterGenderLabel(value?: string | null, translate = translateMessage): string {
    switch (normalizeCharacterGender(value)) {
        case "male": return translate("script.genderMale");
        case "female": return translate("script.genderFemale");
        case "masculine": return translate("script.genderMasculine");
        case "feminine": return translate("script.genderFeminine");
        case "androgynous": return translate("script.genderAndrogynous");
        case "none": return translate("script.genderNone");
        default: return "";
    }
}
