"use client";

import { useTranslation } from "@/features/locale/use-translation";
import { BrandLoader } from "@/shared/components/brand-loader";

export default function UserRouteLoading() {
    const translate = useTranslation();

    return (
        <div className="studio-shell-bg flex h-full min-h-[240px] items-center justify-center">
            <BrandLoader size="lg" ariaLabel={translate("layout.loading")} />
        </div>
    );
}
