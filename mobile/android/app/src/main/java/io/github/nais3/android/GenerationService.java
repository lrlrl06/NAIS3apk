package io.github.nais3.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import org.json.JSONObject;

// 생성 큐가 도는 동안 앱이 화면에서 내려가도 프로세스(와 그 안의 Node)가 멈추지 않게 붙잡는 상주 서비스.
// 큐 상태는 뒷단이 파일로 남긴다(mobile/backend/shims/electron.ts) — 웹뷰가 쉬고 있어도 읽을 수 있다
public class GenerationService extends Service {

    private static final String CHANNEL = "generation";
    private static final int ID = 1;
    private static final long POLL_MS = 2000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wakeLock;
    private String shown = "";

    // { running, done, total } — 파일이 없거나 쓰는 중이면 null
    static JSONObject status(Context context) {
        try {
            File file = new File(context.getFilesDir(), "nodejs/data/queue-status.json");
            return new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    static boolean queueRunning(Context context) {
        JSONObject status = status(context);
        return status != null && status.optBoolean("running");
    }

    private final Runnable poll = new Runnable() {
        @Override
        public void run() {
            JSONObject status = status(GenerationService.this);
            if (status != null && !status.optBoolean("running")) {
                stopSelf();
                return;
            }
            if (status != null) show(status.optInt("done") + " / " + status.optInt("total"));
            handler.postDelayed(this, POLL_MS);
        }
    };

    private Notification notification(String progress) {
        Intent open = new Intent(this, MainActivity.class);
        PendingIntent tap = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("NAIS3 생성 중")
            .setContentText(progress)
            .setContentIntent(tap)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build();
    }

    private void show(String progress) {
        if (progress.equals(shown)) return;
        shown = progress;
        getSystemService(NotificationManager.class).notify(ID, notification(progress));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "생성 진행", NotificationManager.IMPORTANCE_LOW));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(ID, notification(""), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(ID, notification(""));
        }
        // 화면이 꺼져도 CPU가 잠들지 않게 한다
        wakeLock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "nais3:generation");
        wakeLock.acquire();
        handler.post(poll);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_NOT_STICKY;
    }

    // 최근 앱 목록에서 밀어 닫으면 생성도 함께 끝낸다
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(poll);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
