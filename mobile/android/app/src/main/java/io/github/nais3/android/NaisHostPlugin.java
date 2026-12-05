package io.github.nais3.android;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

// 뒷단(Node)이 폰에 맡기는 일 중 웹뷰만으로는 못 하는 것 — 지금은 파일 선택.
// 시스템 파일 선택기는 경로 대신 content:// 주소를 주므로, 고른 파일을 앱 캐시로 복사해 그 경로를 돌려준다
@CapacitorPlugin(name = "NaisHost")
public class NaisHostPlugin extends Plugin {

    private File pickedRoot() {
        return new File(getContext().getCacheDir(), "picked");
    }

    @Override
    public void load() {
        // 지난 실행에서 복사해 둔 파일은 더 쓰이지 않는다
        delete(pickedRoot());
    }

    private static void delete(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) delete(child);
        file.delete();
    }

    @PluginMethod
    public void pickFiles(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*"); // .nais 같은 확장자는 MIME으로 거를 수 없다
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, Boolean.TRUE.equals(call.getBoolean("multiple", false)));
        startActivityForResult(call, intent, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        List<Uri> uris = new ArrayList<>();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) {
                for (int i = 0; i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
            } else if (data.getData() != null) {
                uris.add(data.getData());
            }
        }
        // 큰 백업 파일도 있으니 복사는 화면 스레드 밖에서 한다
        new Thread(() -> {
            try {
                File dir = new File(pickedRoot(), String.valueOf(System.currentTimeMillis()));
                JSArray paths = new JSArray();
                for (int i = 0; i < uris.size(); i++) {
                    File folder = new File(dir, String.valueOf(i)); // 같은 이름의 파일이 겹치지 않게
                    folder.mkdirs();
                    File target = new File(folder, displayName(uris.get(i)));
                    try (
                        InputStream in = getContext().getContentResolver().openInputStream(uris.get(i));
                        OutputStream out = new FileOutputStream(target)
                    ) {
                        byte[] buffer = new byte[1 << 16];
                        for (int n = in.read(buffer); n > 0; n = in.read(buffer)) out.write(buffer, 0, n);
                    }
                    paths.put(target.getAbsolutePath());
                }
                JSObject ret = new JSObject();
                ret.put("paths", paths);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("파일을 읽지 못했습니다: " + e.getMessage());
            }
        }).start();
    }

    private String displayName(Uri uri) {
        String name = null;
        try (Cursor cursor = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int column = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (column >= 0) name = cursor.getString(column);
            }
        } catch (Exception ignored) {}
        if (name == null || name.isEmpty()) name = "file";
        return name.replace('/', '_');
    }
}
