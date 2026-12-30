"use client";

import { translateMessage } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";

import { useRef, useState } from "react";
import { nanoid } from "nanoid";
import { App, Button, Checkbox, Empty, Input, Modal, Pagination, Popconfirm, Segmented, Select, Tag } from "antd";
import type { InputRef } from "antd";
import { ArrowLeftRight, ArrowRight, Pencil, Plus, Sparkles, Trash2, Users } from "lucide-react";

import { getCharacterGenderGroups, getCharacterGenderLabel, normalizeCharacterGender } from "../lib/character-gender";
import { useScriptStore } from "../stores/use-script-store";
import type { CharacterRelation, ScriptCharacter } from "../types";

const PAGE_SIZE_OPTIONS = [20, 50, 100, 200];

const getProfileGroups = (translate = translateMessage): Array<{ title: string; fields: Array<{ key: keyof ScriptCharacter; label: string; maxLength: number }> }> => ([
    { title: translate("script.characterAndMotivation"), fields: [
        { key: "personality", label: translate("script.personality"), maxLength: 8000 }, { key: "valuesDescription", label: translate("script.values"), maxLength: 8000 },
        { key: "goal", label: translate("script.externalGoal"), maxLength: 8000 }, { key: "desire", label: translate("script.innerDesire"), maxLength: 8000 },
        { key: "fear", label: translate("script.fear"), maxLength: 8000 }, { key: "motivation", label: translate("script.coreMotivation"), maxLength: 8000 },
    ] },
    { title: translate("script.appearanceAndBackground"), fields: [
        { key: "appearanceDescription", label: translate("script.appearanceDescription"), maxLength: 12000 }, { key: "habits", label: translate("script.habits"), maxLength: 8000 },
        { key: "speechStyle", label: translate("script.speechPatterns"), maxLength: 8000 }, { key: "backgroundStory", label: translate("script.background"), maxLength: 16000 },
        { key: "characterArc", label: translate("script.characterArc"), maxLength: 16000 },
    ] },
]);

/** 以人物卡片和详情草稿编辑正式剧本人物数据，支持分页与勾选批量删除。 */
export function CharactersEditor() {
    const translate = useTranslation();
    const { message } = App.useApp();
    const project = useScriptStore((state) => state.project);
    const updateCharacters = useScriptStore((state) => state.updateCharacters);
    const deleteCharactersFromProject = useScriptStore((state) => state.deleteCharacters);
    const setAssistantOpen = useScriptStore((state) => state.setAssistantOpen);
    const [activeTab, setActiveTab] = useState<"characters" | "relations">("characters");
    const [relationDraft, setRelationDraft] = useState<CharacterRelation | null>(null);
    const [relationIsNew, setRelationIsNew] = useState(false);
    const [draft, setDraft] = useState<ScriptCharacter | null>(null);
    const [isNew, setIsNew] = useState(false);
    const [genderError, setGenderError] = useState(false);
    const nameInputRef = useRef<InputRef | null>(null);
    const genderContainerRef = useRef<HTMLLabelElement | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    if (!project) return null;

    const characters = project.characters;
    const relations = project.characterRelations || [];
    const characterNameMap = new Map(characters.map((character) => [character.id, character.name || translate("script.unnamedCharacter")]));
    const selectedSet = new Set(selectedIds);
    const selectedCount = characters.filter((character) => selectedSet.has(character.id)).length;
    const pageCount = Math.max(1, Math.ceil(characters.length / pageSize));
    const currentPage = Math.min(page, pageCount);
    const pagedCharacters = characters.slice((currentPage - 1) * pageSize, currentPage * pageSize);
    const selectedOnPage = pagedCharacters.filter((character) => selectedSet.has(character.id)).length;
    const editCharacter = (character: ScriptCharacter) => {
        setDraft({ ...character, gender: normalizeCharacterGender(character.gender) });
        setGenderError(false);
        setIsNew(false);
    };
    const addCharacter = () => {
        setDraft({ id: nanoid(), name: "", gender: "", identity: "", age: "", occupation: "", roleType: "", personality: "", valuesDescription: "", goal: "", desire: "", fear: "", motivation: "", appearanceDescription: "", habits: "", speechStyle: "", backgroundStory: "", characterArc: "", sortOrder: characters.length });
        setGenderError(false);
        setIsNew(true);
    };
    const closeDetail = () => {
        setDraft(null);
        setGenderError(false);
        setIsNew(false);
    };
    const saveDetail = () => {
        if (!draft) return;
        const name = draft.name.trim();
        if (!name) {
            message.warning(translate("script.enterACharacterName"));
            nameInputRef.current?.focus();
            return;
        }
        const gender = normalizeCharacterGender(draft.gender);
        if (!gender) {
            setGenderError(true);
            message.warning(translate("script.selectCharacterGenderError"));
            genderContainerRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
            return;
        }
        const latestProject = useScriptStore.getState().project;
        if (!latestProject || latestProject.id !== project.id) {
            message.warning(translate("script.theScriptHasChangedReopenTheCharacterDetails"));
            closeDetail();
            return;
        }
        if (!isNew && !latestProject.characters.some((character) => character.id === draft.id)) {
            message.warning(translate("script.thisCharacterHasBeenDeletedReopenTheCharacterList"));
            closeDetail();
            return;
        }
        const savedCharacter = { ...draft, name, gender, sortOrder: isNew ? latestProject.characters.length : draft.sortOrder };
        updateCharacters(isNew ? [...latestProject.characters, savedCharacter] : latestProject.characters.map((character) => character.id === draft.id ? savedCharacter : character), latestProject.characterRelations);
        // 新增的人物排在末尾，翻到最后一页让用户直接看到结果
        if (isNew) setPage(Math.ceil((latestProject.characters.length + 1) / pageSize));
        closeDetail();
    };
    const toggleCharacter = (characterId: string) => {
        setSelectedIds((ids) => ids.includes(characterId) ? ids.filter((id) => id !== characterId) : [...ids, characterId]);
    };
    const togglePage = () => {
        const pageIds = pagedCharacters.map((character) => character.id);
        setSelectedIds((ids) => selectedOnPage === pageIds.length
            ? ids.filter((id) => !pageIds.includes(id))
            : Array.from(new Set([...ids, ...pageIds])));
    };
    const deleteSelected = async () => {
        // 选中项可能来自其他分页或已被删除，只提交当前项目里仍存在的人物
        const ids = characters.filter((character) => selectedSet.has(character.id)).map((character) => character.id);
        setDeleting(true);
        try {
            await deleteCharactersFromProject(ids);
            if (draft && ids.includes(draft.id)) closeDetail();
            setSelectedIds([]);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("script.couldNotDeleteTheCharacterTryAgain"));
        } finally {
            setDeleting(false);
        }
    };

    const openNewRelation = () => {
        if (characters.length < 2) return;
        setRelationDraft({
            id: nanoid(),
            sourceCharacterId: characters[0].id,
            targetCharacterId: characters[1].id,
            relationshipType: "",
            relationshipDirection: "bidirectional",
            storyStage: "",
            conflictDescription: "",
            description: "",
            sortOrder: relations.length,
        });
        setRelationIsNew(true);
    };
    const editRelation = (relation: CharacterRelation) => {
        setRelationDraft({ ...relation });
        setRelationIsNew(false);
    };
    const closeRelationDraft = () => {
        setRelationDraft(null);
        setRelationIsNew(false);
    };
    const saveRelation = () => {
        if (!relationDraft) return;
        const type = relationDraft.relationshipType.trim();
        if (!relationDraft.sourceCharacterId || !relationDraft.targetCharacterId) {
            message.warning(translate("script.selectBothCharactersForRelation"));
            return;
        }
        if (relationDraft.sourceCharacterId === relationDraft.targetCharacterId) {
            message.warning(translate("script.relationCannotPointToSameCharacter"));
            return;
        }
        if (!type) {
            message.warning(translate("script.enterRelationshipType"));
            return;
        }
        const stage = relationDraft.storyStage.trim();
        const duplicate = relations.some((item) => {
            if (item.id === relationDraft.id) return false;
            if ((item.storyStage || "").trim() !== stage) return false;
            const sameOrder = item.sourceCharacterId === relationDraft.sourceCharacterId && item.targetCharacterId === relationDraft.targetCharacterId;
            const reverseOrder = item.sourceCharacterId === relationDraft.targetCharacterId && item.targetCharacterId === relationDraft.sourceCharacterId;
            if (relationDraft.relationshipDirection === "bidirectional" || item.relationshipDirection === "bidirectional") {
                return sameOrder || reverseOrder;
            }
            return sameOrder;
        });
        if (duplicate) {
            message.warning(translate("script.duplicateCharacterRelation"));
            return;
        }
        const latestProject = useScriptStore.getState().project;
        if (!latestProject || latestProject.id !== project.id) {
            closeRelationDraft();
            return;
        }
        const saved: CharacterRelation = { ...relationDraft, relationshipType: type, storyStage: stage };
        const nextRelations = relationIsNew
            ? [...latestProject.characterRelations, { ...saved, sortOrder: latestProject.characterRelations.length }]
            : latestProject.characterRelations.map((item) => item.id === saved.id ? saved : item);
        updateCharacters(latestProject.characters, nextRelations);
        closeRelationDraft();
    };
    const deleteRelation = (relationId: string) => {
        const latestProject = useScriptStore.getState().project;
        if (!latestProject || latestProject.id !== project.id) return;
        const nextRelations = latestProject.characterRelations
            .filter((item) => item.id !== relationId)
            .map((item, sortOrder) => ({ ...item, sortOrder }));
        updateCharacters(latestProject.characters, nextRelations);
    };

    return <section className="min-w-0">
        <header className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-[var(--studio-line)] pb-4">
            <div className="space-y-2">
                <h2 className="text-xl font-semibold text-[var(--studio-ink)]">{translate("script.characters")}</h2>
                <Segmented
                    size="small"
                    value={activeTab}
                    onChange={(value) => setActiveTab(value as "characters" | "relations")}
                    options={[
                        { value: "characters", label: `${translate("script.charactersTabLabel")} (${characters.length})` },
                        { value: "relations", label: `${translate("script.characterRelationsTabLabel")} (${relations.length})` },
                    ]}
                />
            </div>
            {activeTab === "characters" ? <div className="flex flex-wrap items-center gap-3">
                {characters.length ? <Checkbox checked={selectedOnPage === pagedCharacters.length} indeterminate={selectedOnPage > 0 && selectedOnPage < pagedCharacters.length} onChange={togglePage}>{translate("script.selectThisPage")}</Checkbox> : null}
                <Popconfirm title={translate("script.deleteCountSelectedCharacters", { value0: selectedCount })} description={translate("script.theirRelationshipsWillAlsoBeDeletedCharactersReferencedByScenes")} okText={translate("script.delete")} cancelText={translate("script.cancel")} okButtonProps={{ danger: true }} disabled={!selectedCount} onConfirm={() => void deleteSelected()}>
                    <Button danger disabled={!selectedCount || deleting} loading={deleting} icon={<Trash2 className="size-4" />}>{selectedCount ? translate("script.deleteCount", { value0: selectedCount }) : translate("script.delete")}</Button>
                </Popconfirm>
                {/* 宽屏下右侧常驻「AI剧本助手」，这个入口只在窄屏（面板隐藏时）保留 */}
                <Button className="xl:hidden!" icon={<Sparkles className="size-4" />} onClick={() => setAssistantOpen(true)}>{translate("script.generateCharactersWithAi")}</Button>
                <Button type="primary" icon={<Plus className="size-4" />} onClick={addCharacter}>{translate("script.addCharacter")}</Button>
            </div> : <div className="flex flex-wrap items-center gap-2">
                {characters.length < 2 ? <span className="text-xs text-[var(--studio-muted)]">{translate("script.needTwoCharactersForRelation")}</span> : null}
                <Button type="primary" icon={<Plus className="size-4" />} disabled={characters.length < 2} onClick={openNewRelation}>{translate("script.addCharacterRelation")}</Button>
            </div>}
        </header>
        {activeTab === "characters" ? (characters.length ? <>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-3 sm:gap-4">
                {pagedCharacters.map((character) => <article key={character.id} className={`group relative min-w-0 overflow-hidden rounded-lg border bg-[var(--studio-panel-solid)] transition-colors ${selectedSet.has(character.id) ? "border-[var(--studio-primary)]" : "border-[var(--studio-line)] hover:border-[var(--studio-primary-line)]"}`}>
                    <div className="absolute left-2 top-2 z-10"><Checkbox aria-label={translate("script.selectCharacterCount", { value0: character.name || translate("script.unnamedCharacter") })} checked={selectedSet.has(character.id)} onChange={() => toggleCharacter(character.id)} /></div>
                    <button type="button" className="block w-full cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--studio-primary)]" aria-label={translate("script.viewAndEditCharacterCount", { value0: character.name || translate("script.unnamedCharacter") })} onClick={() => editCharacter(character)}>
                        <div className="flex h-28 items-center justify-center border-b border-[var(--studio-line)] bg-[var(--studio-primary-soft)] text-4xl font-semibold text-[var(--studio-primary)]" aria-hidden="true">{character.name.trim().charAt(0) || <Users className="size-9" />}</div>
                        <div className="space-y-2 p-4"><div className="flex items-center gap-2"><strong className="truncate text-base text-[var(--studio-ink)]">{character.name || translate("script.unnamedCharacter")}</strong>{character.roleType ? <span className="truncate rounded bg-[var(--studio-surface-soft)] px-2 py-0.5 text-xs text-[var(--studio-muted)]">{character.roleType}</span> : null}{!normalizeCharacterGender(character.gender) ? <span className="ml-auto inline-flex shrink-0 items-center rounded border border-[color-mix(in_srgb,var(--studio-warning)_36%,transparent)] bg-[color-mix(in_srgb,var(--studio-warning)_12%,transparent)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--studio-warning)]" title={translate("script.unsetGenderHint")}>{translate("script.unsetGenderBadge")}</span> : null}</div>
                            <p className="truncate text-xs text-[var(--studio-muted)]">{[getCharacterGenderLabel(character.gender, translate), character.age, character.identity, character.occupation].filter(Boolean).join(" · ") || translate("script.noIdentityDetailsYet")}</p>
                            <p className="line-clamp-3 min-h-[3.75rem] text-sm leading-5 text-[var(--studio-text)]">{character.personality || translate("script.noPersonalityDefinedOpenThisCardToAddDetails")}</p>
                        </div>
                    </button>
                </article>)}
            </div>
            <div className="mt-4 flex justify-end">
                <Pagination size="small" current={currentPage} pageSize={pageSize} pageSizeOptions={PAGE_SIZE_OPTIONS} total={characters.length} showSizeChanger onChange={(nextPage, nextPageSize) => { if (nextPageSize !== pageSize) { setPageSize(nextPageSize); setPage(1); } else setPage(nextPage); }} />
            </div>
        </> : <Empty description={translate("script.noCharactersYetAddOneUsingTheButtonAbove")} className="py-12" />) : (
            relations.length ? <div className="space-y-3">
                {relations.map((relation) => {
                    const sourceName = characterNameMap.get(relation.sourceCharacterId) || translate("script.unnamedCharacter");
                    const targetName = characterNameMap.get(relation.targetCharacterId) || translate("script.unnamedCharacter");
                    const DirectionIcon = relation.relationshipDirection === "bidirectional" ? ArrowLeftRight : ArrowRight;
                    return <div key={relation.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-4">
                        <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                                <strong className="text-sm text-[var(--studio-ink)]">{sourceName}</strong>
                                <DirectionIcon className="size-4 text-[var(--studio-muted)]" />
                                <strong className="text-sm text-[var(--studio-ink)]">{targetName}</strong>
                                <Tag color="blue">{relation.relationshipType}</Tag>
                                {relation.storyStage ? <Tag>{relation.storyStage}</Tag> : null}
                            </div>
                            {relation.conflictDescription ? <p className="text-sm text-[var(--studio-text)]">{translate("script.relationConflictLabel")}：{relation.conflictDescription}</p> : null}
                            {relation.description ? <p className="text-xs text-[var(--studio-muted)]">{relation.description}</p> : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                            <Button size="small" icon={<Pencil className="size-3.5" />} onClick={() => editRelation(relation)}>{translate("script.edit")}</Button>
                            <Popconfirm title={translate("script.deleteRelationConfirm")} okText={translate("script.delete")} cancelText={translate("script.cancel")} okButtonProps={{ danger: true }} onConfirm={() => deleteRelation(relation.id)}>
                                <Button size="small" danger icon={<Trash2 className="size-3.5" />}>{translate("script.delete")}</Button>
                            </Popconfirm>
                        </div>
                    </div>;
                })}
            </div> : <Empty description={translate("script.noCharacterRelationsYet")} className="py-12" />
        )}
        <Modal title={relationIsNew ? translate("script.addCharacterRelation") : translate("script.editCharacterRelation")} open={Boolean(relationDraft)} width={600} onCancel={closeRelationDraft} destroyOnHidden mask={{ closable: true }} footer={<><Button onClick={closeRelationDraft}>{translate("script.cancel")}</Button><Button type="primary" onClick={saveRelation}>{translate("script.save")}</Button></>}>
            {relationDraft ? <div className="space-y-4 pt-2">
                <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block min-w-0 text-sm text-[var(--studio-text)]">{translate("script.sourceCharacter")}
                        <Select
                            className="mt-1 w-full!"
                            value={relationDraft.sourceCharacterId}
                            options={characters.map((ch) => ({ value: ch.id, label: ch.name || translate("script.unnamedCharacter") }))}
                            onChange={(val) => setRelationDraft({ ...relationDraft, sourceCharacterId: val, targetCharacterId: relationDraft.targetCharacterId === val ? "" : relationDraft.targetCharacterId })}
                        />
                    </label>
                    <label className="block min-w-0 text-sm text-[var(--studio-text)]">{translate("script.targetCharacter")}
                        <Select
                            className="mt-1 w-full!"
                            value={relationDraft.targetCharacterId || undefined}
                            options={characters.filter((ch) => ch.id !== relationDraft.sourceCharacterId).map((ch) => ({ value: ch.id, label: ch.name || translate("script.unnamedCharacter") }))}
                            onChange={(val) => setRelationDraft({ ...relationDraft, targetCharacterId: val })}
                        />
                    </label>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                    <label className="block min-w-0 text-sm text-[var(--studio-text)]">{translate("script.relationshipType")}
                        <Input className="mt-1 w-full!" maxLength={120} value={relationDraft.relationshipType} onChange={(e) => setRelationDraft({ ...relationDraft, relationshipType: e.target.value })} />
                    </label>
                    <label className="block min-w-0 text-sm text-[var(--studio-text)]">{translate("script.relationshipDirection")}
                        <Select
                            className="mt-1 w-full!"
                            value={relationDraft.relationshipDirection}
                            options={[
                                { value: "bidirectional", label: translate("script.bidirectionalRelation") },
                                { value: "directed", label: translate("script.directedRelation") },
                            ]}
                            onChange={(val) => setRelationDraft({ ...relationDraft, relationshipDirection: val })}
                        />
                    </label>
                    <label className="block min-w-0 text-sm text-[var(--studio-text)]">{translate("script.storyStage")}
                        <Input className="mt-1 w-full!" maxLength={120} value={relationDraft.storyStage} onChange={(e) => setRelationDraft({ ...relationDraft, storyStage: e.target.value })} />
                    </label>
                </div>
                <label className="block min-w-0 text-sm text-[var(--studio-text)]">{translate("script.relationConflictLabel")}
                    <Input.TextArea className="mt-1 w-full!" rows={2} maxLength={8000} value={relationDraft.conflictDescription} onChange={(e) => setRelationDraft({ ...relationDraft, conflictDescription: e.target.value })} />
                </label>
                <label className="block min-w-0 text-sm text-[var(--studio-text)]">{translate("script.relationDescriptionLabel")}
                    <Input.TextArea className="mt-1 w-full!" rows={2} maxLength={8000} value={relationDraft.description} onChange={(e) => setRelationDraft({ ...relationDraft, description: e.target.value })} />
                </label>
            </div> : null}
        </Modal>
        <Modal title={isNew ? translate("script.addCharacter") : translate("script.editCharacterCount", { value0: draft?.name || translate("script.unnamedCharacter") })} open={Boolean(draft)} width={860} onCancel={closeDetail} destroyOnHidden mask={{ closable: true }} footer={<><Button onClick={closeDetail}>{translate("script.cancel")}</Button><Button type="primary" onClick={saveDetail}>{translate("script.save")}</Button></>}>
            {draft ? <div className="max-h-[min(68vh,700px)] space-y-6 overflow-y-auto pr-1">
                <section><h3 className="mb-3 border-b border-[var(--studio-line)] pb-2 font-semibold text-[var(--studio-ink)]">{translate("script.basicInformation")}</h3><div className="grid gap-3 sm:grid-cols-2">
                    <label className="block min-w-0 text-sm text-[var(--studio-text)]">
                        {translate("script.characterName")}<span className="ml-0.5 text-[var(--studio-danger)]" aria-hidden="true">*</span>
                        <Input ref={nameInputRef} className="mt-1 w-full!" maxLength={120} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
                    </label>
                    <label ref={genderContainerRef} className="block min-w-0 text-sm text-[var(--studio-text)]">
                        {translate("script.characterGender")}<span className="ml-0.5 text-[var(--studio-danger)]" aria-hidden="true">*</span>
                        <Select
                            className="mt-1 w-full!"
                            allowClear={false}
                            status={genderError ? "error" : undefined}
                            placeholder={translate("script.selectCharacterGender")}
                            value={normalizeCharacterGender(draft.gender) || undefined}
                            options={getCharacterGenderGroups(translate).map((group) => ({
                                label: group.label,
                                options: group.options.map((opt) => ({
                                    value: opt.value,
                                    label: opt.shortLabel,
                                    shortLabel: opt.shortLabel,
                                    hint: opt.hint,
                                })),
                            }))}
                            optionRender={(option) => {
                                const data = option.data as { shortLabel?: string; hint?: string; label?: string };
                                return (
                                    <div className="py-0.5">
                                        <div className="text-sm text-[var(--studio-ink)]">{data.shortLabel ?? data.label}</div>
                                        {data.hint ? <div className="text-xs text-[var(--studio-muted)]">{data.hint}</div> : null}
                                    </div>
                                );
                            }}
                            labelRender={(props) => getCharacterGenderLabel(String(props.value ?? ""), translate) || String(props.label ?? "")}
                            onChange={(val) => {
                                setDraft({ ...draft, gender: val });
                                setGenderError(false);
                            }}
                        />
                        {genderError ? (
                            <span role="alert" className="mt-1 block text-xs text-[var(--studio-danger)]">{translate("script.selectCharacterGenderError")}</span>
                        ) : !isNew && !normalizeCharacterGender(draft.gender) ? (
                            <span className="mt-1 block text-xs text-[var(--studio-warning)]">{translate("script.unsetGenderEditHint")}</span>
                        ) : null}
                    </label>
                    {([ ["roleType", translate("script.role"), 80], ["age", translate("script.age"), 40], ["identity", translate("script.identity"), 4000], ["occupation", translate("script.occupation"), 120] ] as const).map(([key, label, maxLength]) => <label key={key} className="block min-w-0 text-sm text-[var(--studio-text)]">{label}<Input className="mt-1 w-full!" maxLength={maxLength} value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></label>)}
                </div></section>
                {getProfileGroups(translate).map((group) => <section key={group.title}><h3 className="mb-3 border-b border-[var(--studio-line)] pb-2 font-semibold text-[var(--studio-ink)]">{group.title}</h3><div className="grid gap-3 sm:grid-cols-2">{group.fields.map(({ key, label, maxLength }) => <label key={key} className="block min-w-0 text-sm text-[var(--studio-text)]">{label}<Input.TextArea className="mt-1 w-full!" rows={3} maxLength={maxLength} value={String(draft[key])} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></label>)}</div></section>)}
            </div> : null}
        </Modal>
    </section>;
}
