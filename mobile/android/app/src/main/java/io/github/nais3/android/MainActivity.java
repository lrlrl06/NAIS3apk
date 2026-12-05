package io.github.nais3.android;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(NaisHostPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // index.html의 viewport 폭을 따르도록 한다 (mobile/vite.config.ts)
        WebSettings settings = getBridge().getWebView().getSettings();
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);

        // 생성 진행 알림을 보이려면 Android 13부터 알림 권한이 필요하다
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
        }

        // 이미지 요청(/__nais/image?…)은 내장 Node의 이미지 서버가 답한다 (mobile/backend/image-server.ts)
        Bridge bridge = getBridge();
        bridge.setWebViewClient(
            new BridgeWebViewClient(bridge) {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    Uri url = request.getUrl();
                    if ("/__nais/image".equals(url.getPath())) return image(url.getEncodedQuery());
                    return super.shouldInterceptRequest(view, request);
                }
            }
        );
    }

    // 생성 큐가 도는 중에 화면에서 내려가면 상주 서비스로 프로세스를 붙잡고, 돌아오면 놓는다
    @Override
    public void onPause() {
        super.onPause();
        if (GenerationService.queueRunning(this)) startForegroundService(new Intent(this, GenerationService.class));
    }

    @Override
    public void onResume() {
        super.onResume();
        stopService(new Intent(this, GenerationService.class));
    }

    // 요청: "<토큰> <쿼리>\n"   응답: "<상태>\t<길이>\t<content-type>\t<cache-control>\n<본문>"
    private WebResourceResponse image(String query) {
        Socket socket = null;
        try {
            File info = new File(getFilesDir(), "nodejs/data/image-server.json");
            JSONObject server = new JSONObject(new String(Files.readAllBytes(info.toPath()), StandardCharsets.UTF_8));
            socket = new Socket("127.0.0.1", server.getInt("port"));
            String line = server.getString("token") + " " + (query == null ? "" : query) + "\n";
            socket.getOutputStream().write(line.getBytes(StandardCharsets.UTF_8));

            InputStream in = new BufferedInputStream(socket.getInputStream());
            ByteArrayOutputStream head = new ByteArrayOutputStream();
            for (int b = in.read(); b != -1 && b != '\n'; b = in.read()) head.write(b);
            String[] parts = head.toString("UTF-8").split("\t", -1);
            int status = Integer.parseInt(parts[0]);
            String type = parts[2].split(";")[0].trim();
            Map<String, String> headers = new HashMap<>();
            if (!parts[3].isEmpty()) headers.put("Cache-Control", parts[3]);

            final Socket open = socket;
            InputStream body = new FilterInputStream(in) {
                @Override
                public void close() throws IOException {
                    super.close();
                    open.close();
                }
            };
            return new WebResourceResponse(type, null, status, status == 200 ? "OK" : "Error", headers, body);
        } catch (Exception e) {
            try {
                if (socket != null) socket.close();
            } catch (IOException ignored) {}
            return new WebResourceResponse("text/plain", "utf-8", 503, "Unavailable", new HashMap<>(), null);
        }
    }
}
