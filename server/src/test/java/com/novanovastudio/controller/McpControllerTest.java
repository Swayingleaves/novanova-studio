package com.novanovastudio.controller;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiTaskSources;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.repository.UserRepository;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.oauthserver.OAuthProtocolException;
import com.novanovastudio.service.AiTaskService;
import com.novanovastudio.service.McpService;
import com.novanovastudio.service.OAuthAuthorizationServerService;
import com.novanovastudio.service.ReferenceGalleryService;
import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.reactive.server.WebTestClient;
import reactor.core.publisher.Mono;

/**
 * 远程 Streamable HTTP MCP 控制器测试。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-06 10:15
 */
class McpControllerTest {

    private OAuthAuthorizationServerService authorizationServerService;
    private AiTaskService aiTaskService;
    private WebTestClient client;
    private WebTestClient metadataClient;

    @BeforeEach
    void setUp() {
        authorizationServerService = Mockito.mock(OAuthAuthorizationServerService.class);
        aiTaskService = Mockito.mock(AiTaskService.class);
        UserRepository userRepository = Mockito.mock(UserRepository.class);
        ReferenceGalleryService referenceGalleryService = Mockito.mock(ReferenceGalleryService.class);
        NovanovaProperties properties = new NovanovaProperties();
        properties.getApp().setFrontendBaseUrl("https://studio.example.com");

        McpService mcpService = new McpService(aiTaskService, userRepository, referenceGalleryService, new CurrentUserProvider());
        McpController controller = new McpController(authorizationServerService, mcpService, properties);
        client = WebTestClient.bindToController(controller).build();
        metadataClient = WebTestClient.bindToController(new McpOAuthMetadataController(properties)).build();
    }

    @Test
    @DisplayName("未授权请求 MCP 应返回 401 并携带 resource_metadata 挑战头")
    void shouldReturn401ChallengeWhenUnauthenticated() {
        when(authorizationServerService.authenticateMcpBearerToken(null))
                .thenReturn(Mono.error(new OAuthProtocolException("invalid_token", HttpStatus.UNAUTHORIZED, "Access token is invalid or expired")));

        client.post().uri("/mcp")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\"}")
                .exchange()
                .expectStatus().isUnauthorized()
                .expectHeader().valueMatches(HttpHeaders.WWW_AUTHENTICATE, "Bearer resource_metadata=\".*/\\.well-known/oauth-protected-resource\", scope=\"mcp\"");
    }

    @Test
    @DisplayName("已授权请求应支持 initialize、notifications/initialized 与 tools/list")
    void shouldHandleInitializeNotificationAndToolsList() {
        when(authorizationServerService.authenticateMcpBearerToken("Bearer valid-token"))
                .thenReturn(Mono.just(new CurrentUser(10L, "user@example.com", "user", 1)));

        client.post().uri("/mcp")
                .header(HttpHeaders.AUTHORIZATION, "Bearer valid-token")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\"}")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.result.protocolVersion").isEqualTo("2025-03-26")
                .jsonPath("$.result.serverInfo.name").isEqualTo("novanova-studio");

        client.post().uri("/mcp")
                .header(HttpHeaders.AUTHORIZATION, "Bearer valid-token")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}")
                .exchange()
                .expectStatus().isAccepted();

        client.post().uri("/mcp")
                .header(HttpHeaders.AUTHORIZATION, "Bearer valid-token")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.result.tools.length()").isEqualTo(7);
    }

    @Test
    @DisplayName("tools/call 调用 list_models 与 generate_image 应委派给 AiTaskService 并标记 mcpPlugin 来源")
    void shouldCallListModelsAndGenerateImage() {
        when(authorizationServerService.authenticateMcpBearerToken("Bearer valid-token"))
                .thenReturn(Mono.just(new CurrentUser(10L, "user@example.com", "user", 1)));
        when(aiTaskService.listModels()).thenReturn(Mono.just(new AiTaskDtos.AiModelListResponse(
                List.of(new AiTaskDtos.AiModelOption("ch1::flux", "Flux", "image", "Ch1", "openai", true, BigDecimal.ONE, "generation")),
                List.of("ch1::flux"), List.of(), List.of(), List.of())));
        when(aiTaskService.createTask(any())).thenReturn(Mono.just(new AiTaskDtos.AiGenerationTaskResponse(
                "task-123", "image", "ch1::flux", "Ch1", "pending", 0, new JSONObject(), new JSONObject(),
                null, null, null, null, "2026-12-06T10:00:00Z", "2026-12-06T10:00:00Z")));

        client.post().uri("/mcp")
                .header(HttpHeaders.AUTHORIZATION, "Bearer valid-token")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":\"list_models\",\"arguments\":{}}}")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.result.isError").isEqualTo(false);

        client.post().uri("/mcp")
                .header(HttpHeaders.AUTHORIZATION, "Bearer valid-token")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"tools/call\",\"params\":{\"name\":\"generate_image\",\"arguments\":{\"prompt\":\"a futuristic camera\",\"aspectRatio\":\"16:9\"}}}")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.result.isError").isEqualTo(false);

        ArgumentCaptor<AiTaskDtos.CreateAiTaskRequest> captor = ArgumentCaptor.forClass(AiTaskDtos.CreateAiTaskRequest.class);
        verify(aiTaskService).createTask(captor.capture());
        org.junit.jupiter.api.Assertions.assertEquals(AiTaskSources.MCP_PLUGIN, captor.getValue().generationSource());
        org.junit.jupiter.api.Assertions.assertEquals("image", captor.getValue().taskType());
        org.junit.jupiter.api.Assertions.assertEquals("16:9", captor.getValue().parameters().get("size"));
    }

    @Test
    @DisplayName("仅传 Host 与 X-Forwarded-Proto 时元数据应返回 https 站点源")
    void shouldUseForwardedProtoWithHostHeaderForOAuthMetadata() {
        metadataClient.get().uri("/.well-known/oauth-protected-resource")
                .header(HttpHeaders.HOST, "www.nanai.tv")
                .header("X-Forwarded-Proto", "https")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.resource").isEqualTo("https://www.nanai.tv/mcp")
                .jsonPath("$.authorization_servers[0]").isEqualTo("https://www.nanai.tv");

        metadataClient.get().uri("/.well-known/oauth-authorization-server")
                .header(HttpHeaders.HOST, "www.nanai.tv")
                .header("X-Forwarded-Proto", "https")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.issuer").isEqualTo("https://www.nanai.tv")
                .jsonPath("$.authorization_endpoint").isEqualTo("https://www.nanai.tv/api/v1/oauth/authorize");
    }

    @Test
    @DisplayName("传入 X-Forwarded-Host 与 X-Forwarded-Proto 时元数据应返回对应对外站点源")
    void shouldUseForwardedHostAndProtoForOAuthMetadata() {
        metadataClient.get().uri("/.well-known/oauth-protected-resource")
                .header("X-Forwarded-Host", "www.nanai.tv")
                .header("X-Forwarded-Proto", "https")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.resource").isEqualTo("https://www.nanai.tv/mcp")
                .jsonPath("$.authorization_servers[0]").isEqualTo("https://www.nanai.tv");

        metadataClient.get().uri("/.well-known/oauth-authorization-server")
                .header("X-Forwarded-Host", "www.nanai.tv")
                .header("X-Forwarded-Proto", "https")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.issuer").isEqualTo("https://www.nanai.tv")
                .jsonPath("$.authorization_endpoint").isEqualTo("https://www.nanai.tv/api/v1/oauth/authorize");
    }
}
