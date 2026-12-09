"use client";

import Link from "next/link";

import { usePlatformBrand } from "@/features/team/use-space-brand";

/** 文档页顶栏品牌入口，跟随后台站点品牌配置联动。 */
export function DocsBrandLink({ href }: { href: string }) {
    const brand = usePlatformBrand();

    return (
        <Link href={href} className="docs-brand">
            <img src={brand.logoUrl} alt="" aria-hidden="true" />
            <span>
                {brand.name} <strong>Docs</strong>
            </span>
        </Link>
    );
}
