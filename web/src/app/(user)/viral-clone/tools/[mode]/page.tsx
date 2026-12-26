import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { viralCloneModes } from "@/features/viral-clone/modes";

/** 工具内容由共享布局保留，路由仅校验模式标识并将历史 multiShot 跳转至统一的短视频一键复刻。 */
export default async function ViralCloneModePage({ params }: { params: Promise<{ mode: string }> }) {
    const { mode } = await params;
    if (mode === "multiShot") {
        const teamSlug = (await headers()).get("x-novanova-team-slug");
        redirect(teamSlug ? `/team/${teamSlug}/viral-clone/tools/singleShot` : "/viral-clone/tools/singleShot");
    }
    if (!viralCloneModes.some((item) => item.key === mode)) {
        notFound();
    }
    return null;
}
