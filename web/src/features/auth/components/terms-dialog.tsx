"use client";

import { Checkbox, Modal } from "antd";
import { useTranslation } from "@/features/locale/use-translation";

import { usePlatformBrand } from "@/features/team/use-space-brand";

type TermsDialogProps = {
    /** 是否展示协议弹窗 */
    open: boolean;
    /** 关闭弹窗 */
    onClose: () => void;
    /** 从第三方登录打开时，勾选即继续该渠道的授权。 */
    onAgree?: () => void;
    providerName?: string;
};

/** 生效日期，协议内容调整时同步更新。 */
const TERMS_EFFECTIVE_DATE = "2026 年 11 月 13 日";

/** 生成服务协议正文（按当前平台品牌名称动态替换运营方主体）。法务文本只维护中文版本，其他界面语言同样展示此版本。 */
function buildTermsSections(brandName: string): Array<{ title: string; paragraphs: string[] }> {
    return [
    {
        title: "一、协议的范围",
        paragraphs: [
            `本协议是你与 ${brandName} 运营方（以下称「本平台」）之间，就使用本平台提供的 AI 视觉创作服务所订立的协议。你注册、登录或使用本平台任一功能，即视为已阅读并同意本协议的全部内容。`,
            "如你不同意本协议的任何条款，请停止注册或使用本平台。",
        ],
    },
    {
        title: "二、账号与注册",
        paragraphs: [
            "你可以使用用户名或邮箱注册。使用邮箱注册时需通过邮件验证码校验，注册成功后该邮箱同时作为账号标识。",
            "你应保证注册信息真实、准确，并在信息变更后及时更新。因信息不实导致的后果由你自行承担。",
            "账号仅限本人使用，不得出借、转让或售卖。因账号保管不当造成的损失由你自行承担。",
            "团队空间内的成员账号由团队管理员创建和管理，管理员应确保成员已了解并同意本协议。",
        ],
    },
    {
        title: "三、服务内容",
        paragraphs: [
            "本平台提供无限画布、AI 图片与视频生成、参考资源管理、提示词库、素材库、画布助手等创作能力，具体功能以实际提供的版本为准。",
            "平台可能根据业务需要调整、升级或下线部分功能，调整前会通过站内通知等方式告知。",
        ],
    },
    {
        title: "四、积分与付费",
        paragraphs: [
            "平台采用积分制结算 AI 生成任务。积分可通过签到、活动、邀请或购买获得。",
            "签到获得的积分自发放起 24 小时内有效，过期自动失效，不支持补签。",
            "付费购买的积分、订单与发票按购买页面的说明执行。已消耗的积分不支持退还，法律另有规定的除外。",
            "因平台原因导致任务失败且未产出任何内容的，对应积分将退回你的账户。",
        ],
    },
    {
        title: "五、用户内容与生成内容",
        paragraphs: [
            "你上传的参考图、素材、提示词等内容（以下称「用户内容」）的权利归你或原权利人所有。你应确保拥有上传和处理这些内容所需的合法权利。",
            "你授予平台为提供服务所必需的、非独占的存储、传输与处理许可，该许可仅限于向你提供本平台服务的目的。",
            "AI 生成结果的权利归属依适用法律确定。你应自行评估生成结果能否用于商业用途，并在必要时自行取得授权。",
            "你应对使用生成内容所产生的后果负责。",
        ],
    },
    {
        title: "六、使用规范",
        paragraphs: [
            "你不得利用本平台制作、上传或传播下列内容：违反法律法规的内容；侵犯他人知识产权、肖像权、名誉权等合法权益的内容；涉及未成年人色情、暴力或其他有害内容；冒充他人或伪造身份的内容。",
            "你不得恶意批量生成、爬取数据、攻击平台，或以其他方式干扰服务的正常运行。",
            "你不得绕过平台的计费、权限或内容审核机制。",
        ],
    },
    {
        title: "七、知识产权",
        paragraphs: [
            "本平台的软件、界面设计、商标、文档等知识产权归平台所有。",
            "未经书面许可，你不得复制、修改、传播本平台的上述内容，或将其用于商业目的。",
        ],
    },
    {
        title: "八、隐私与数据",
        paragraphs: [
            "平台仅在提供服务所必需的范围内收集与处理你的信息，具体规则见《隐私政策》。",
            "你上传的素材与生成结果保存在平台的对象存储中，可在素材库中管理或删除。删除后平台将按技术条件尽快清除相应数据。",
        ],
    },
    {
        title: "九、服务变更、中断与终止",
        paragraphs: [
            "因系统维护、升级或不可抗力导致的服务中断，平台将尽力提前通知，但不承担因此产生的间接损失。",
            "你违反本协议的，平台有权视情节采取限制功能、暂停或终止账号等措施；情节严重的，将依法移交相关部门处理。",
        ],
    },
    {
        title: "十、免责声明",
        paragraphs: [
            "AI 生成结果具有不确定性，平台不对其准确性、完整性或适用性作出保证。",
            "因你使用生成内容导致的第三方索赔或损失，由你自行承担。",
            "平台对因不可抗力、网络故障、第三方服务故障造成的损失不承担责任。",
        ],
    },
    {
        title: "十一、协议的修改",
        paragraphs: [
            "平台可根据法律法规变化或业务调整修改本协议，修改后会在站内公示。公示后你继续使用本平台，即视为接受修改后的协议。",
        ],
    },
    {
        title: "十二、法律适用与争议解决",
        paragraphs: [
            "本协议的订立、履行与解释适用中华人民共和国法律。",
            "因本协议产生的争议，双方应友好协商解决；协商不成的，任何一方可向平台运营方所在地有管辖权的人民法院提起诉讼。",
        ],
    },
    {
        title: "十三、联系我们",
        paragraphs: [
            "如你对本协议有任何疑问，可通过站内反馈渠道联系平台运营方。",
        ],
    },
    ];
}

/** 服务协议弹窗：登录与注册共用的条款展示。 */
export function TermsDialog({ open, onClose, onAgree, providerName }: TermsDialogProps) {
    const translate = useTranslation();
    const platformBrand = usePlatformBrand();
    const sections = buildTermsSections(platformBrand.name);
    const footer = onAgree && providerName ? (
        <div className="border-t border-[var(--studio-line)] pt-3 text-left">
            <Checkbox checked={false} onChange={(event) => { if (event.target.checked) onAgree(); }}>
                {translate("auth.agreeAndContinueWith", { value0: platformBrand.name, value1: providerName })}
            </Checkbox>
        </div>
    ) : null;

    return (
        <Modal open={open} onCancel={onClose} footer={footer} destroyOnHidden width={640} centered title={`${platformBrand.name} 服务协议`} styles={{ body: { maxHeight: "62vh", overflowY: "auto" } }}>
            <p className="mb-4 text-xs text-[var(--studio-muted)]">生效日期：{TERMS_EFFECTIVE_DATE}</p>
            <div className="space-y-4 text-[13px] leading-relaxed text-[var(--studio-text)]">
                {sections.map((section) => (
                    <section key={section.title}>
                        <h3 className="mb-1 text-sm font-medium text-[var(--studio-ink)]">{section.title}</h3>
                        {section.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
                    </section>
                ))}
            </div>
        </Modal>
    );
}
