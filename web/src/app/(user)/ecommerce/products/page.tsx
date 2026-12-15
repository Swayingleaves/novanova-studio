"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Trash2 } from "lucide-react";
import Link from "@/shared/lib/team-navigation";
import { creationTools } from "@/features/ecommerce/creation-tools";
import { deleteProduct, listProducts, type Product } from "@/services/api/ecommerce";
import { productsKey, restorePhoto } from "../product-library";

function ProductRow({ product }: { product: Product }) {
    const key = product.profile.storageKeys[0];
    const image = useQuery({ queryKey: [...productsKey(), key], queryFn: () => restorePhoto(key) });
    const [error, setError] = useState("");
    const client = useQueryClient();
    const { name, brand, category } = product.profile.details;
    return <article className="flex items-start gap-4 border-b border-[var(--studio-line)] py-5">
        {image.data && <img alt={name} src={image.data.url} className="size-20 rounded-lg object-contain" />}
        <div className="min-w-0 flex-1 space-y-2 break-words">
            <h2 className="studio-title text-base font-medium">{name}</h2>
            <p className="text-sm text-[var(--studio-muted)]">{[brand, category, product.profile.storageKeys.length + " 张图"].filter(Boolean).join(" · ")}</p>
            <div className="flex flex-wrap gap-4 text-sm">{creationTools.map(tool =>
                <Link key={tool.key} href={"/ecommerce/tools/" + tool.key + "?product=" + product.productId}>{tool.name}</Link>
            )}</div>
            {(error || image.error) && <p role="alert">{error || image.error?.message}</p>}
        </div>
        <button className="cursor-pointer p-2" aria-label="删除商品" title="删除商品" onClick={async () => {
            if (!window.confirm("删除「" + name + "」的商品资料？历史记录将保留。")) return;
            try { await deleteProduct(product); await client.invalidateQueries({ queryKey: productsKey() }); }
            catch (reason) { setError((reason as Error).message); }
        }}><Trash2 size={17} /></button>
    </article>;
}

export default function ProductsPage() {
    const { data, error, isPending } = useQuery({ queryKey: productsKey(), queryFn: listProducts });
    return <main className="studio-page h-full overflow-y-auto p-5 pt-16 md:p-8">
        <div className="mx-auto max-w-4xl">
            <Link href="/ecommerce" className="mb-6 inline-flex items-center gap-2 text-sm"><ArrowLeft size={16} />电商工具箱</Link>
            <h1 className="studio-title mb-4 text-2xl font-semibold">我的商品</h1>
            {error && <p role="alert">{error.message}</p>}
            {isPending && <p>正在加载商品…</p>}
            {data?.length === 0 && <p>还没有保存商品。<Link href="/ecommerce" className="text-[var(--studio-action)]">选择创作工具</Link></p>}
            {data?.map(item => <ProductRow product={item} key={item.productId} />)}
        </div>
    </main>;
}
