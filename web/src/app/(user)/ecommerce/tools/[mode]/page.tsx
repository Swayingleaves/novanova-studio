import { notFound } from "next/navigation";
import { creationTools } from "@/features/ecommerce/creation-tools";
import { photoTools } from "@/features/ecommerce/photo-tools";

/** 工具内容由共享布局保留，路由只校验工具地址。 */
export default async function ToolPage({ params }: { params: Promise<{ mode: string }> }) {
    const { mode } = await params;
    if (![...creationTools, ...photoTools].some(tool => tool.key === mode)) notFound();
    return null;
}
