/** 仅本地模式下不把外站地址交给浏览器，保留本站静态文件和同源资源。 */
export function canShowPromptImage(url: string, localOnly: boolean, origin: string) {
    if (!url?.trim()) return false;
    if (!localOnly) return true;
    try {
        return new URL(url, origin).origin === origin;
    } catch {
        return false;
    }
}
