package com.novanovastudio.service;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiTaskSources;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.AiTaskDtos.*;
import com.novanovastudio.dto.EcommerceDtos.*;
import com.novanovastudio.repository.EcommerceImageSetRepository;
import com.novanovastudio.repository.EcommerceImageSetRepository.Owner;
import com.novanovastudio.repository.EcommerceImageSetRepository.AttemptRow;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 电商套图分项报价、主视觉确认与独立提交。每笔模型扣费只绑定一次尝试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-15 00:41
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class EcommerceImageSetService {
    private final EcommerceImageSetRepository repository;
    private final CurrentUserProvider users;
    private final EcommerceService ecommerce;
    private final AiTaskService tasks;

    private static final Map<String,String> DIRECTIONS = Map.of(
            "main","拍摄电商主图，完整呈现商品与包装，不添加营销文字。",
            "scene","拍摄真实使用场景，体现商品比例和用途。",
            "detail","只拍摄照片中可验证的商品局部细节，表现材质和工艺。",
            "poster","设计单张营销海报，仅使用商品资料中已提供的文案。");

    /** 校验后的模板和有序参考素材。 */
    private record Prepared(String instruction, List<AiTaskMediaReference> photos) {}

    /**
     * 从登录上下文获取归属，客户端不可指定。
     * @return 当前空间及本人
     */
    private Mono<Owner> owner() {
        return Mono.zip(TeamScope.current(),users.currentUserId()).map(pair -> new Owner(pair.getT1().teamId(),pair.getT2()));
    }

    /**
     * 按归属读取方案。
     * @param owner 当前归属
     * @param id 套图标识
     * @return 当前记录
     */
    private Mono<SetRecord> find(Owner owner, UUID id) {
        return repository.find(owner,id).switchIfEmpty(Mono.error(invalid("套图不存在或无权限")));
    }

    /**
     * 创建前核对工具、模板、权限、模型与素材，白底方案无需模型。
     * @param plan 待执行方案
     * @param anchor 已确认的主视觉素材标识
     * @return 当前可使用的指令和素材
     */
    private Mono<Prepared> prepare(SetPlan plan, String anchor) {
        Input input = plan.input();
        if (!"imageSet".equals(input.toolKey()) || input.count() != 1 || input.designKey() != null || input.logoKey() != null
                || !input.options().isEmpty() || input.storageKeys().stream().distinct().count() != input.storageKeys().size()
                || plan.mainPosition() > plan.items().size()) return Mono.error(invalid("套图参数或主视觉位置无效"));
        boolean generated = plan.items().stream().anyMatch(item -> !"white".equals(item.kind()));
        return ecommerce.configuration("imageSet").flatMap(tool -> {
            Settings settings = tool.settings();
            if (!settings.enabled() || input.version() != tool.version()) throw invalid("套图已下架或配置已更新，请重新选择方案");
            Template template = settings.templates().stream().filter(item -> item.key().equals(input.templateKey())).findFirst()
                    .orElseThrow(() -> invalid("请选择有效的套图风格"));
            if (generated && !settings.models().isEmpty() && !settings.models().contains(input.model())) throw invalid("模型不在套图允许范围内");
            Mono<Void> model = generated ? tasks.requireImageToImage(input.model()) : Mono.empty();
            Flux<AiTaskMediaReference> photos = Flux.fromIterable(input.storageKeys()).concatMap(key -> ecommerce.image(key,"商品照片"));
            if (anchor != null) photos = photos.concatWith(ecommerce.image(anchor,"已确认主视觉"));
            String prompt = settings.instruction() + "\n" + template.instruction()
                    + (anchor == null ? "" : "\n最后一张是已确认主视觉，仅沿用商品特征、色调和光线。")
                    + (input.details() == null ? "" : "\n商品资料：" + JSON.toJSONString(input.details()))
                    + "\n用户要求：" + input.notes();
            return model.thenMany(photos).collectList().map(images -> new Prepared(prompt,images));
        });
    }

    /**
     * 每次只构造一张图，报价和提交共用参数。
     * @param plan 不可变方案
     * @param position 图片位置，从一开始
     * @param prepared 已验证的模板和图片
     * @return 通用模型任务
     */
    private CreateAiTaskRequest request(SetPlan plan, int position, Prepared prepared) {
        SetItem item = plan.items().get(position - 1);
        String prompt = prepared.instruction() + "\n套图第" + position + "张。" + DIRECTIONS.get(item.kind()) + "\n" + item.note();
        return new CreateAiTaskRequest("image",prompt,plan.input().model(),
                Map.of("size",item.size(),"count",1,"quality",plan.input().quality(),"resolution",plan.input().resolution()),
                prepared.photos(),List.of(),AiTaskSources.ECOMMERCE);
    }

    /**
     * 初始报价不创建任何记录。
     * @param plan 已编辑的方案
     * @return 依次排列的预计积分
     */
    public Mono<List<BigDecimal>> quote(SetPlan plan) {
        return prices(plan,null);
    }

    /**
     * 复用同组参考图并按位置报价。
     * @param plan 套图方案
     * @param anchor 可选主视觉引用
     * @return 全部分项参考价格
     */
    private Mono<List<BigDecimal>> prices(SetPlan plan, String anchor) {
        return prepare(plan,anchor).flatMapMany(prepared -> Flux.range(1,plan.items().size()).concatMap(position ->
                "white".equals(plan.items().get(position-1).kind()) ? Mono.just(BigDecimal.ZERO)
                        : tasks.quoteTaskCredits(request(plan,position,prepared)))).collectList();
    }

    /**
     * 幂等地保存方案。重复标识不能套用到不同输入。
     * @param start 创建请求
     * @return 首次保存的方案
     */
    public Mono<SetRecord> start(StartSet start) {
        return owner().flatMap(owner -> repository.find(owner,start.setId())
                .switchIfEmpty(Mono.defer(() -> prepare(start.plan(),null)
                        .then(Mono.defer(() -> repository.insert(owner,start))).then(Mono.defer(() -> find(owner,start.setId())))))
                .filter(record -> record.plan().equals(start.plan()))
                .switchIfEmpty(Mono.error(invalid("该请求已用于其他方案，请重新创建"))));
    }

    /**
     * 查询当前团队内本人的作品，先分页再为结果签发媒体地址。
     * @param status 作品状态
     * @param page 页码，从一开始
     * @return 分页作品与统计
     */
    public Mono<Works<SetSummary>> list(String status, int page) {
        if (page < 1 || !Set.of("", "running", "success", "failed", "canceled", "waiting").contains(status)) {
            return Mono.error(invalid("无效的作品页码或状态"));
        }
        return owner().flatMap(owner -> Mono.zip(
                repository.counts(owner, status),
                repository.list(owner, status, (page - 1L) * 20)
                        .collectList(),
                (counts, items) -> new Works<>(items, counts.total(), counts.active())));
    }

    /**
     * 从通用任务恢复最新进度，查询不触发新的生成。
     * @param id 套图标识
     * @return 方案及每一次独立尝试
     */
    public Mono<SetProgress> progress(UUID id) {
        return owner().flatMap(owner -> find(owner,id).flatMap(record -> repository.attempts(owner,id)
                .concatMap(row -> row.taskId() == null
                        ? Mono.just(new SetAttempt(row.position(),row.attempt(),row.requestId(),row.whiteKey(),null))
                        : tasks.getTask(row.taskId()).map(task -> new SetAttempt(row.position(),row.attempt(),row.requestId(),null,task)))
                .collectList().map(attempts -> new SetProgress(record,attempts))));
    }

    /**
     * 只能采用当前套图主视觉位置的成功素材。主视觉由服务端从任务结果中提取。
     * @param rows 本方案中的历史尝试
     * @param position 主视觉位置
     * @param attempt 用户选中的版本
     * @return 已校验的主视觉标识
     */
    private Mono<String> anchor(List<AttemptRow> rows, int position, int attempt) {
        AttemptRow row = rows.stream().filter(item -> item.position()==position && item.attempt()==attempt).findFirst()
                .orElseThrow(() -> invalid("未找到主视觉版本"));
        if (row.whiteKey()!=null) return Mono.just(row.whiteKey());
        if (row.taskId()==null) return Mono.error(invalid("主视觉已清理"));
        return tasks.getTask(row.taskId()).filter(task -> "success".equals(task.status()) && task.resultData()!=null)
                .mapNotNull(task -> {
                    JSONObject data = task.resultData();
                    var items = data.getJSONArray("items");
                    JSONObject image = items == null ? data.getJSONObject("item") : items.isEmpty() ? null : items.getJSONObject(0);
                    return image == null ? null : image.getString("storageKey");
                }).filter(key -> !key.isBlank()).switchIfEmpty(Mono.error(invalid("请先取得成功且可用的主视觉图片")));
    }

    /**
     * 确认主视觉但不代用户发出其余任务。
     * @param choice 套图和主视觉尝试序号
     * @return 更新行数
     */
    public Mono<Long> choose(ChooseMain choice) {
        return owner().flatMap(owner -> find(owner,choice.setId()).flatMap(record -> {
            int position = record.plan().mainPosition();
            if (position == 0 || record.stopped()) throw invalid("当前方案无需确认主视觉");
            return repository.attempts(owner,choice.setId()).collectList()
                    .flatMap(rows -> anchor(rows,position,choice.attempt()))
                    .flatMap(key -> ecommerce.image(key,"主视觉"))
                    .then(Mono.defer(() -> repository.choose(owner,choice))).filter(count -> count == 1)
                    .switchIfEmpty(Mono.error(invalid("主视觉已确认或套图已停止，请刷新")));
        }));
    }

    /**
     * 已确认主视觉后，用真实新增的图片引用重新计算价格。
     * @param id 套图标识
     * @return 当前逐项报价
     */
    public Mono<List<BigDecimal>> requote(UUID id) {
        return owner().flatMap(owner -> find(owner,id).flatMap(record -> {
            if (record.stopped()) throw invalid("套图已停止");
            if (record.selectedAttempt()==null) return prices(record.plan(),null);
            return repository.attempts(owner,id).collectList()
                    .flatMap(rows -> anchor(rows,record.plan().mainPosition(),record.selectedAttempt()))
                    .flatMap(key -> prices(record.plan(),key));
        }));
    }

    /**
     * 按分项重放已有请求，未受理的分项独立进入扣费事务。
     * @param item 用户确认过报价的分项
     * @return 受理的分项序号
     */
    public Mono<Integer> submit(SubmitItem item) {
        return owner().flatMap(owner -> find(owner,item.setId()).flatMap(record -> repository.attempts(owner,item.setId())
                .collectList().flatMap(rows -> {
                    if (rows.stream().anyMatch(row -> same(row,item))) return Mono.just(item.attempt());
                    int main = record.plan().mainPosition();
                    boolean waiting = main != 0 && record.selectedAttempt() == null;
                    if (record.stopped() || item.position() > record.plan().items().size()
                            || (waiting && item.position() != main) || (record.selectedAttempt()!=null && item.position()==main))
                        throw invalid("当前阶段不能提交该分项");
                    var previous = rows.stream().filter(row -> row.position()==item.position()).toList();
                    if (item.attempt()!=previous.size()+1) throw invalid("分项已变化，请刷新");
                    Mono<Void> available = Mono.empty();
                    if (!previous.isEmpty() && previous.getLast().taskId()!=null) {
                        available = tasks.getTask(previous.getLast().taskId())
                                .filter(task -> Set.of("success","failed","canceled").contains(task.status()))
                                .switchIfEmpty(Mono.error(invalid("上一项仍在生成中"))).then();
                    }
                    Mono<Prepared> prepared = record.selectedAttempt()==null ? prepare(record.plan(),null)
                            : anchor(rows,main,record.selectedAttempt()).flatMap(key -> prepare(record.plan(),key));
                    return available.then(prepared).flatMap(data -> execute(owner,record,item,data)).thenReturn(item.attempt());
                }).onErrorResume(DuplicateKeyException.class, error -> repository.attempts(owner,item.setId())
                        .filter(row -> same(row,item)).next().map(AttemptRow::attempt)
                        .switchIfEmpty(Mono.error(invalid("分项已提交，请刷新查看"))))));
    }

    /**
     * 同一请求只能对应同一分项尝试。
     * @param row 已受理的分项
     * @param item 提交内容
     * @return 是否同一请求
     */
    private boolean same(AttemptRow row, SubmitItem item) {
        return row.requestId().equals(item.requestId()) && row.position()==item.position() && row.attempt()==item.attempt();
    }

    /**
     * 本地白底只登记媒体。模型任务在入队前绑定尝试，价格或阶段变化回滚本次任务。
     * @param owner 当前归属
     * @param record 当前方案
     * @param item 待执行项
     * @param data 已校验的图片和模板
     * @return 绑定完成信号
     */
    private Mono<Void> execute(Owner owner, SetRecord record, SubmitItem item, Prepared data) {
        if ("white".equals(record.plan().items().get(item.position()-1).kind())) {
            if (item.whiteKey()==null || item.whiteKey().isBlank() || item.credits().signum()!=0) throw invalid("白底图需要本地合成，积分应为零");
            return ecommerce.image(item.whiteKey(),"白底图").then(Mono.defer(() -> bind(owner,record,item,null)));
        }
        if (item.whiteKey()!=null) throw invalid("模型分项不能指定白底图");
        CreateAiTaskRequest request = request(record.plan(),item.position(),data);
        return tasks.quoteTaskCredits(request).flatMap(price -> {
            if (price.compareTo(item.credits())!=0) throw invalid("分项价格已变化，请重新报价");
            return tasks.createTask(request,task -> {
                BigDecimal actual = task.requestData().getBigDecimal("chargedCredits");
                if (actual==null || actual.compareTo(price)!=0) throw invalid("扣费金额已变化，请重新报价");
                return bind(owner,record,item,task.id());
            });
        }).then();
    }

    /**
     * 检查绑定结果，使已停止或配置变更的任务回滚。
     * @param owner 当前归属
     * @param record 当前方案
     * @param item 分项
     * @param taskId 模型任务标识，本地白底为空
     * @return 绑定完成信号
     */
    private Mono<Void> bind(Owner owner, SetRecord record, SubmitItem item, String taskId) {
        return repository.bind(owner,item,record,taskId).filter(count -> count == 1)
                .switchIfEmpty(Mono.error(invalid("套图状态或配置已变化，请刷新")))
                .doOnNext(count -> log.info("套图分项已受理，套图={}，位置={}，尝试={}",item.setId(),item.position(),item.attempt())).then();
    }

    /**
     * 停止尚未提交的分项。已提交任务由用户通过通用取消接口独立处理。
     * @param id 套图标识
     * @return 匹配行数
     */
    public Mono<Long> stop(UUID id) {
        return owner().flatMap(owner -> repository.stop(owner,id)).filter(count -> count == 1)
                .switchIfEmpty(Mono.error(invalid("套图不存在或无权限")));
    }

    /**
     * 统一构造套图业务错误。
     * @param message 中文错误提示
     * @return 业务异常
     */
    private BusinessException invalid(String message) {
        return new BusinessException(ErrorCode.PARAM_INVALID,message);
    }
}
