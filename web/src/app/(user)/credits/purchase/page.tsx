"use client";

import { creditAmount, creditText } from "@/shared/lib/credit-amounts";

import { useTranslation } from "@/features/locale/use-translation";

import { Alert, App, Button, Empty, Modal, QRCode, Skeleton, Tag } from "antd";
import { ArrowLeft, CheckCircle2, Clock, ExternalLink, Gift, ImageIcon, Info, LoaderCircle, QrCode, ScanLine, ShoppingCart, Sparkles, Ticket, Video, XCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { getCurrentUserInfo } from "@/services/api/server-auth";
import { acknowledgeFirstPurchaseBonus, cancelCreditOrder, createCreditPurchaseOrder, createImagePassOrder, getCreditPurchaseOrderStatus, getCreditPurchasePayment, getFirstPurchaseBonusStatus, listCreditProducts, listImagePassProducts } from "@/services/api/server-credits";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { estimateCreationQuantity, minimumCreationPrices } from "@/features/credits/creation-estimate";
import { firstPurchaseBonusCredits, firstPurchaseBonusYuan, firstPurchaseEffectiveBonus, firstPurchaseTotalCredits, isExactBonusYuan } from "@/features/credits/first-purchase-bonus";
import { formatImagePassBriefScope, partitionImagePassAllowedModels } from "@/features/credits/image-pass";
import { ImagePassRuleModal, type ImagePassRuleDetail } from "@/features/credits/image-pass-rule-modal";
import { invalidateMyImagePass, useMyImagePass } from "@/features/credits/use-my-image-pass";
import { selectableModelsByCapability, useConfigStore, useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { useSpaceBrand } from "@/features/team/use-space-brand";
import Link, { useSearchParams } from "@/shared/lib/team-navigation";
import { cn } from "@/shared/lib/utils";

import { FirstPurchaseBonusModal } from "./first-purchase-bonus-modal";
import { useSiteSettingsStore } from "@/features/site-settings/stores/use-site-settings-store";

/** 从官方原图中展示绿色支付标识，保留原始颜色、透明度和比例。 */
function WechatPaymentIcon({ className }: { className: string }) {
    return (
        <svg viewBox="0 0 324 273" width={32} height={32} overflow="hidden" className={className} aria-hidden="true" focusable="false">
            <image href="/payment/wechat-pay.png" width={1152} height={468} />
        </svg>
    );
}

/**
 * 计算距目标时间的剩余秒数。
 *
 * @param target 目标时间文本
 * @returns 剩余秒数，时间无效或已过期时为 0
 */
function secondsUntil(target: string) {
    if (!target) return 0;
    const remaining = new Date(target).getTime() - Date.now();
    return Number.isNaN(remaining) ? 0 : Math.max(0, Math.floor(remaining / 1000));
}

/**
 * 渲染站内积分商品购买页面。
 *
 * @returns 积分商品和支付方式页面
 */
export default function CreditPurchasePage() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const searchParams = useSearchParams();
    const brand = useSpaceBrand();
    const setUser = useUserStore((state) => state.setUser);
    const user = useUserStore((state) => state.user);
    const creditStoreUrl = useSiteSettingsStore((state) => state.settings.creditStoreUrl);

    useEffect(() => {
        void useSiteSettingsStore.getState().refresh();
    }, []);
    const queryClient = useQueryClient();
    const configHydrated = useConfigStore((state) => state.hydrated);
    const modelConfig = useEffectiveConfig();
    const creationPrices = useMemo(() => configHydrated ? minimumCreationPrices(modelConfig) : null, [configHydrated, modelConfig]);
    const availableImageModels = useMemo(
        () => (configHydrated ? selectableModelsByCapability(modelConfig, "image") : undefined),
        [configHydrated, modelConfig],
    );
    const isImagePassUnavailable = (passProduct: { allowedModels?: string[] | null }) => {
        const partitioned = partitionImagePassAllowedModels(passProduct.allowedModels, availableImageModels);
        return !partitioned.unlimited && partitioned.activeModels.length === 0;
    };
    const [selectedChoice, setSelectedChoice] = useState<{ kind: "credit" | "image_pass"; id: number } | null>(null);
    const [ruleModalDetail, setRuleModalDetail] = useState<ImagePassRuleDetail | null>(null);
    const [preferredPaymentMethod, setPreferredPaymentMethod] = useState<"alipay" | "wechat">("alipay");
    const [orderPaymentMethod, setOrderPaymentMethod] = useState("alipay");
    const submittingRef = useRef(false);
    const [submitting, setSubmitting] = useState(false);
    const [openingPayment, setOpeningPayment] = useState(false);
    const [orderNo, setOrderNo] = useState(() => searchParams.get("orderNo") || "");
    const [paymentUrl, setPaymentUrl] = useState("");
    const [paymentPriceAmount, setPaymentPriceAmount] = useState("");
    const [expiresAt, setExpiresAt] = useState("");
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [remainingSeconds, setRemainingSeconds] = useState(0);
    const [bonusDismissed, setBonusDismissed] = useState(false);
    const [bonusManuallyOpened, setBonusManuallyOpened] = useState(false);

    // 首充赠送只在平台空间生效；团队空间直接跳过请求，避免无意义的 403。
    const bonusQuery = useQuery({
        queryKey: ["first-purchase-bonus"],
        queryFn: getFirstPurchaseBonusStatus,
        enabled: Boolean(user) && !brand.isTeam,
        staleTime: 30_000,
    });
    const bonusStatus = bonusQuery.data;
    // 无资格或未开启时按 0 比例参与计算，商品卡自然不显示赠送信息。
    const bonusPercent = bonusStatus?.eligible ? bonusStatus.percent : "0";

    const productsQuery = useQuery({
        queryKey: ["credit-products"],
        queryFn: listCreditProducts,
        staleTime: 60_000,
    });
    const imagePassProductsQuery = useQuery({
        queryKey: ["image-pass-products"],
        queryFn: listImagePassProducts,
        enabled: !brand.isTeam,
        staleTime: 60_000,
    });
    const myImagePassQuery = useMyImagePass();
    const myPass = myImagePassQuery.data;

    const products = productsQuery.data?.products || [];
    const paymentMethodsLoaded = productsQuery.isSuccess;
    const availablePaymentMethods = productsQuery.data?.availablePaymentMethods ?? [];
    const alipayAvailable = availablePaymentMethods.includes("alipay");
    const wechatAvailable = availablePaymentMethods.includes("wechat");
    const activePaymentMethod: "alipay" | "wechat" | null =
        preferredPaymentMethod === "alipay" && alipayAvailable
            ? "alipay"
            : preferredPaymentMethod === "wechat" && wechatAvailable
              ? "wechat"
              : alipayAvailable
                ? "alipay"
                : wechatAvailable
                  ? "wechat"
                  : null;
    const imagePassProducts = imagePassProductsQuery.data?.products || [];
    const selectedProduct = useMemo(
        () => (selectedChoice?.kind === "credit" ? products.find((product) => product.id === selectedChoice.id) || null : null),
        [products, selectedChoice],
    );
    const selectedImagePassProduct = useMemo(
        () => (selectedChoice?.kind === "image_pass" ? imagePassProducts.find((product) => product.id === selectedChoice.id) || null : null),
        [imagePassProducts, selectedChoice],
    );
    // 商品自带赠送与首充赠送取较大者，摘要与商品卡使用同一口径。
    const selectedEffectiveBonus = selectedProduct ? firstPurchaseEffectiveBonus(selectedProduct.bonusCredits, selectedProduct.priceAmount, bonusPercent) : creditAmount(0);

    // 支付宝交易是在二维码页面被加载的那一刻才创建的，二维码没展示过就查单只会反复拿到“交易不存在”。
    const paymentShownRef = useRef(false);
    const notifiedPaidOrderRef = useRef<string>("");
    const orderStatusQuery = useQuery({
        queryKey: ["credit-purchase-order", orderNo],
        queryFn: () => getCreditPurchaseOrderStatus(orderNo),
        enabled: Boolean(orderNo),
        refetchInterval: (query) => {
            if (!paymentShownRef.current || !isModalOpen) return false;
            const status = query.state.data?.status;
            if (status === "paid" || status === "closed" || status === "cancelled") return false;
            return 2500;
        },
    });
    const orderStatus = orderStatusQuery.data;
    // 已有订单的渠道与当前准备购买时选择的渠道分别保存，避免切换选项后显示错二维码。
    const isWechatPayment = (orderStatus?.paymentMethod || orderPaymentMethod) === "wechat";
    const scanPayTitle = translate(isWechatPayment ? "credits.wechatScanPay" : "credits.alipayScanPay");
    // 到账总额包含首充赠送，bonusCredits 为 0 时与订单积分一致。
    const paidTotalCredits = creditAmount(orderStatus?.credits || 0).add(creditAmount(orderStatus?.bonusCredits || 0));
    const paidIsImagePass = orderStatus?.productType === "image_pass";
    const paidHasGiftImagePass = !paidIsImagePass && Boolean(orderStatus?.productName);
    const paidSuccessText = paidIsImagePass
        ? `「${orderStatus?.productName || "生图畅享卡"}」已开通生效！${paidTotalCredits.gt(0) ? ` 附赠 ${creditText(paidTotalCredits)} 积分已到账。` : ""}`
        : paidHasGiftImagePass
          ? `${translate("credits.paymentSuccessDescription", { value0: creditText(paidTotalCredits) })}，附赠「${orderStatus?.productName}」已开通生效！`
          : translate("credits.paymentSuccessDescription", { value0: creditText(paidTotalCredits) });

    useEffect(() => {
        if (selectedChoice !== null) return;
        if (products.length) {
            setSelectedChoice({ kind: "credit", id: products[0].id });
        } else {
            const firstAvailablePass = imagePassProducts.find((item) => {
                const blocked = Boolean(myPass?.hasActivePass && myPass.productId !== item.id);
                return !blocked && !isImagePassUnavailable(item);
            });
            if (firstAvailablePass) {
                setSelectedChoice({ kind: "image_pass", id: firstAvailablePass.id });
            }
        }
    }, [products, imagePassProducts, selectedChoice, myPass, availableImageModels]);

    useEffect(() => {
        const returnedOrderNo = searchParams.get("orderNo") || "";
        if (returnedOrderNo && returnedOrderNo !== orderNo) setOrderNo(returnedOrderNo);
    }, [orderNo, searchParams]);

    useEffect(() => {
        if (orderStatus?.status !== "paid" || !orderStatus.orderNo) return;
        void getCurrentUserInfo({ scope: "platform" })
            .then(setUser)
            .catch(() => undefined);
        void bonusQuery.refetch();
        if (orderStatus.productType === "image_pass" || orderStatus.productName) {
            void invalidateMyImagePass(queryClient);
        }
        if (notifiedPaidOrderRef.current !== orderStatus.orderNo) {
            notifiedPaidOrderRef.current = orderStatus.orderNo;
            message.success(paidSuccessText);
        }
        if (!isModalOpen) return;
        const timer = window.setTimeout(() => {
            setIsModalOpen(false);
            paymentShownRef.current = false;
            setPaymentUrl("");
        }, 1200);
        return () => window.clearTimeout(timer);
    }, [orderStatus?.status, orderStatus?.orderNo, orderStatus?.productType, paidSuccessText, isModalOpen, setUser, message, queryClient]);

    // 计算订单过期倒计时
    useEffect(() => {
        if (!isModalOpen || !expiresAt) return;
        setRemainingSeconds(secondsUntil(expiresAt));
        const timer = setInterval(() => {
            const current = secondsUntil(expiresAt);
            setRemainingSeconds(current);
            if (current <= 0) clearInterval(timer);
        }, 1000);
        return () => clearInterval(timer);
    }, [isModalOpen, expiresAt]);

    const minutes = Math.floor(remainingSeconds / 60);
    const seconds = remainingSeconds % 60;
    const timeLeftText = `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;

    const applyPayment = (response: { paymentMethod: string; paymentUrl: string; priceAmount: string; expiresAt: string }, fallbackPriceAmount = "") => {
        setOrderPaymentMethod(response.paymentMethod);
        setPaymentUrl(response.paymentUrl || "");
        paymentShownRef.current = Boolean(response.paymentUrl);
        setPaymentPriceAmount(response.priceAmount || fallbackPriceAmount);
        setExpiresAt(response.expiresAt || "");
        setRemainingSeconds(secondsUntil(response.expiresAt || ""));
        setIsModalOpen(true);
    };

    // 二维码一出现就开始轮询；取消后支付地址被清空，轮询自然停止。
    useEffect(() => {
        if (!paymentUrl || !orderNo) return;
        void orderStatusQuery.refetch();
    }, [paymentUrl, orderNo]);

    const submitOrder = async () => {
        if (submittingRef.current) return;
        if (!selectedProduct && !selectedImagePassProduct) return;
        if (selectedImagePassProduct && isImagePassUnavailable(selectedImagePassProduct)) return;
        if (!activePaymentMethod) return;
        submittingRef.current = true;
        setSubmitting(true);
        try {
            const response = selectedImagePassProduct
                ? await createImagePassOrder({ productId: selectedImagePassProduct.id, paymentMethod: activePaymentMethod })
                : await createCreditPurchaseOrder({ productId: selectedProduct!.id, paymentMethod: activePaymentMethod });
            setOrderNo(response.orderNo);
            applyPayment(response, selectedImagePassProduct?.priceAmount || selectedProduct?.priceAmount || "");
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("credits.paymentFailed"));
        } finally {
            submittingRef.current = false;
            setSubmitting(false);
        }
    };

    // 刷新页面或从支付宝跳回后手里没有支付地址，按订单号重新签发一次。
    const openPayment = async () => {
        if (paymentUrl) {
            setIsModalOpen(true);
            return;
        }
        if (!orderNo) return;
        setOpeningPayment(true);
        try {
            applyPayment(await getCreditPurchasePayment(orderNo));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("credits.paymentFailed"));
        } finally {
            setOpeningPayment(false);
        }
    };

    // 关掉二维码等于放弃本次支付：二次确认后把订单置为已取消，避免留下没人付的待支付单。
    // 已支付/确认中/已关闭/已取消的订单只关窗口；状态还没取回来时按待支付处理，避免漏掉取消。
    const closePaymentModal = () => {
        const status = orderStatus?.status;
        if (status === "paid" || status === "processing" || status === "closed" || status === "cancelled") {
            setIsModalOpen(false);
            return;
        }
        modal.confirm({
            title: translate("credits.cancelPaymentTitle"),
            content: translate("credits.cancelPaymentDescription"),
            okText: translate("credits.cancelPaymentConfirm"),
            cancelText: translate("credits.cancelPaymentKeep"),
            okButtonProps: { danger: true },
            centered: true,
            onOk: async () => {
                if (!orderNo) {
                    setIsModalOpen(false);
                    return;
                }
                try {
                    await cancelCreditOrder(orderNo);
                    paymentShownRef.current = false;
                    setPaymentUrl("");
                    setIsModalOpen(false);
                    await orderStatusQuery.refetch();
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("credits.cancelPaymentFailed"));
                }
            },
        });
    };

    const statusMessage =
        orderStatus?.status === "paid"
            ? translate("credits.paymentSuccess")
            : orderStatus?.status === "cancelled"
              ? translate("credits.orderCancelled")
              : orderStatus?.status === "closed"
                ? translate("credits.paymentExpired")
                : orderStatus?.status === "processing"
                  ? translate("credits.paymentProcessing")
                  : translate("credits.paymentPending");

    return (
        <main className="studio-page h-full overflow-auto">
            <div className="mx-auto w-full max-w-[1200px] px-4 py-5 sm:px-6 lg:px-8">
                <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--studio-line)] pb-5">
                    <div className="flex items-center gap-3">
                        <Link
                            href="/credits"
                            className="grid size-10 place-items-center rounded-md text-[var(--studio-muted)] transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-action)]"
                            aria-label={translate("credits.backToCredits")}
                            title={translate("credits.backToCredits")}
                        >
                            <ArrowLeft className="size-4" />
                        </Link>
                        <div>
                            <h1 className="flex items-center gap-2 text-xl font-semibold text-[var(--studio-ink)]">
                                <ShoppingCart className="size-5 text-[var(--studio-primary)]" />
                                {translate("credits.buyCredits")}
                            </h1>
                            <p className="mt-1 text-sm text-[var(--studio-muted)]">{translate("credits.creditPurchaseDescription")}</p>
                        </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Link href="/credits/redeem">
                            <Button icon={<Ticket className="size-4" />}>{translate("credits.redeemCredits")}</Button>
                        </Link>
                        {bonusStatus?.eligible ? (
                            <Button icon={<Gift className="size-4" />} onClick={() => setBonusManuallyOpened(true)}>
                                {translate("credits.firstPurchaseBonusEntry")}
                            </Button>
                        ) : null}
                        {creditStoreUrl ? (
                            <a href={creditStoreUrl} target="_blank" rel="noreferrer">
                                <Button icon={<ExternalLink className="size-4" />}>{translate("credits.purchaseInNewWindow")}</Button>
                            </a>
                        ) : null}
                    </div>
                </header>

                {productsQuery.isError ? (
                    <Alert
                        className="mt-5"
                        type="error"
                        showIcon
                        title={translate("credits.failedToLoadProducts")}
                        action={
                            <Button size="small" onClick={() => void productsQuery.refetch()}>
                                {translate("credits.reload")}
                            </Button>
                        }
                    />
                ) : null}

                <section className="mt-6" aria-labelledby="credit-product-title">
                    <div className="mb-3 flex items-end justify-between gap-3">
                        <div>
                            <h2 id="credit-product-title" className="text-base font-semibold text-[var(--studio-ink)]">
                                {translate("credits.selectCreditProduct")}
                            </h2>
                            <p className="mt-1 text-sm text-[var(--studio-muted)]">{translate("credits.paidCreditsNeverExpire")}</p>
                        </div>
                        <span className="text-sm text-[var(--studio-muted)]">{translate("credits.platformWallet")}</span>
                    </div>
                    {productsQuery.isLoading ? (
                        <div className="grid gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
                            {[1, 2, 3, 4].map((item) => (
                                <Skeleton key={item} active paragraph={{ rows: 2 }} />
                            ))}
                        </div>
                    ) : products.length ? (
                        <div className="grid gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
                            {products.map((product) => {
                                const selected = selectedChoice?.kind === "credit" && selectedChoice.id === product.id;
                                const productBonus = creditAmount(product.bonusCredits);
                                const firstBonusCredits = firstPurchaseBonusCredits(product.priceAmount, bonusPercent);
                                // 商品自带赠送与首充赠送取较大者，不叠加，与后端结算口径一致。
                                const effectiveBonus = firstPurchaseEffectiveBonus(product.bonusCredits, product.priceAmount, bonusPercent);
                                const totalCredits = firstPurchaseTotalCredits(product.credits, product.bonusCredits, product.priceAmount, bonusPercent);
                                const images = estimateCreationQuantity(totalCredits, creationPrices?.image, translate.locale);
                                const seconds = estimateCreationQuantity(totalCredits, creationPrices?.videoSecond, translate.locale);
                                const firstBonusWins = firstBonusCredits.gt(productBonus);
                                return (
                                    <div
                                        key={product.id}
                                        role="button"
                                        tabIndex={0}
                                        aria-pressed={selected}
                                        onClick={() => setSelectedChoice({ kind: "credit", id: product.id })}
                                        onKeyDown={(event) => {
                                            if (event.target !== event.currentTarget) return;
                                            if (event.key === "Enter" || event.key === " ") {
                                                event.preventDefault();
                                                setSelectedChoice({ kind: "credit", id: product.id });
                                            }
                                        }}
                                        className={cn(
                                            "group relative flex min-h-[190px] cursor-pointer flex-col overflow-visible rounded-[20px] border-2 p-6 pt-8 text-left transition duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-action)]",
                                            selected
                                                ? "border-[var(--studio-action)] bg-[var(--studio-surface-soft)] shadow-[0_0_0_1px_var(--studio-action),0_0_28px_color-mix(in_srgb,var(--studio-action)_38%,transparent)]"
                                                : "border-[var(--studio-line-strong)] bg-[var(--studio-surface)] hover:border-[var(--studio-action)] hover:shadow-[0_0_22px_color-mix(in_srgb,var(--studio-action)_24%,transparent)]",
                                        )}
                                    >
                                        {effectiveBonus.gt(0) ? (
                                            <span className="absolute -top-4 right-4 z-10 inline-flex items-center gap-1.5 rounded-full border border-[var(--studio-action)] bg-[var(--studio-action)] px-4 py-2 text-sm font-semibold text-[var(--studio-action-foreground)] shadow-[0_0_20px_color-mix(in_srgb,var(--studio-action)_55%,transparent)]">
                                                <Gift className="size-3.5" aria-hidden />
                                                {firstBonusWins
                                                    ? translate(isExactBonusYuan(firstPurchaseBonusYuan(firstBonusCredits), firstBonusCredits) ? "credits.firstPurchaseBonusCardExtra" : "credits.firstPurchaseBonusCardExtraApprox", {
                                                          value0: creditText(firstPurchaseBonusYuan(firstBonusCredits)),
                                                      })
                                                    : translate("credits.bonusCreditsLabel", { value0: creditText(productBonus) })}
                                            </span>
                                        ) : null}
                                        <div className="flex items-start justify-between gap-3">
                                            <div>
                                                <div className="flex items-center gap-2 text-4xl font-bold leading-none tracking-tight tabular-nums">
                                                    {effectiveBonus.gt(0) ? (
                                                        <>
                                                            <span className="text-[var(--studio-muted)] line-through decoration-[var(--studio-muted)]">{creditText(product.credits)}</span>
                                                            <span className="text-2xl text-[var(--studio-action)]" aria-hidden>
                                                                →
                                                            </span>
                                                            <span className="text-[var(--studio-ink)]">{creditText(totalCredits)}</span>
                                                        </>
                                                    ) : (
                                                        <span className="text-[var(--studio-ink)]">{creditText(product.credits)}</span>
                                                    )}
                                                </div>
                                                <div className="mt-2 text-base text-[var(--studio-text)]">{translate("credits.creditsUnit")}</div>
                                            </div>
                                            {selected ? <CheckCircle2 className="mt-1 size-5 shrink-0 text-[var(--studio-action)]" aria-label={translate("credits.selected")} /> : null}
                                        </div>
                                        <div className="mt-4 flex items-center gap-2 text-base">
                                            <span className="text-xl font-bold tabular-nums text-[var(--studio-action)]">¥ {product.priceAmount}</span>
                                        </div>
                                        <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
                                            <span className="relative isolate inline-flex rounded-full border border-[var(--studio-primary-line)] px-3 py-1.5 text-sm font-semibold text-[var(--studio-action)] before:absolute before:inset-0 before:-z-10 before:rounded-full before:bg-current before:opacity-15">
                                                {translate("credits.totalCreditsLabel", { value0: creditText(totalCredits) })}
                                            </span>
                                        </div>
                                        {product.giftImagePass ? (
                                            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] px-3 py-2 text-xs text-[var(--studio-ink)]">
                                                <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                                                    <Sparkles className="size-3.5 shrink-0 text-[var(--studio-primary)]" aria-hidden />
                                                    <span className="truncate">
                                                        赠「{product.giftImagePass.name}」（{product.giftImagePass.durationDays}天 · 每日{product.giftImagePass.dailyLimit}张）
                                                    </span>
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        setRuleModalDetail({
                                                            name: product.giftImagePass!.name,
                                                            description: product.giftImagePass!.description,
                                                            durationDays: product.giftImagePass!.durationDays,
                                                            dailyLimit: product.giftImagePass!.dailyLimit,
                                                            allowedModels: product.giftImagePass!.allowedModels,
                                                            maxResolution: product.giftImagePass!.maxResolution,
                                                        });
                                                    }}
                                                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-xs! font-medium text-[var(--studio-action)]! hover:underline"
                                                >
                                                    <Info className="size-3.5" aria-hidden />
                                                    规则详情
                                                </button>
                                            </div>
                                        ) : null}
                                        {images || seconds ? (
                                            <div className="mt-4 grid w-full gap-2 border-t border-[var(--studio-line)] pt-3 text-sm text-[var(--studio-text)]">
                                                {images ? (
                                                    <span className="flex items-center gap-2">
                                                        <ImageIcon className="size-4 shrink-0 text-[var(--studio-muted)]" aria-hidden />
                                                        <span>{translate("credits.estimatedCreation")} <strong className="font-semibold tabular-nums text-[var(--studio-ink)]">{translate("credits.estimatedImages", { count: images })}</strong></span>
                                                    </span>
                                                ) : null}
                                                {seconds ? (
                                                    <span className="flex items-center gap-2">
                                                        <Video className="size-4 shrink-0 text-[var(--studio-muted)]" aria-hidden />
                                                        <span>{translate(images ? "credits.alternativeCreation" : "credits.estimatedCreation")} <strong className="font-semibold tabular-nums text-[var(--studio-ink)]">{translate("credits.estimatedVideoSeconds", { count: seconds })}</strong></span>
                                                    </span>
                                                ) : null}
                                            </div>
                                        ) : null}
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="border border-dashed border-[var(--studio-line)] px-6 py-12">
                            <Empty description={translate("credits.noProducts")} />
                        </div>
                    )}
                    {products.length && (creationPrices?.image || creationPrices?.videoSecond) ? (
                        <p className="mt-4 text-xs leading-5 text-[var(--studio-muted)]">{translate("credits.creationEstimateNote")}</p>
                    ) : null}
                </section>

                {!brand.isTeam && (imagePassProducts.length > 0 || myPass?.hasActivePass) ? (
                    <section className="mt-8 border-t border-[var(--studio-line)] pt-6" aria-labelledby="image-pass-product-title">
                        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                            <div>
                                <h2 id="image-pass-product-title" className="flex items-center gap-2 text-base font-semibold text-[var(--studio-ink)]">
                                    <Sparkles className="size-4 text-[var(--studio-primary)]" />
                                    <span>生图畅享卡</span>
                                </h2>
                                <p className="mt-1 text-sm text-[var(--studio-muted)]">
                                    有效期内每日生图免扣积分（超出当日上限后自动按积分计费），不支持触发/消耗首充赠送
                                </p>
                            </div>
                            {myPass?.hasActivePass ? (
                                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] px-3 py-1.5 text-xs text-[var(--studio-ink)]">
                                    <span className="font-semibold">当前生效：{myPass.productName}</span>
                                    <span>· 今日剩余 {myPass.remainingToday} / {myPass.dailyLimit} 张</span>
                                    {myPass.expiresAt ? <span>· 到期 {new Date(myPass.expiresAt).toLocaleDateString("zh-CN")}</span> : null}
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setRuleModalDetail({
                                                name: myPass.productName || "生图畅享卡",
                                                dailyLimit: myPass.dailyLimit,
                                                usedToday: myPass.usedToday,
                                                remainingToday: myPass.remainingToday,
                                                allowedModels: myPass.allowedModels,
                                                maxResolution: myPass.maxResolution,
                                                expiresAt: myPass.expiresAt,
                                            })
                                        }
                                        className="ml-1 inline-flex cursor-pointer items-center gap-1 text-xs! font-medium text-[var(--studio-action)]! hover:underline"
                                    >
                                        <Info className="size-3.5" aria-hidden />
                                        规则详情
                                    </button>
                                </div>
                            ) : null}
                        </div>
                        {imagePassProducts.length ? (
                            <div className="grid gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
                                {imagePassProducts.map((passProduct) => {
                                    const selected = selectedChoice?.kind === "image_pass" && selectedChoice.id === passProduct.id;
                                    const isRenewal = Boolean(myPass?.hasActivePass && myPass.productId === passProduct.id);
                                    const blockedByOtherActive = Boolean(myPass?.hasActivePass && myPass.productId !== passProduct.id);
                                    const noAvailableModels = isImagePassUnavailable(passProduct);
                                    const cardDisabled = blockedByOtherActive || noAvailableModels;
                                    const giftCredits = creditAmount(passProduct.bonusCredits || 0);
                                    const briefScope = formatImagePassBriefScope(passProduct, availableImageModels);
                                    return (
                                        <div
                                            key={passProduct.id}
                                            role="button"
                                            tabIndex={cardDisabled ? -1 : 0}
                                            aria-disabled={cardDisabled}
                                            aria-pressed={selected}
                                            onClick={() => {
                                                if (!cardDisabled) {
                                                    setSelectedChoice({ kind: "image_pass", id: passProduct.id });
                                                }
                                            }}
                                            onKeyDown={(event) => {
                                                if (event.target !== event.currentTarget || cardDisabled) return;
                                                if (event.key === "Enter" || event.key === " ") {
                                                    event.preventDefault();
                                                    setSelectedChoice({ kind: "image_pass", id: passProduct.id });
                                                }
                                            }}
                                            className={cn(
                                                "group relative flex min-h-[200px] flex-col overflow-visible rounded-[20px] border-2 p-6 pt-7 text-left transition duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-action)]",
                                                cardDisabled
                                                    ? "cursor-not-allowed border-[var(--studio-line)] bg-[var(--studio-surface)] opacity-60"
                                                    : selected
                                                      ? "cursor-pointer border-[var(--studio-action)] bg-[var(--studio-surface-soft)] shadow-[0_0_0_1px_var(--studio-action),0_0_28px_color-mix(in_srgb,var(--studio-action)_38%,transparent)]"
                                                      : "cursor-pointer border-[var(--studio-line-strong)] bg-[var(--studio-surface)] hover:border-[var(--studio-action)] hover:shadow-[0_0_22px_color-mix(in_srgb,var(--studio-action)_24%,transparent)]",
                                            )}
                                        >
                                            {isRenewal ? (
                                                <span className="absolute -top-3.5 right-4 z-10 inline-flex items-center gap-1 rounded-full border border-[var(--studio-action)] bg-[var(--studio-action)] px-3.5 py-1 text-xs font-semibold text-[var(--studio-action-foreground)]">
                                                    续费顺延 +{passProduct.durationDays} 天
                                                </span>
                                            ) : giftCredits.gt(0) ? (
                                                <span className="absolute -top-3.5 right-4 z-10 inline-flex items-center gap-1 rounded-full border border-[var(--studio-action)] bg-[var(--studio-action)] px-3.5 py-1 text-xs font-semibold text-[var(--studio-action-foreground)]">
                                                    <Gift className="size-3.5" aria-hidden />
                                                    附赠 {creditText(giftCredits)} 积分
                                                </span>
                                            ) : null}
                                            <div className="flex items-start justify-between gap-3">
                                                <div>
                                                    <div className="text-lg font-bold text-[var(--studio-ink)]">{passProduct.name}</div>
                                                    <div className="mt-1 text-sm text-[var(--studio-muted)]">
                                                        有效期 {passProduct.durationDays} 天 · 每日上限 {passProduct.dailyLimit} 张
                                                    </div>
                                                </div>
                                                {selected && !cardDisabled ? <CheckCircle2 className="mt-1 size-5 shrink-0 text-[var(--studio-action)]" aria-label={translate("credits.selected")} /> : null}
                                            </div>
                                            {passProduct.description ? (
                                                <p className="mt-3 line-clamp-2 text-xs leading-5 text-[var(--studio-muted)]">
                                                    {passProduct.description}
                                                </p>
                                            ) : null}
                                            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--studio-text)]">
                                                <span>适用范围：{briefScope}</span>
                                                <button
                                                    type="button"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        setRuleModalDetail({
                                                            name: passProduct.name,
                                                            description: passProduct.description,
                                                            priceAmount: passProduct.priceAmount,
                                                            durationDays: passProduct.durationDays,
                                                            dailyLimit: passProduct.dailyLimit,
                                                            allowedModels: passProduct.allowedModels,
                                                            maxResolution: passProduct.maxResolution,
                                                            bonusCredits: passProduct.bonusCredits,
                                                        });
                                                    }}
                                                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-xs! font-medium text-[var(--studio-action)]! hover:underline"
                                                >
                                                    <Info className="size-3.5" aria-hidden />
                                                    规则详情
                                                </button>
                                            </div>
                                            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4">
                                                <span className="text-2xl font-bold tabular-nums text-[var(--studio-action)]">¥ {passProduct.priceAmount}</span>
                                                {noAvailableModels ? (
                                                    <span className="text-xs text-[var(--studio-muted)]">适用模型暂不可用</span>
                                                ) : blockedByOtherActive ? (
                                                    <span className="text-xs text-[var(--studio-muted)]">当前卡到期后可更换</span>
                                                ) : null}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        ) : null}
                    </section>
                ) : null}

                <section className="mt-8 border-t border-[var(--studio-line)] pt-6" aria-labelledby="payment-method-title">
                    <div className="mb-3">
                        <h2 id="payment-method-title" className="text-base font-semibold text-[var(--studio-ink)]">
                            {translate("credits.paymentMethod")}
                        </h2>
                        <p className="mt-1 text-sm text-[var(--studio-muted)]">{translate("credits.paymentRedirectHint")}</p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <button
                            type="button"
                            disabled={!alipayAvailable}
                            aria-pressed={activePaymentMethod === "alipay"}
                            onClick={() => setPreferredPaymentMethod("alipay")}
                            className={cn(
                                "flex min-h-16 items-center gap-3 rounded-lg border px-4 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-action)]",
                                !alipayAvailable
                                    ? "cursor-not-allowed border-[var(--studio-line)] bg-[var(--studio-surface)] opacity-50"
                                    : activePaymentMethod === "alipay"
                                      ? "cursor-pointer border-[var(--studio-action)] bg-[var(--studio-surface-soft)]"
                                      : "cursor-pointer border-[var(--studio-line)] bg-[var(--studio-surface)] hover:border-[var(--studio-action)]",
                            )}
                        >
                            <img src="/payment/alipay.png" alt="支付宝" className={cn("size-9 rounded-md object-contain", !alipayAvailable && "grayscale")} />
                            <span className={cn("min-w-0 flex-1 font-medium", alipayAvailable ? "text-[var(--studio-ink)]" : "text-[var(--studio-muted)]")}>{translate("credits.alipay")}</span>
                            {!alipayAvailable && paymentMethodsLoaded ? (
                                <span className="text-xs text-[var(--studio-muted)]">{translate("credits.paymentMethodDisabled")}</span>
                            ) : activePaymentMethod === "alipay" ? (
                                <CheckCircle2 className="size-5 text-[var(--studio-action)]" />
                            ) : null}
                        </button>
                        <button
                            type="button"
                            disabled={!wechatAvailable}
                            aria-pressed={activePaymentMethod === "wechat"}
                            onClick={() => setPreferredPaymentMethod("wechat")}
                            className={cn(
                                "flex min-h-16 items-center gap-3 rounded-lg border px-4 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-action)]",
                                !wechatAvailable
                                    ? "cursor-not-allowed border-[var(--studio-line)] bg-[var(--studio-surface)] opacity-50"
                                    : activePaymentMethod === "wechat"
                                      ? "cursor-pointer border-[var(--studio-action)] bg-[var(--studio-surface-soft)]"
                                      : "cursor-pointer border-[var(--studio-line)] bg-[var(--studio-surface)] hover:border-[var(--studio-action)]",
                            )}
                        >
                            <WechatPaymentIcon className={cn("size-9 shrink-0", !wechatAvailable && "grayscale")} />
                            <span className={cn("min-w-0 flex-1 font-medium", wechatAvailable ? "text-[var(--studio-ink)]" : "text-[var(--studio-muted)]")}>{translate("credits.wechat")}</span>
                            {!wechatAvailable && paymentMethodsLoaded ? (
                                <span className="text-xs text-[var(--studio-muted)]">{translate("credits.paymentMethodDisabled")}</span>
                            ) : activePaymentMethod === "wechat" ? (
                                <CheckCircle2 className="size-5 text-[var(--studio-action)]" />
                            ) : null}
                        </button>
                    </div>
                    <div className="mt-5 flex flex-col gap-3 border-t border-[var(--studio-line)] pt-5 sm:flex-row sm:items-center sm:justify-between">
                        <div className="text-sm text-[var(--studio-muted)]">
                            {selectedImagePassProduct
                                ? `已选：${selectedImagePassProduct.name}（${selectedImagePassProduct.durationDays}天 · 每日上限 ${selectedImagePassProduct.dailyLimit} 张${creditAmount(selectedImagePassProduct.bonusCredits || 0).gt(0) ? ` · 附赠 ${creditText(selectedImagePassProduct.bonusCredits)} 积分` : ""}），应付 ¥ ${selectedImagePassProduct.priceAmount}`
                                : selectedProduct
                                  ? `${translate("credits.selectedProductSummary", {
                                        value0: creditText(selectedProduct.credits),
                                        value1: selectedEffectiveBonus.isZero() ? "" : ` + ${creditText(selectedEffectiveBonus)} ${translate("credits.creditsUnit")}`,
                                        value2: creditText(creditAmount(selectedProduct.credits).add(selectedEffectiveBonus)),
                                        value3: selectedProduct.priceAmount,
                                    })}${selectedProduct.giftImagePass ? ` + 赠「${selectedProduct.giftImagePass.name}」` : ""}`
                                  : translate("credits.selectProductFirst")}
                        </div>
                        <Button
                            type="primary"
                            size="large"
                            disabled={(!selectedProduct && !selectedImagePassProduct) || Boolean(selectedImagePassProduct && isImagePassUnavailable(selectedImagePassProduct)) || !activePaymentMethod || submitting}
                            loading={submitting}
                            icon={submitting ? <LoaderCircle className="size-4" /> : <ShoppingCart className="size-4" />}
                            onClick={() => void submitOrder()}
                        >
                            {translate("credits.goToPay")}
                        </Button>
                    </div>
                </section>

                {orderNo ? (
                    <section className="mt-8 border-t border-[var(--studio-line)] pt-6" aria-live="polite">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-3">
                                {orderStatus?.status === "paid" ? (
                                    <CheckCircle2 className="size-5 text-[var(--studio-action)]" />
                                ) : orderStatus?.status === "closed" || orderStatus?.status === "cancelled" ? (
                                    <XCircle className="size-5 text-[var(--studio-muted)]" />
                                ) : (
                                    <LoaderCircle className="size-5 animate-spin text-[var(--studio-muted)]" />
                                )}
                                <div>
                                    <h2 className="font-semibold text-[var(--studio-ink)]">{statusMessage}</h2>
                                    <p className="mt-1 text-xs text-[var(--studio-muted)]">
                                        {translate("credits.orderNumber")}: {orderNo}
                                    </p>
                                </div>
                            </div>
                            {orderStatus?.status === "pending" ? (
                                <Button icon={<QrCode className="size-4" />} loading={openingPayment} onClick={() => void openPayment()}>
                                    {scanPayTitle}
                                </Button>
                            ) : null}
                        </div>
                        {orderStatus?.status === "paid" ? <p className="mt-3 text-sm text-[var(--studio-action)]">{paidSuccessText}</p> : null}
                        {orderStatusQuery.isError ? (
                            <Alert
                                className="mt-3"
                                type="warning"
                                showIcon
                                title={translate("credits.orderStatusLoadFailed")}
                                action={
                                    <Button size="small" onClick={() => void orderStatusQuery.refetch()}>
                                        {translate("credits.reload")}
                                    </Button>
                                }
                            />
                        ) : null}
                    </section>
                ) : null}

                {/* 按订单渠道展示支付宝支付页面或微信 Native 二维码。 */}
                <Modal open={isModalOpen} onCancel={closePaymentModal} footer={null} width={380} centered mask={{ closable: true }}>
                    <div className="pt-2 text-center">
                        {orderStatus?.status === "paid" ? (
                            <div className="py-6">
                                <CheckCircle2 className="mx-auto size-14 text-emerald-500" />
                                <h3 className="mt-3 text-xl font-bold text-[var(--studio-ink)]">{translate("credits.paymentSuccess")}</h3>
                                <p className="mt-2 text-sm text-[var(--studio-muted)]">{paidSuccessText}</p>
                                <Button type="primary" className="mt-6 w-full!" onClick={closePaymentModal}>
                                    {translate("credits.closeModal")}
                                </Button>
                            </div>
                        ) : (
                            <div>
                                <div className="flex items-center justify-center gap-2">
                                    {isWechatPayment ? <WechatPaymentIcon className="size-6 shrink-0" /> : <img src="/payment/alipay.png" alt="支付宝" className="size-6 rounded object-contain" />}
                                    <span className="text-base font-semibold text-[var(--studio-ink)]">{scanPayTitle}</span>
                                </div>

                                <div className="mt-3">
                                    <span className="text-sm font-medium text-[var(--studio-muted)]">{translate("credits.price")}</span>
                                    <div className="mt-0.5 text-3xl font-bold tabular-nums text-[var(--studio-ink)]">
                                        <span className="mr-1 text-xl font-semibold">¥</span>
                                        {paymentPriceAmount || selectedImagePassProduct?.priceAmount || selectedProduct?.priceAmount}
                                    </div>
                                </div>

                                <div className="mt-2 flex items-center justify-center gap-1.5 text-xs text-[var(--studio-muted)]">
                                    <Clock className={cn("size-3.5", remainingSeconds > 60 ? "text-amber-500" : "text-rose-500")} />
                                    <span>{remainingSeconds > 0 ? translate("credits.payWithinTime", { value0: timeLeftText }) : translate("credits.orderExpiredHint")}</span>
                                </div>

                                {/* 支付宝前置模式页面把二维码画在视口左上角，尺寸正好等于 qrcode_width（后端 AlipayPaymentProvider.QRCODE_WIDTH=200），
                                    iframe 必须与二维码等大，多出来的空间会全落到右下角、看起来不居中。 */}
                                <div className="relative mx-auto mt-4 flex size-[240px] items-center justify-center rounded-xl border border-[var(--studio-line)] bg-white p-4 shadow-xs">
                                    {paymentUrl ? (
                                        isWechatPayment ? (
                                            <QRCode value={paymentUrl} size={200} marginSize={4} bordered={false} color="#000000" bgColor="#ffffff" />
                                        ) : (
                                            <iframe src={paymentUrl} title={scanPayTitle} className="size-[200px] border-0" scrolling="no" />
                                        )
                                    ) : (
                                        <LoaderCircle className="size-8 animate-spin text-[var(--studio-muted)]" />
                                    )}
                                    {remainingSeconds <= 0 ? (
                                        <div className="absolute inset-0 flex flex-col items-center justify-center rounded-xl bg-white/95 p-4 text-center backdrop-blur-xs">
                                            <XCircle className="mb-2 size-8 text-rose-500" />
                                            <span className="text-xs font-medium text-rose-600">{translate("credits.orderExpiredHint")}</span>
                                        </div>
                                    ) : null}
                                </div>

                                {paymentUrl && !isWechatPayment ? (
                                    <a href={paymentUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-[var(--studio-action)] hover:underline">
                                        <ExternalLink className="size-3" />
                                        {translate("credits.openQrInNewTab")}
                                    </a>
                                ) : null}

                                <div className="mt-4 flex flex-col items-center gap-1">
                                    <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--studio-ink)]">
                                        <ScanLine className="size-3.5 text-[var(--studio-primary)]" />
                                        <span>{translate(isWechatPayment ? "credits.scanWithWechat" : "credits.scanWithAlipay")}</span>
                                    </div>
                                    <span className="text-[11px] text-[var(--studio-muted)]">{translate("credits.autoCloseAfterPaid")}</span>
                                </div>
                            </div>
                        )}
                    </div>
                </Modal>

                {/* 首充赠送引导：自动弹一次，之后可从头部的「首充资格」再次打开 */}
                {!brand.isTeam && bonusStatus?.eligible && (bonusManuallyOpened || (!bonusStatus.noticeSeen && !bonusDismissed)) ? (
                    <FirstPurchaseBonusModal
                        percent={bonusStatus.percent}
                        onClose={() => {
                            setBonusManuallyOpened(false);
                            setBonusDismissed(true);
                            void acknowledgeFirstPurchaseBonus().catch(() => undefined);
                        }}
                    />
                ) : null}

                <ImagePassRuleModal
                    open={Boolean(ruleModalDetail)}
                    detail={ruleModalDetail}
                    onClose={() => setRuleModalDetail(null)}
                />
            </div>
        </main>
    );
}
