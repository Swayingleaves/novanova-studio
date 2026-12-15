"use client";

import { ArrowUpRight, History, PackageOpen } from "lucide-react";
import { photoTools } from "@/features/ecommerce/photo-tools";
import { creationTools } from "@/features/ecommerce/creation-tools";
import { useQueries } from "@tanstack/react-query";
import Link from "@/shared/lib/team-navigation";
import { getProductImageTool } from "@/services/api/ecommerce";
import { ProductHistory } from "../product-history";

export default function EcommerceOverviewPage() {
    const results = useQueries({ queries: creationTools.map(item => ({
        queryKey: ["productImageTool", item.key], queryFn: () => getProductImageTool(item.key),
    })) });
    const available = creationTools.flatMap((item, index) => {
        const settings = results[index].data?.settings;
        return settings?.enabled ? [{ ...item, name: settings.name, description: settings.description }] : [];
    });
    return (
        <main className="studio-page h-full overflow-y-auto px-5 pt-16 pb-8 md:px-10 md:pt-8">
            <div className="mx-auto max-w-6xl">
                <div className="mb-7 flex flex-wrap items-center gap-6">
                    <h1 className="studio-title text-2xl font-semibold">电商工具箱</h1>
                    <Link href="/ecommerce/products" className="flex items-center gap-2 text-sm"><PackageOpen size={18} />我的商品</Link>
                </div>
                {results.some(result => result.isPending) && <p>正在加载工具…</p>}
                {results.some(result => result.error) && <p role="alert">部分创作工具加载失败，请刷新重试。</p>}
                <div className="grid grid-cols-2 gap-x-4 gap-y-6 lg:grid-cols-4">
                    {[...available, ...photoTools].map(item => (
                        <Link key={item.key} href={"/ecommerce/tools/" + item.key} className="group min-w-0" title={"description" in item ? item.description : item.name}>
                            <div className="aspect-square overflow-hidden rounded-lg" style={{
                                background: item.key === "whiteBackground" ? "#ffffff" : item.key === "replaceBackground" ? "#c5dcd3" : "repeating-conic-gradient(var(--studio-line) 0 25%, var(--studio-surface) 0 50%) 0 / 24px 24px",
                            }}>
                                <img alt="" className="size-full object-contain transition-transform group-hover:scale-105" src={"/ecommerce/" + item.sample + ("product" in item ? "-cutout" : "") + ".webp"} />
                            </div>
                            <h2 className="studio-title mt-3 flex items-center justify-between gap-2 text-base font-medium">{item.name}<ArrowUpRight size={16} className="shrink-0" /></h2>
                        </Link>
                    ))}
                </div>
                <h2 className="studio-title mt-10 mb-5 flex items-center gap-2 text-lg font-semibold"><History className="size-5" />最近生成</h2>
                <ProductHistory />
            </div>
        </main>
    );
}
