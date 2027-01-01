/** 暗色-极光主题苔原极光背景层；默认隐藏，仅在 html[data-theme="aurora"] 下由 CSS 激活，避免非极光主题开销与水合差。 */
export function AuroraBackdrop() {
    return (
        <div className="aurora-backdrop" aria-hidden="true">
            <div className="aurora-mist-wash" />
            <div className="aurora-ray aurora-ray-1" />
            <div className="aurora-ray aurora-ray-2" />
            <div className="aurora-ray aurora-ray-3" />
            <div className="aurora-fade-bottom" />
        </div>
    );
}
