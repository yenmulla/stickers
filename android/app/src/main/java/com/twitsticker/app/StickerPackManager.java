package com.twitsticker.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.appcompat.app.AlertDialog;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class StickerPackManager {
    private static final String TAG = "StickerPackManager";
    public static final String EXTRA_STICKER_PACK_ID = "sticker_pack_id";
    public static final String EXTRA_STICKER_PACK_AUTHORITY = "sticker_pack_authority";
    public static final String EXTRA_STICKER_PACK_NAME = "sticker_pack_name";
    public static final int ADD_PACK_REQUEST_CODE = 200;

    public static final String WHATSAPP_PACKAGE_NAME = "com.whatsapp";
    public static final String WHATSAPP_BUSINESS_PACKAGE_NAME = "com.whatsapp.w4b";

    private final Context context;
    private final File packsDir;
    private final File configFile;

    public StickerPackManager(Context context) {
        this.context = context.getApplicationContext();
        this.packsDir = new File(this.context.getFilesDir(), "sticker_packs");
        if (!packsDir.exists()) packsDir.mkdirs();
        this.configFile = new File(packsDir, "packs.json");
        initDefaultPackIfNeeded();
    }

    private void initDefaultPackIfNeeded() {
        List<StickerPack> packs = getPacks();
        File targetDir = getPackDir("twitsticker_main");

        // Always overwrite starters and tray icon with the newly validated compliant assets
        copyAssetToInternalStorage("tray.png", new File(targetDir, "tray.png"), true);
        copyAssetToInternalStorage("starter1.webp", new File(targetDir, "starter1.webp"), true);
        copyAssetToInternalStorage("starter2.webp", new File(targetDir, "starter2.webp"), true);
        copyAssetToInternalStorage("starter3.webp", new File(targetDir, "starter3.webp"), true);

        if (packs.isEmpty()) {
            StickerPack defaultPack = new StickerPack(
                "twitsticker_main",
                "TwitSticker",
                "gifsticker.site",
                "tray.png"
            );
            defaultPack.publisherWebsite = MainActivity.SERVER_URL;
            defaultPack.animatedStickerPack = true;
            defaultPack.avoidCache = false;
            defaultPack.imageDataVersion = "2";

            defaultPack.stickers.add(new Sticker("starter1.webp", Arrays.asList("🔥", "✨")));
            defaultPack.stickers.add(new Sticker("starter2.webp", Arrays.asList("😂", "🎉")));
            defaultPack.stickers.add(new Sticker("starter3.webp", Arrays.asList("🚀", "⭐")));

            packs.add(defaultPack);
            savePacks(packs);
        } else {
            // Update existing packs to ensure tray.png and starters are valid
            boolean modified = false;
            for (StickerPack pack : packs) {
                if (pack.trayImageFile == null || pack.trayImageFile.endsWith(".webp") || pack.trayImageFile.isEmpty()) {
                    pack.trayImageFile = "tray.png";
                    modified = true;
                }
                // Bump image data version to bust WhatsApp's corrupt cache
                if ("1".equals(pack.imageDataVersion)) {
                    pack.imageDataVersion = "2";
                    modified = true;
                }
                File pDir = getPackDir(pack.identifier);
                copyAssetToInternalStorage("tray.png", new File(pDir, "tray.png"), true);
                copyAssetToInternalStorage("starter1.webp", new File(pDir, "starter1.webp"), true);
                copyAssetToInternalStorage("starter2.webp", new File(pDir, "starter2.webp"), true);
                copyAssetToInternalStorage("starter3.webp", new File(pDir, "starter3.webp"), true);
            }
            if (modified) {
                savePacks(packs);
            }
        }
    }

    public File getPacksDir() {
        return packsDir;
    }

    public File getPackDir(String identifier) {
        File dir = new File(packsDir, identifier);
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    public synchronized List<StickerPack> getPacks() {
        List<StickerPack> list = new ArrayList<>();
        if (!configFile.exists()) return list;

        try (FileInputStream fis = new FileInputStream(configFile)) {
            byte[] bytes = new byte[(int) configFile.length()];
            int read = fis.read(bytes);
            if (read <= 0) return list;
            String jsonStr = new String(bytes, 0, read, "UTF-8");
            JSONArray arr = new JSONArray(jsonStr);

            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.getJSONObject(i);
                String trayImg = obj.optString("trayImageFile", "tray.png");
                if (trayImg.endsWith(".webp") || trayImg.isEmpty()) {
                    trayImg = "tray.png";
                }

                StickerPack pack = new StickerPack(
                    obj.getString("identifier"),
                    obj.getString("name"),
                    obj.getString("publisher"),
                    trayImg
                );
                pack.animatedStickerPack = obj.optBoolean("animatedStickerPack", true);
                pack.imageDataVersion = obj.optString("imageDataVersion", "2");
                pack.publisherEmail = obj.optString("publisherEmail", "");
                pack.publisherWebsite = obj.optString("publisherWebsite", "");
                if ("https://gifsticker.site".equals(pack.publisherWebsite)) {
                    pack.publisherWebsite = MainActivity.SERVER_URL;
                }

                JSONArray stickersArr = obj.optJSONArray("stickers");
                if (stickersArr != null) {
                    for (int j = 0; j < stickersArr.length(); j++) {
                        JSONObject stObj = stickersArr.getJSONObject(j);
                        String fileName = stObj.getString("imageFileName");
                        List<String> emojis = new ArrayList<>();
                        JSONArray emojisArr = stObj.optJSONArray("emojis");
                        if (emojisArr != null) {
                            for (int k = 0; k < emojisArr.length(); k++) {
                                emojis.add(emojisArr.getString(k));
                            }
                        }
                        if (emojis.isEmpty()) {
                            emojis.add("🔥");
                            emojis.add("✨");
                        }
                        String soundFileName = stObj.optString("soundFileName", "");
                        pack.stickers.add(new Sticker(fileName, emojis, "", soundFileName));
                    }
                }
                list.add(pack);
            }
        } catch (Exception e) {
            Log.e(TAG, "Error reading packs: " + e.getMessage(), e);
        }
        return list;
    }

    public synchronized void savePacks(List<StickerPack> packs) {
        try {
            JSONArray arr = new JSONArray();
            for (StickerPack pack : packs) {
                JSONObject obj = new JSONObject();
                obj.put("identifier", pack.identifier);
                obj.put("name", pack.name);
                obj.put("publisher", pack.publisher);
                obj.put("trayImageFile", pack.trayImageFile != null ? pack.trayImageFile : "tray.png");
                obj.put("animatedStickerPack", pack.animatedStickerPack);
                obj.put("imageDataVersion", pack.imageDataVersion != null ? pack.imageDataVersion : "2");
                obj.put("publisherEmail", pack.publisherEmail);
                obj.put("publisherWebsite", pack.publisherWebsite);

                JSONArray stickersArr = new JSONArray();
                for (Sticker sticker : pack.stickers) {
                    JSONObject stObj = new JSONObject();
                    stObj.put("imageFileName", sticker.imageFileName);
                    JSONArray emojisArr = new JSONArray();
                    for (String em : sticker.emojis) {
                        emojisArr.put(em);
                    }
                    stObj.put("emojis", emojisArr);
                    if (sticker.soundFileName != null && !sticker.soundFileName.isEmpty()) {
                        stObj.put("soundFileName", sticker.soundFileName);
                    }
                    stickersArr.put(stObj);
                }
                obj.put("stickers", stickersArr);
                arr.put(obj);
            }

            try (FileOutputStream fos = new FileOutputStream(configFile)) {
                fos.write(arr.toString(2).getBytes("UTF-8"));
            }
        } catch (Exception e) {
            Log.e(TAG, "Error saving packs: " + e.getMessage(), e);
        }
    }

    public synchronized StickerPack addStickerToPack(String packId, String packName, String author, File stickerFile, List<String> emojis) {
        return addStickerToPack(packId, packName, author, stickerFile, emojis, null);
    }

    public synchronized StickerPack addStickerToPack(String packId, String packName, String author, File stickerFile, List<String> emojis, File soundFile) {
        List<StickerPack> packs = getPacks();
        StickerPack targetPack = null;
        for (StickerPack p : packs) {
            if (p.identifier.equals(packId)) {
                targetPack = p;
                break;
            }
        }

        String cleanPackName = (packName != null && !packName.trim().isEmpty()) ? packName : "TwitSticker";
        String cleanAuthor = (author != null && !author.trim().isEmpty()) ? author : "gifsticker.site";

        if (targetPack == null) {
            targetPack = new StickerPack(packId, cleanPackName, cleanAuthor, "tray.png");
            targetPack.publisherWebsite = MainActivity.SERVER_URL;
            targetPack.animatedStickerPack = true;
            targetPack.imageDataVersion = String.valueOf(System.currentTimeMillis());
            copyAssetToInternalStorage("tray.png", new File(getPackDir(packId), "tray.png"), true);
            packs.add(targetPack);
        } else {
            targetPack.name = cleanPackName;
            targetPack.publisher = cleanAuthor;
            targetPack.publisherWebsite = MainActivity.SERVER_URL;
            targetPack.trayImageFile = "tray.png";
            targetPack.imageDataVersion = String.valueOf(System.currentTimeMillis());
            copyAssetToInternalStorage("tray.png", new File(getPackDir(packId), "tray.png"), true);
        }

        // Copy file into target pack directory
        File packDir = getPackDir(packId);
        String finalFileName = stickerFile.getName();
        File destFile = new File(packDir, finalFileName);
        copyFile(stickerFile, destFile);

        String finalSoundFileName = "";
        if (soundFile != null && soundFile.exists() && soundFile.length() > 0 && soundFile.length() <= 1024 * 1024) {
            String candidateSoundName = soundFile.getName();
            if (candidateSoundName.length() <= 128 && !candidateSoundName.contains("/") && !candidateSoundName.contains("..")) {
                File destSoundFile = new File(packDir, candidateSoundName);
                copyFile(soundFile, destSoundFile);
                if (destSoundFile.exists() && destSoundFile.length() > 0) {
                    finalSoundFileName = candidateSoundName;
                }
            }
        }

        // Log existing files in packDir for diagnostics
        for (Sticker existing : targetPack.stickers) {
            File ef = new File(packDir, existing.imageFileName);
            Log.d(TAG, "Existing pack sticker: " + existing.imageFileName + " exists=" + ef.exists() + " size=" + (ef.exists() ? ef.length() : -1));
        }

        // Sanitize emojis: WhatsApp allows max 3 valid emojis per sticker
        List<String> cleanEmojis = new ArrayList<>();
        if (emojis != null) {
            for (String em : emojis) {
                if (em != null && !em.trim().isEmpty() && cleanEmojis.size() < 3) {
                    cleanEmojis.add(em.trim());
                }
            }
        }
        if (cleanEmojis.isEmpty()) {
            cleanEmojis = Arrays.asList("🔥", "✨");
        }

        // Keep only valid, non-corrupted recent stickers (and always ensure clean starter fallbacks)
        targetPack.stickers.clear();
        targetPack.stickers.add(new Sticker(finalFileName, cleanEmojis, "", finalSoundFileName));

        copyAssetToInternalStorage("starter1.webp", new File(packDir, "starter1.webp"), true);
        copyAssetToInternalStorage("starter2.webp", new File(packDir, "starter2.webp"), true);
        targetPack.stickers.add(new Sticker("starter1.webp", Arrays.asList("🔥", "✨")));
        targetPack.stickers.add(new Sticker("starter2.webp", Arrays.asList("😂", "🎉")));

        savePacks(packs);
        return targetPack;
    }

    public void addPackToWhatsApp(Activity activity, String packIdentifier) {
        List<StickerPack> packs = getPacks();
        StickerPack pack = null;
        for (StickerPack p : packs) {
            if (p.identifier.equals(packIdentifier)) {
                pack = p;
                break;
            }
        }
        if (pack == null && !packs.isEmpty()) {
            pack = packs.get(0);
        }
        if (pack == null) {
            Toast.makeText(activity, "No sticker pack found", Toast.LENGTH_SHORT).show();
            return;
        }

        // Pre-verify that tray.png and all stickers exist on disk in the pack directory
        File packDir = getPackDir(pack.identifier);
        copyAssetToInternalStorage("tray.png", new File(packDir, "tray.png"), false);
        for (Sticker s : pack.stickers) {
            File sf = new File(packDir, s.imageFileName);
            if (!sf.exists() || sf.length() == 0) {
                copyAssetToInternalStorage(s.imageFileName, sf, true);
            }
        }

        String authority = (BuildConfig.CONTENT_PROVIDER_AUTHORITY != null && !BuildConfig.CONTENT_PROVIDER_AUTHORITY.isEmpty())
            ? BuildConfig.CONTENT_PROVIDER_AUTHORITY
            : "com.twitsticker.app.stickercontentprovider";

        boolean hasWhatsApp = isPackageInstalled(WHATSAPP_PACKAGE_NAME, activity.getPackageManager());
        boolean hasWhatsAppBusiness = isPackageInstalled(WHATSAPP_BUSINESS_PACKAGE_NAME, activity.getPackageManager());

        if (hasWhatsApp && hasWhatsAppBusiness) {
            final String packId = pack.identifier;
            final String packName = pack.name;
            new AlertDialog.Builder(activity)
                .setTitle("Add Sticker Pack to")
                .setItems(new CharSequence[]{"WhatsApp", "WhatsApp Business"}, (dialog, which) -> {
                    String targetPkg = (which == 0) ? WHATSAPP_PACKAGE_NAME : WHATSAPP_BUSINESS_PACKAGE_NAME;
                    launchWhatsAppIntent(activity, targetPkg, packId, authority, packName);
                })
                .setNegativeButton("Cancel", null)
                .show();
        } else if (hasWhatsApp) {
            launchWhatsAppIntent(activity, WHATSAPP_PACKAGE_NAME, pack.identifier, authority, pack.name);
        } else if (hasWhatsAppBusiness) {
            launchWhatsAppIntent(activity, WHATSAPP_BUSINESS_PACKAGE_NAME, pack.identifier, authority, pack.name);
        } else {
            Toast.makeText(activity, "WhatsApp is not installed on this device", Toast.LENGTH_LONG).show();
        }
    }

    private void launchWhatsAppIntent(Activity activity, String packageName, String packId, String authority, String packName) {
        Intent intent = new Intent();
        intent.setAction("com.whatsapp.intent.action.ENABLE_STICKER_PACK");
        intent.putExtra(EXTRA_STICKER_PACK_ID, packId);
        intent.putExtra(EXTRA_STICKER_PACK_AUTHORITY, authority);
        intent.putExtra(EXTRA_STICKER_PACK_NAME, packName);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.setPackage(packageName);

        try {
            if (activity instanceof MainActivity) {
                ActivityResultLauncher<Intent> launcher = ((MainActivity) activity).getWhatsappPackLauncher();
                if (launcher != null) {
                    launcher.launch(intent);
                    return;
                }
            }
            activity.startActivityForResult(intent, ADD_PACK_REQUEST_CODE);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(activity, "Failed to launch WhatsApp: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    public File copyAssetToPackDirIfMissing(String identifier, String fileName) {
        File packDir = getPackDir(identifier);
        File dest = new File(packDir, fileName);
        if (!dest.exists() || dest.length() == 0) {
            copyAssetToInternalStorage(fileName, dest, true);
        }
        return dest.exists() ? dest : null;
    }

    private boolean isPackageInstalled(String packageName, PackageManager packageManager) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0));
            } else {
                packageManager.getPackageInfo(packageName, 0);
            }
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    private void copyAssetToInternalStorage(String assetName, File destFile, boolean force) {
        if (!force && destFile.exists() && destFile.length() > 0) return;
        try (InputStream in = context.getAssets().open(assetName);
             OutputStream out = new FileOutputStream(destFile)) {
            byte[] buf = new byte[4096];
            int len;
            while ((len = in.read(buf)) > 0) {
                out.write(buf, 0, len);
            }
            Log.d(TAG, "Successfully copied asset " + assetName + " -> " + destFile.getAbsolutePath());
        } catch (Exception e) {
            Log.w(TAG, "Asset copy skipped / not found: " + assetName + " - " + e.getMessage());
        }
    }

    private void copyFile(File src, File dst) {
        try (InputStream in = new FileInputStream(src);
             OutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[4096];
            int len;
            while ((len = in.read(buf)) > 0) {
                out.write(buf, 0, len);
            }
        } catch (Exception e) {
            Log.e(TAG, "File copy error: " + e.getMessage(), e);
        }
    }
}
