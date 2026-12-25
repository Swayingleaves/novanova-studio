import type { HomepageShowcase } from "@/services/api/server-content";

export const homepageTargetPaths: Record<HomepageShowcase["targetType"], string> = {
    image: "/image",
    video: "/video",
    canvas: "/canvas",
    asset: "/assets",
};

export function getHomepageTargetPath(targetType: HomepageShowcase["targetType"]) {
    return homepageTargetPaths[targetType];
}
