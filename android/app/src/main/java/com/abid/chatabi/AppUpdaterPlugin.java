package com.abid.chatabi;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.content.pm.PackageManager;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String apkUrl = call.getString("url");

        if (apkUrl == null || !apkUrl.startsWith("https://")) {
            call.reject("A valid HTTPS APK URL is required");
            return;
        }

        getActivity().runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                    !getActivity().getPackageManager().canRequestPackageInstalls()) {
                    Intent settings = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName())
                    );
                    getActivity().startActivity(settings);
                    call.reject("Allow ChatABi to install updates, then tap Download & Install again.");
                    return;
                }

                new Thread(() -> downloadApk(call, apkUrl)).start();
            } catch (Exception e) {
                call.reject("Could not start installer: " + e.getMessage());
            }
        });
    }

    private void downloadApk(PluginCall call, String apkUrl) {
        File apkFile = null;
        try {
            URL url = new URL(apkUrl);
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setConnectTimeout(20000);
            connection.setReadTimeout(30000);
            connection.setInstanceFollowRedirects(true);
            connection.connect();

            if (!"https".equalsIgnoreCase(connection.getURL().getProtocol())) {
                connection.disconnect();
                throw new Exception("Insecure download redirect blocked");
            }

            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) {
                throw new Exception("APK download failed: HTTP " + connection.getResponseCode());
            }

            File baseFolder = getContext().getExternalFilesDir(null);
            if (baseFolder == null) {
                throw new Exception("App storage is unavailable");
            }

            File folder = new File(baseFolder, "updates");
            if (!folder.exists() && !folder.mkdirs()) {
                throw new Exception("Could not create update folder");
            }

            apkFile = new File(folder, "ChatABi-update.apk");
            try (InputStream input = connection.getInputStream();
                 FileOutputStream output = new FileOutputStream(apkFile)) {
                byte[] buffer = new byte[8192];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    output.write(buffer, 0, count);
                }
                output.getFD().sync();
            } finally {
                connection.disconnect();
            }

            Uri apkUri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                apkFile
            );

            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(apkUri, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            install.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

            getActivity().runOnUiThread(() -> {
                getActivity().startActivity(install);
                call.resolve();
            });

        } catch (Exception e) {
            if (apkFile != null && apkFile.exists()) apkFile.delete();
            call.reject("Update download/install failed: " + e.getMessage());
        }
    }
}
