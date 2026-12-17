import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { pathInSpace } from "@/features/team/space-path";

export default async function ViralClonePage() {
    const teamSlug = (await headers()).get("x-novanova-team-slug");
    redirect(pathInSpace("/viral-clone/tools/singleShot", teamSlug));
}
