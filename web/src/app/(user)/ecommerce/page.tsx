import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { pathInSpace } from "@/features/team/space-path";

export default async function EcommercePage() {
    const teamSlug = (await headers()).get("x-novanova-team-slug");
    redirect(pathInSpace("/ecommerce/tools/productImage", teamSlug));
}
