"use client";

import type { AgentTimelineItem } from "@/services/api/canvas-agent";
import { useTranslation } from "@/features/locale/use-translation";
import {
    AgentQuestionEchoView,
    resolveAskUserEchoData,
    type QuestionEchoLabels,
} from "@/shared/lib/agent-question-echo";

export { AgentQuestionEchoView };

type AgentQuestionEchoProps = {
    item: AgentTimelineItem;
    className?: string;
};

/** 绑定当前产品语言的 NANA 提问-回答历史回显组件，全站 Agent 聊天框复用。 */
export function AgentQuestionEcho({ item, className }: AgentQuestionEchoProps) {
    const translate = useTranslation();
    const labels: QuestionEchoLabels = {
        askedLabel: translate("chat.questionAskedLabel"),
        formatQuestionCount: (count) => translate("chat.questionCount", { count }),
        resolvedStatus: translate("chat.questionResolved"),
        skippedStatus: translate("chat.questionSkippedStatus"),
        skippedAnswer: translate("chat.questionSkippedAnswer"),
        defaultAnswer: translate("chat.questionDefaultAnswer"),
        recommendedPrefix: translate("chat.questionRecommendedPrefix"),
        answerSeparator: translate("chat.questionAnswerSeparator"),
        formatFallbackQuestion: (index) => translate("chat.questionFallbackTitle", { index }),
    };

    const data = resolveAskUserEchoData(item, labels);
    if (!data) return null;

    return <AgentQuestionEchoView data={data} labels={labels} className={className} />;
}
