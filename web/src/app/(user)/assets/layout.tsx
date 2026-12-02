import type { ReactNode } from "react";

import { AssetsSidebar } from "./components/assets-sidebar";

export default function AssetsLayout({ children }: { children: ReactNode }) {
    return (
        <div className="studio-page flex h-full min-h-0 flex-col md:flex-row">
            <AssetsSidebar />
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">{children}</div>
        </div>
    );
}
