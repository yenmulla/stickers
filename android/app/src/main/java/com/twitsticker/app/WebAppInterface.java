package com.twitsticker.app;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import org.json.JSONArray;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class WebAppInterface {
    private static final String TAG = "WebAppInterface";
    private final Activity activity;
    private final StickerPackManager packManager;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    public WebAppInterface(Activity activity, StickerPackManager packManager) {
        this.activity = activity;
        this.packManager = packManager;
    }

    @JavascriptInterface
    public boolean isNativeApp() {
        return true;
    }

    @JavascriptInterface
    public void importStickerToPack(String stickerId, String packName, String author, String stickerUrl, String emojisJson) {
        Log.d(TAG, "importStickerToPack (silent background sync): " + stickerUrl);
        downloadAndAddSticker(stickerId, packName, author, stickerUrl, emojisJson, null, false);
    }

    @JavascriptInterface
    public void importStickerToPackWithSound(String stickerId, String packName, String author, String stickerUrl, String emojisJson, String soundUrl) {
        Log.d(TAG, "importStickerToPackWithSound (silent background sync): " + stickerUrl + " sound=" + soundUrl);
        downloadAndAddSticker(stickerId, packName, author, stickerUrl, emojisJson, soundUrl, false);
    }

    @JavascriptInterface
    public void addStickerToWhatsApp(String stickerId, String packName, String author, String stickerUrl, String emojisJson) {
        Log.d(TAG, "addStickerToWhatsApp called: " + stickerUrl);
        mainHandler.post(() -> Toast.makeText(activity, "Adding sticker to WhatsApp...", Toast.LENGTH_SHORT).show());
        downloadAndAddSticker(stickerId, packName, author, stickerUrl, emojisJson, null, true);
    }

    @JavascriptInterface
    public void addStickerToWhatsAppWithSound(String stickerId, String packName, String author, String stickerUrl, String emojisJson, String soundUrl) {
        Log.d(TAG, "addStickerToWhatsAppWithSound called: " + stickerUrl + " sound=" + soundUrl);
        mainHandler.post(() -> Toast.makeText(activity, "Adding sound sticker to WhatsApp...", Toast.LENGTH_SHORT).show());
        downloadAndAddSticker(stickerId, packName, author, stickerUrl, emojisJson, soundUrl, true);
    }

    /** Takes a sticker out of the saved packs, for the Remove button in My Stickers. */
    @JavascriptInterface
    public void removeStickerFromPack(String stickerId) {
        if (stickerId == null || stickerId.isEmpty()) return;
        executor.execute(() -> packManager.removeSticker(cleanStickerId(stickerId) + ".webp"));
    }

    private static String cleanStickerId(String stickerId) {
        return stickerId.replaceAll("[^a-zA-Z0-9_]", "_");
    }

    private String resolveRemoteUrl(String rawUrl) {
        if (rawUrl == null) return null;
        String resolved = rawUrl.trim();
        if (resolved.startsWith("/") && activity instanceof MainActivity) {
            resolved = ((MainActivity) activity).getServerBaseUrl() + resolved;
        }
        return resolved;
    }

    private void downloadUrlToFile(String urlStr, File destFile) throws Exception {
        URL url = new URL(urlStr);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        conn.connect();

        if (conn.getResponseCode() != 200) {
            throw new Exception("HTTP download error: " + conn.getResponseCode());
        }

        try (InputStream in = conn.getInputStream();
             FileOutputStream out = new FileOutputStream(destFile)) {
            byte[] buffer = new byte[8192];
            int len;
            while ((len = in.read(buffer)) != -1) {
                out.write(buffer, 0, len);
            }
        }
    }

    private void downloadAndAddSticker(String stickerId, String packName, String author, String stickerUrl, String emojisJson, String soundUrl, boolean launchWhatsApp) {
        executor.execute(() -> {
            try {
                // Parse emojis
                List<String> emojis = new ArrayList<>();
                try {
                    if (emojisJson != null && emojisJson.startsWith("[")) {
                        JSONArray arr = new JSONArray(emojisJson);
                        for (int i = 0; i < arr.length(); i++) {
                            emojis.add(arr.getString(i));
                        }
                    }
                } catch (Exception ignored) {}
                if (emojis.isEmpty()) {
                    emojis.add("🔥");
                    emojis.add("✨");
                }

                String fullUrl = resolveRemoteUrl(stickerUrl);
                if (fullUrl == null || fullUrl.isEmpty()) {
                    throw new Exception("Invalid sticker URL");
                }

                // Download sticker WebP to cache dir
                File cacheDir = activity.getCacheDir();
                String cleanId = (stickerId != null ? cleanStickerId(stickerId) : "sticker_" + System.currentTimeMillis());
                File tempSticker = new File(cacheDir, cleanId + ".webp");
                downloadUrlToFile(fullUrl, tempSticker);

                // Optional Pro sticker sound (.opus / .m4a)
                File tempSound = null;
                String fullSoundUrl = resolveRemoteUrl(soundUrl);
                if (fullSoundUrl != null && !fullSoundUrl.isEmpty()) {
                    try {
                        String soundExt = fullSoundUrl.toLowerCase().contains(".m4a") ? ".m4a" : ".opus";
                        File candidateSound = new File(cacheDir, cleanId + soundExt);
                        downloadUrlToFile(fullSoundUrl, candidateSound);
                        if (candidateSound.exists() && candidateSound.length() > 64) {
                            tempSound = candidateSound;
                        }
                    } catch (Exception soundErr) {
                        Log.w(TAG, "Optional sticker sound download skipped: " + soundErr.getMessage());
                    }
                }

                StickerPack pack = packManager.addSticker(packName, author, tempSticker, emojis, tempSound);
                tempSticker.delete();
                if (tempSound != null) tempSound.delete();
                Log.d(TAG, "Sticker added to pack! Total stickers in pack: " + pack.stickers.size() + " hasSound=" + (tempSound != null));

                if (launchWhatsApp) {
                    mainHandler.post(() -> packManager.addPackToWhatsApp(activity, pack.identifier));
                } else {
                    mainHandler.post(() -> Toast.makeText(activity, "Sticker saved to pack!", Toast.LENGTH_SHORT).show());
                }

            } catch (Exception e) {
                Log.e(TAG, "Error importing sticker: " + e.getMessage(), e);
                if (launchWhatsApp) {
                    mainHandler.post(() -> Toast.makeText(activity, "Failed to import sticker: " + e.getMessage(), Toast.LENGTH_LONG).show());
                }
            }
        });
    }

    @JavascriptInterface
    public void openStickerPackInWhatsApp(String packId) {
        mainHandler.post(() -> packManager.addPackToWhatsApp(activity, packId));
    }

    @JavascriptInterface
    public void signInWithGoogle() {
        Log.d(TAG, "Native Google Sign-In requested from WebView");
        mainHandler.post(() -> {
            if (activity instanceof MainActivity) {
                ((MainActivity) activity).launchNativeGoogleSignIn();
            }
        });
    }

    @JavascriptInterface
    public void signOutGoogle() {
        mainHandler.post(() -> {
            if (activity instanceof MainActivity) {
                ((MainActivity) activity).signOutNativeGoogle();
            }
        });
    }
}
