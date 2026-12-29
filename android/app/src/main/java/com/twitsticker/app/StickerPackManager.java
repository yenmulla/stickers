package com.twitsticker.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.AtomicFile;
import android.util.Log;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.appcompat.app.AlertDialog;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;

public class StickerPackManager {
    private static final String TAG = "StickerPackManager";
    public static final String EXTRA_STICKER_PACK_ID = "sticker_pack_id";
    public static final String EXTRA_STICKER_PACK_AUTHORITY = "sticker_pack_authority";
    public static final String EXTRA_STICKER_PACK_NAME = "sticker_pack_name";
    public static final int ADD_PACK_REQUEST_CODE = 200;

    public static final String WHATSAPP_PACKAGE_NAME = "com.whatsapp";
    public static final String WHATSAPP_BUSINESS_PACKAGE_NAME = "com.whatsapp.w4b";

    private static final String MAIN_PACK_ID = "twitsticker_main";
    private static final String DEFAULT_PACK_NAME = "TwitSticker";
    private static final String DEFAULT_AUTHOR = "gifsticker.site";

    // WhatsApp's rules for a sticker pack. One file that breaks them makes WhatsApp refuse the whole pack.
    private static final int MIN_STICKERS_PER_PACK = 3;
    private static final int MAX_STICKERS_PER_PACK = 30;
    private static final long MAX_STICKER_BYTES = 500 * 1024;
    private static final int STICKER_SIZE_PX = 512;

    // Fill a pack that has fewer than 3 stickers of its own
    private static final String[] STARTER_FILES = {"starter1.webp", "starter2.webp", "starter3.webp"};
    private static final String[][] STARTER_EMOJIS = {{"🔥", "✨"}, {"😂", "🎉"}, {"🚀", "⭐"}};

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

        try {
            String jsonStr = new String(new AtomicFile(configFile).readFully(), "UTF-8");
            if (jsonStr.isEmpty()) return list;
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
                if ("https://gifsticker.site".equals(pack.publisherWebsite)
                        || "https://stickers-joln.onrender.com".equals(pack.publisherWebsite)) {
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

            // Written in one go, so an interruption can't damage the list of saved stickers
            AtomicFile file = new AtomicFile(configFile);
            FileOutputStream fos = file.startWrite();
            try {
                fos.write(arr.toString(2).getBytes("UTF-8"));
                file.finishWrite(fos);
            } catch (IOException e) {
                file.failWrite(fos);
                throw e;
            }
        } catch (Exception e) {
            Log.e(TAG, "Error saving packs: " + e.getMessage(), e);
        }
    }

    /**
     * Adds a sticker to the pack with this name and author, keeping the stickers already in it. When a pack is full
     * the next one is started. Returns the pack the sticker went into.
     */
    public synchronized StickerPack addSticker(String packName, String author, File stickerFile, List<String> emojis, File soundFile) throws IOException {
        if (!isValidSticker(stickerFile)) {
            throw new IOException("This sticker isn't in a format WhatsApp accepts");
        }
        String name = (packName != null && !packName.trim().isEmpty()) ? packName.trim() : DEFAULT_PACK_NAME;
        String publisher = (author != null && !author.trim().isEmpty()) ? author.trim() : DEFAULT_AUTHOR;

        List<StickerPack> packs = getPacks();
        StickerPack pack = findOrCreatePack(packs, name, publisher, stickerFile.getName());
        File packDir = getPackDir(pack.identifier);

        copyFile(stickerFile, new File(packDir, stickerFile.getName()));
        String soundFileName = "";
        if (soundFile != null && soundFile.length() > 0 && soundFile.length() <= 1024 * 1024) {
            copyFile(soundFile, new File(packDir, soundFile.getName()));
            soundFileName = soundFile.getName();
        }

        // WhatsApp allows at most 3 emojis per sticker
        List<String> cleanEmojis = new ArrayList<>();
        if (emojis != null) {
            for (String em : emojis) {
                if (em != null && !em.trim().isEmpty() && cleanEmojis.size() < 3) cleanEmojis.add(em.trim());
            }
        }
        if (cleanEmojis.isEmpty()) cleanEmojis = Arrays.asList(STARTER_EMOJIS[0]);

        removeFromList(pack, stickerFile.getName()); // the same sticker again: replace it
        pack.stickers.add(0, new Sticker(stickerFile.getName(), cleanEmojis, "", soundFileName));
        refreshPack(pack);
        savePacks(packs);
        return pack;
    }

    /** Takes a sticker out of every pack it is in and deletes its files. */
    public synchronized void removeSticker(String stickerFileName) {
        List<StickerPack> packs = getPacks();
        boolean changed = false;
        for (StickerPack pack : packs) {
            Sticker removed = isStarter(stickerFileName) ? null : removeFromList(pack, stickerFileName);
            if (removed == null) continue;
            changed = true;
            File packDir = getPackDir(pack.identifier);
            new File(packDir, removed.imageFileName).delete();
            if (removed.soundFileName != null && !removed.soundFileName.isEmpty()) {
                new File(packDir, removed.soundFileName).delete();
            }
            refreshPack(pack);
        }
        if (changed) savePacks(packs);
    }

    /**
     * Stickers with the standard name go into the main pack. Each custom name and author gets a pack of its own.
     * Full packs continue as "Name 2", "Name 3" and so on.
     */
    private StickerPack findOrCreatePack(List<StickerPack> packs, String name, String publisher, String stickerFileName) {
        boolean isDefault = name.equals(DEFAULT_PACK_NAME) && publisher.equals(DEFAULT_AUTHOR);
        String baseId = isDefault ? MAIN_PACK_ID : "pack_" + Integer.toHexString((name + "\n" + publisher).hashCode());

        StickerPack withRoom = null;
        int volume = 1;
        for (; ; volume++) {
            StickerPack pack = findPack(packs, volumeId(baseId, volume));
            if (pack == null) break;
            if (contains(pack, stickerFileName)) return pack;
            if (withRoom == null && countOwnStickers(pack) < MAX_STICKERS_PER_PACK) withRoom = pack;
        }
        if (withRoom == null) {
            withRoom = new StickerPack(volumeId(baseId, volume), name, publisher, "tray.png");
            withRoom.animatedStickerPack = true;
            packs.add(withRoom);
        } else {
            volume = volumeOf(withRoom, baseId);
        }
        withRoom.name = volume == 1 ? name : name + " " + volume;
        withRoom.publisher = publisher;
        withRoom.publisherWebsite = MainActivity.SERVER_URL;
        return withRoom;
    }

    private static String volumeId(String baseId, int volume) {
        return volume == 1 ? baseId : baseId + "_" + volume;
    }

    private static int volumeOf(StickerPack pack, String baseId) {
        int volume = 1;
        while (!pack.identifier.equals(volumeId(baseId, volume))) volume++;
        return volume;
    }

    /** Makes a changed pack ready for WhatsApp: only valid stickers, 3 to 30 of them, and a new version number. */
    private void refreshPack(StickerPack pack) {
        File packDir = getPackDir(pack.identifier);
        List<Sticker> own = new ArrayList<>();
        for (Sticker sticker : pack.stickers) {
            if (!isStarter(sticker.imageFileName) && isValidSticker(new File(packDir, sticker.imageFileName))) own.add(sticker);
        }
        pack.stickers.clear();
        pack.stickers.addAll(own);
        for (int i = 0; i < STARTER_FILES.length && pack.stickers.size() < MIN_STICKERS_PER_PACK; i++) {
            copyAssetToInternalStorage(STARTER_FILES[i], new File(packDir, STARTER_FILES[i]), true);
            pack.stickers.add(new Sticker(STARTER_FILES[i], Arrays.asList(STARTER_EMOJIS[i])));
        }
        pack.trayImageFile = "tray.png";
        copyAssetToInternalStorage("tray.png", new File(packDir, "tray.png"), true);
        pack.imageDataVersion = String.valueOf(System.currentTimeMillis()); // tells WhatsApp to load it again
    }

    private static StickerPack findPack(List<StickerPack> packs, String identifier) {
        for (StickerPack pack : packs) {
            if (pack.identifier.equals(identifier)) return pack;
        }
        return null;
    }

    private static boolean isStarter(String fileName) {
        return Arrays.asList(STARTER_FILES).contains(fileName);
    }

    private static boolean contains(StickerPack pack, String fileName) {
        for (Sticker sticker : pack.stickers) {
            if (sticker.imageFileName.equals(fileName)) return true;
        }
        return false;
    }

    private static int countOwnStickers(StickerPack pack) {
        int count = 0;
        for (Sticker sticker : pack.stickers) {
            if (!isStarter(sticker.imageFileName)) count++;
        }
        return count;
    }

    private static Sticker removeFromList(StickerPack pack, String fileName) {
        for (Iterator<Sticker> it = pack.stickers.iterator(); it.hasNext(); ) {
            Sticker sticker = it.next();
            if (sticker.imageFileName.equals(fileName)) {
                it.remove();
                return sticker;
            }
        }
        return null;
    }

    /** Checks the start of the file for what WhatsApp requires: an animated 512x512 WebP of at most 500 KB. */
    static boolean isValidSticker(File file) {
        if (file == null || file.length() < 30 || file.length() > MAX_STICKER_BYTES) return false;
        byte[] h = new byte[30];
        try (FileInputStream in = new FileInputStream(file)) {
            int read = 0;
            while (read < h.length) {
                int n = in.read(h, read, h.length - read);
                if (n < 0) return false;
                read += n;
            }
        } catch (IOException e) {
            return false;
        }
        boolean isExtendedWebp = h[0] == 'R' && h[1] == 'I' && h[2] == 'F' && h[3] == 'F'
                && h[8] == 'W' && h[9] == 'E' && h[10] == 'B' && h[11] == 'P'
                && h[12] == 'V' && h[13] == 'P' && h[14] == '8' && h[15] == 'X';
        boolean isAnimated = (h[20] & 0x02) != 0;
        int width = 1 + ((h[24] & 0xFF) | (h[25] & 0xFF) << 8 | (h[26] & 0xFF) << 16);
        int height = 1 + ((h[27] & 0xFF) | (h[28] & 0xFF) << 8 | (h[29] & 0xFF) << 16);
        return isExtendedWebp && isAnimated && width == STICKER_SIZE_PX && height == STICKER_SIZE_PX;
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

    private void copyFile(File src, File dst) throws IOException {
        try (InputStream in = new FileInputStream(src);
             OutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[4096];
            int len;
            while ((len = in.read(buf)) > 0) {
                out.write(buf, 0, len);
            }
        }
    }
}
