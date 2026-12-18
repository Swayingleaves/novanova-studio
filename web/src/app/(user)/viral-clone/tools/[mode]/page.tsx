import { notFound } from "next/navigation";
import { viralCloneModes } from "@/features/viral-clone/modes";

/** 工具内容由共享布局保留，路由仅校验模式标识。 */
export default async function ViralCloneModePage({ params }: { params: Promise<{ mode: string }> }) {
    const { mode } = await params;
    if (!viralCloneModes.some((item) => item.key === mode)) {
        notFound();
    }
    return null;
}
