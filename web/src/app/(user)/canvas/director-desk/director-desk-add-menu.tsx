"use client";

import type { TranslationKey } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { useCanvasTheme } from "@/features/canvas/components/canvas-theme-provider";
import type { CanvasDirectorDeskCharacterPreset, CanvasDirectorDeskScenePreset, CanvasDirectorDeskVector3 } from "@/features/canvas/types";
import { Button, Dropdown } from "antd";
import { Box, Briefcase, ChevronRight, Cross, GraduationCap, House, Mic, PersonStanding, Plus, Signpost, Trees, Upload, Users } from "lucide-react";
import { DIRECTOR_DESK_SCENE_PRESETS } from "./director-desk-scenes";
import { useState, type ReactNode } from "react";

/** 男性、女性、少年、儿童各用一套网格；健硕、纤细、宽厚和二头身只在对应网格上缩放。 */
export const DIRECTOR_DESK_CHARACTER_PRESETS: Array<{ id: CanvasDirectorDeskCharacterPreset; label: TranslationKey; scale: CanvasDirectorDeskVector3 }> = [
    { id: "standardMale", label: "directorDesk.standardMale", scale: { x: 1, y: 1, z: 1 } },
    { id: "standardFemale", label: "directorDesk.standardFemale", scale: { x: 1, y: 1, z: 1 } },
    { id: "muscular", label: "directorDesk.muscular", scale: { x: 1.14, y: 1.04, z: 1.14 } },
    { id: "slender", label: "directorDesk.slender", scale: { x: 0.84, y: 1.03, z: 0.84 } },
    { id: "youth", label: "directorDesk.youth", scale: { x: 1, y: 1, z: 1 } },
    { id: "child", label: "directorDesk.child", scale: { x: 1, y: 1, z: 1 } },
    { id: "broad", label: "directorDesk.broad", scale: { x: 1.22, y: 0.98, z: 1.22 } },
    { id: "chibi", label: "directorDesk.chibi", scale: { x: 1.08, y: 0.62, z: 1.08 } },
];

const CROWD_SIZES = [2, 3, 4] as const;

/** 菜单行保持左对齐，悬停只使用当前画布主题色。 */
function MenuRow({ icon, label, trailing, onClick, onHover }: { icon: ReactNode; label: string; trailing?: ReactNode; onClick?: () => void; onHover?: () => void }) {
    const theme = useCanvasTheme();
    const [hover, setHover] = useState(false);
    return <button type="button" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs!" style={{ background: hover ? theme.toolbar.itemHover : "transparent", color: theme.node.text }} onMouseEnter={() => { setHover(true); onHover?.(); }} onMouseLeave={() => setHover(false)} onClick={onClick}>
        <span className="grid size-3.5 shrink-0 place-items-center">{icon}</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {trailing}
    </button>;
}

/** 添加角色菜单。子菜单跟在父项右侧，避免被侧栏滚动裁切。 */
export function DirectorDeskAddMenu({ disabled, onUpload, onCharacter, onCrowd, onGeometry }: {
    disabled: boolean;
    onUpload: () => void;
    onCharacter: (preset: CanvasDirectorDeskCharacterPreset) => void;
    onCrowd: (size: number) => void;
    onGeometry: (kind: "cube" | "sphere") => void;
}) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const [open, setOpen] = useState(false);
    const [submenu, setSubmenu] = useState<"crowd" | "geometry" | null>(null);
    const close = () => { setOpen(false); setSubmenu(null); };
    const panelStyle = { background: theme.node.panel, borderColor: theme.node.stroke, color: theme.node.text };
    const submenuPanel = (children: ReactNode) => <div className="absolute top-0 left-full z-10 pl-1"><div className="w-28 rounded-lg border py-1" style={panelStyle}>{children}</div></div>;
    return <Dropdown open={open} disabled={disabled} trigger={["click"]} placement="rightTop" onOpenChange={(next) => { setOpen(next); if (!next) setSubmenu(null); }} styles={{ root: { padding: 0 } }} popupRender={() => <div className="w-44 rounded-lg border py-1.5" style={panelStyle}>
        <p className="px-3 py-1 text-xs" style={{ color: theme.node.muted }}>{translate("directorDesk.addCharacter")}</p>
        <MenuRow icon={<Upload className="size-3.5" />} label={translate("directorDesk.localUpload")} onHover={() => setSubmenu(null)} onClick={() => { close(); onUpload(); }} />
        {DIRECTOR_DESK_CHARACTER_PRESETS.map((preset) => <MenuRow key={preset.id} icon={<PersonStanding className="size-3.5" />} label={translate(preset.label)} onHover={() => setSubmenu(null)} onClick={() => { close(); onCharacter(preset.id); }} />)}
        <div className="relative" onMouseEnter={() => setSubmenu("crowd")}>
            <MenuRow icon={<Users className="size-3.5" />} label={translate("directorDesk.crowdGrid", { value0: 3, value1: 3 })} trailing={<ChevronRight className="size-3.5 shrink-0" style={{ color: theme.node.muted }} />} />
            {submenu === "crowd" ? submenuPanel(CROWD_SIZES.map((size) => <MenuRow key={size} icon={<Users className="size-3.5" />} label={translate("directorDesk.crowdSize", { value0: size, value1: size })} onClick={() => { close(); onCrowd(size); }} />)) : null}
        </div>
        <div className="relative" onMouseEnter={() => setSubmenu("geometry")}>
            <MenuRow icon={<Box className="size-3.5" />} label={translate("directorDesk.geometricModel")} trailing={<ChevronRight className="size-3.5 shrink-0" style={{ color: theme.node.muted }} />} />
            {submenu === "geometry" ? submenuPanel(<>
                <MenuRow icon={<Box className="size-3.5" />} label={translate("directorDesk.cube")} onClick={() => { close(); onGeometry("cube"); }} />
                <MenuRow icon={<Box className="size-3.5" />} label={translate("directorDesk.sphere")} onClick={() => { close(); onGeometry("sphere"); }} />
            </>) : null}
        </div>
    </div>}>
        <Button type="text" size="small" block disabled={disabled} className="justify-start! px-2! text-xs!" icon={<Plus className="size-3.5" />}>{translate("directorDesk.addCharacter")}</Button>
    </Dropdown>;
}

const SCENE_ICONS = { street: Signpost, home: House, courtyard: Trees, hospital: Cross, school: GraduationCap, concert: Mic, office: Briefcase } as const;

/** 添加场景菜单。布景在场地中部生成，方便直接把角色放进去。 */
export function DirectorDeskSceneMenu({ disabled, onScene }: { disabled: boolean; onScene: (preset: CanvasDirectorDeskScenePreset) => void }) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const [open, setOpen] = useState(false);
    const panelStyle = { background: theme.node.panel, borderColor: theme.node.stroke, color: theme.node.text };
    return <Dropdown open={open} disabled={disabled} trigger={["click"]} placement="rightTop" onOpenChange={setOpen} styles={{ root: { padding: 0 } }} popupRender={() => <div className="w-36 rounded-lg border py-1.5" style={panelStyle}>
        <p className="px-3 py-1 text-xs" style={{ color: theme.node.muted }}>{translate("directorDesk.addScene")}</p>
        {DIRECTOR_DESK_SCENE_PRESETS.map((preset) => {
            const Icon = SCENE_ICONS[preset.id];
            return <MenuRow key={preset.id} icon={<Icon className="size-3.5" />} label={translate(preset.label)} onClick={() => { setOpen(false); onScene(preset.id); }} />;
        })}
    </div>}>
        <Button type="text" size="small" block disabled={disabled} className="justify-start! px-2! text-xs!" icon={<Plus className="size-3.5" />}>{translate("directorDesk.addScene")}</Button>
    </Dropdown>;
}
