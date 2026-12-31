/** 浅色-森系主题晨雾柔光背景层；默认隐藏，仅在 html[data-theme="forest"] 下由 CSS 激活，避免非森系主题开销与水合差。 */
export function ForestBackdrop() {
    return (
        <div className="forest-backdrop" aria-hidden="true">
            <div className="forest-mist-wash" />
            <div className="forest-ray forest-ray-1" />
            <div className="forest-ray forest-ray-2" />
            <div className="forest-ray forest-ray-3" />
            <div className="forest-fade-bottom" />
        </div>
    );
}
