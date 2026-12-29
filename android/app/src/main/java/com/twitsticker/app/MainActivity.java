package com.twitsticker.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.DownloadManager;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Message;
import android.provider.OpenableColumns;
import android.text.TextUtils;
import android.util.Log;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ProgressBar;
import android.widget.Toast;

import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.appcompat.widget.Toolbar;
import androidx.core.content.ContextCompat;
import androidx.core.content.IntentCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.tasks.Task;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.io.InputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends AppCompatActivity {
    private static final String TAG = "MainActivity";
    static final String SERVER_HOST = "app.gifsticker.site";
    public static final String SERVER_URL = "https://" + SERVER_HOST;
    /** Public website whose homepage opens in the app (App Link filter in AndroidManifest.xml). */
    private static final String WEBSITE_HOST = "gifsticker.site";
    private static final String NATIVE_SHARED_MEDIA_PATH = "/__native_shared_media__";

    private GoogleSignInClient googleSignInClient;

    private WebView webView;
    private SwipeRefreshLayout swipeRefresh;
    private ProgressBar progressBar;
    private StickerPackManager packManager;
    private WebAppInterface webAppInterface;
    private OnBackPressedCallback backPressedCallback;

    private ValueCallback<Uri[]> fileUploadCallback;
    private String pendingSharedUrl = null;
    private String pendingPageUrl = null;
    private Uri pendingSharedMediaUri = null;
    private String pendingSharedMediaName = null;
    private String pendingSharedMediaMime = null;
    private boolean isPageReady = false;

    private ActivityResultLauncher<Intent> fileChooserLauncher;
    private ActivityResultLauncher<Intent> googleSignInLauncher;
    private ActivityResultLauncher<Intent> whatsappPackLauncher;
    private ActivityResultLauncher<String> notificationPermissionLauncher;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        EdgeToEdge.enable(this);
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        registerActivityResultLaunchers();

        Toolbar toolbar = findViewById(R.id.toolbar);
        setSupportActionBar(toolbar);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setTitle("TwitSticker");
        }

        View mainLayout = findViewById(R.id.mainLayout);
        if (mainLayout != null) {
            ViewCompat.setOnApplyWindowInsetsListener(mainLayout, (v, windowInsets) -> {
                Insets systemBars = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                int bottomInset = Math.max(systemBars.bottom, ime.bottom);

                toolbar.setPadding(0, systemBars.top, 0, 0);
                v.setPadding(systemBars.left, 0, systemBars.right, bottomInset);

                return windowInsets;
            });
        }

        WindowInsetsControllerCompat insetsController = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (insetsController != null) {
            insetsController.setAppearanceLightStatusBars(false);
            insetsController.setAppearanceLightNavigationBars(false);
        }

        packManager = new StickerPackManager(this);
        webAppInterface = new WebAppInterface(this, packManager);

        progressBar = findViewById(R.id.progressBar);
        swipeRefresh = findViewById(R.id.swipeRefresh);
        webView = findViewById(R.id.webView);

        setupPredictiveBackNavigation();
        setupWebView();
        setupPushNotifications();
        handleIntent(getIntent());

        swipeRefresh.setOnRefreshListener(() -> webView.reload());
        swipeRefresh.setOnChildScrollUpCallback((parent, child) -> webView.getScrollY() > 0);
        webView.setOnScrollChangeListener((v, scrollX, scrollY, oldScrollX, oldScrollY) -> {
            swipeRefresh.setEnabled(scrollY == 0);
        });

        loadCurrentServer();
    }

    private void registerActivityResultLaunchers() {
        fileChooserLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (fileUploadCallback != null) {
                        Uri[] results = null;
                        Intent data = result.getData();
                        if (result.getResultCode() == RESULT_OK && data != null) {
                            if (data.getDataString() != null) {
                                results = new Uri[]{Uri.parse(data.getDataString())};
                            } else if (data.getClipData() != null) {
                                final int count = data.getClipData().getItemCount();
                                results = new Uri[count];
                                for (int i = 0; i < count; i++) {
                                    results[i] = data.getClipData().getItemAt(i).getUri();
                                }
                            }
                        }
                        fileUploadCallback.onReceiveValue(results);
                        fileUploadCallback = null;
                    }
                }
        );

        googleSignInLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(result.getData());
                    try {
                        GoogleSignInAccount account = task.getResult(ApiException.class);
                        String idToken = account != null ? account.getIdToken() : null;
                        if (idToken != null && !idToken.isEmpty()) {
                            Log.d(TAG, "Native Google Sign-In succeeded");
                            notifyWebGoogleIdToken(idToken);
                        } else {
                            notifyWebGoogleSignInError("Could not retrieve Google ID token. Please try again.");
                        }
                    } catch (ApiException e) {
                        Log.w(TAG, "Native Google Sign-In failed/cancelled, code=" + e.getStatusCode(), e);
                        if (e.getStatusCode() == 12501) {
                            notifyWebGoogleSignInError("");
                        } else {
                            notifyWebGoogleSignInError("Google Sign-In failed (code " + e.getStatusCode() + ").");
                        }
                    }
                }
        );

        whatsappPackLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    int resultCode = result.getResultCode();
                    Intent data = result.getData();
                    if (resultCode == RESULT_OK) {
                        Toast.makeText(this, "🎉 Sticker Pack successfully added to WhatsApp!", Toast.LENGTH_LONG).show();
                    } else if (resultCode == RESULT_CANCELED && data != null) {
                        String validationError = data.getStringExtra("validation_error");
                        if (validationError != null) {
                            Log.e(TAG, "WhatsApp validation error: " + validationError);
                            Toast.makeText(this, "WhatsApp error: " + validationError, Toast.LENGTH_LONG).show();
                        }
                    }
                }
        );

        notificationPermissionLauncher = registerForActivityResult(
                new ActivityResultContracts.RequestPermission(),
                isGranted -> {
                    if (Boolean.TRUE.equals(isGranted)) {
                        Log.d(TAG, "POST_NOTIFICATIONS permission granted by user");
                        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                        TwitStickerMessagingService.ensureNotificationChannel(nm);
                        FirebaseMessaging.getInstance().subscribeToTopic("all_users");
                        FirebaseMessaging.getInstance().subscribeToTopic("announcements");
                    }
                }
        );
    }

    private void setupPredictiveBackNavigation() {
        backPressedCallback = new OnBackPressedCallback(false) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                }
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backPressedCallback);
    }

    private void updateBackNavigationState() {
        if (backPressedCallback != null) {
            backPressedCallback.setEnabled(webView != null && webView.canGoBack());
        }
    }

    public ActivityResultLauncher<Intent> getWhatsappPackLauncher() {
        return whatsappPackLauncher;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    private void setupPushNotifications() {
        try {
            FirebaseApp.initializeApp(this);

            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            TwitStickerMessagingService.ensureNotificationChannel(nm);

            if (Build.VERSION.SDK_INT >= 33) {
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                    notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS);
                }
            }

            FirebaseMessaging.getInstance().getToken()
                    .addOnCompleteListener(task -> {
                        if (!task.isSuccessful()) {
                            Log.w(TAG, "Fetching FCM registration token failed", task.getException());
                        }
                    });

            FirebaseMessaging.getInstance().subscribeToTopic("all_users")
                    .addOnCompleteListener(task -> Log.d(TAG, "FCM topic 'all_users' subscribed: " + task.isSuccessful()));
            FirebaseMessaging.getInstance().subscribeToTopic("announcements")
                    .addOnCompleteListener(task -> Log.d(TAG, "FCM topic 'announcements' subscribed: " + task.isSuccessful()));
        } catch (Exception e) {
            Log.w(TAG, "FCM setup notice: " + e.getMessage());
        }
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        String type = intent.getType();

        // Check if opened by tapping an FCM Push Notification carrying a URL / link extra
        Bundle extras = intent.getExtras();
        if (extras != null) {
            String notifUrl = extras.getString("notification_url");
            if (notifUrl == null) notifUrl = extras.getString("url");
            if (notifUrl == null) notifUrl = extras.getString("link");
            if (notifUrl != null && !notifUrl.trim().isEmpty()) {
                intent.removeExtra("notification_url");
                intent.removeExtra("url");
                intent.removeExtra("link");
                pendingSharedUrl = notifUrl.trim();
                injectSharedUrlIfReady();
                return;
            }
        }

        if (Intent.ACTION_SEND.equals(action) && type != null) {
            if ("text/plain".equals(type)) {
                String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
                if (sharedText != null) {
                    String extractedUrl = extractUrlFromText(sharedText);
                    if (extractedUrl != null) {
                        pendingSharedUrl = extractedUrl;
                        injectSharedUrlIfReady();
                    }
                }
            } else if (type.startsWith("image/") || type.startsWith("video/")) {
                Uri streamUri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
                if (streamUri != null) {
                    String resolvedMime = getContentResolver().getType(streamUri);
                    if (TextUtils.isEmpty(resolvedMime)) {
                        resolvedMime = type;
                    }
                    pendingSharedMediaUri = streamUri;
                    pendingSharedMediaMime = resolvedMime;
                    pendingSharedMediaName = resolveDisplayName(streamUri, resolvedMime);
                    injectSharedMediaIfReady();
                }
            }
        } else if (Intent.ACTION_VIEW.equals(action)) {
            Uri data = intent.getData();
            if (data != null) {
                if ("https".equalsIgnoreCase(data.getScheme()) && WEBSITE_HOST.equalsIgnoreCase(data.getHost())) {
                    openWebsiteLink(data);
                    return;
                }
                if ("twitsticker".equalsIgnoreCase(data.getScheme()) &&
                    ("add".equalsIgnoreCase(data.getHost()) || data.getQueryParameter("stickerId") != null || data.getQueryParameter("url") != null)) {
                    String stickerId = data.getQueryParameter("stickerId");
                    String stickerUrl = data.getQueryParameter("url");
                    String soundUrl = data.getQueryParameter("soundUrl");
                    String packName = data.getQueryParameter("packName");
                    String author = data.getQueryParameter("author");
                    String emojis = data.getQueryParameter("emojis");
                    if (stickerUrl != null && !stickerUrl.isEmpty() && webAppInterface != null) {
                        if (soundUrl != null && !soundUrl.isEmpty()) {
                            webAppInterface.addStickerToWhatsAppWithSound(
                                stickerId != null ? stickerId : "sticker_" + System.currentTimeMillis(),
                                packName != null ? packName : "TwitSticker",
                                author != null ? author : "gifsticker.site",
                                stickerUrl,
                                emojis != null ? emojis : "[\"🔥\",\"✨\"]",
                                soundUrl
                            );
                        } else {
                            webAppInterface.addStickerToWhatsApp(
                                stickerId != null ? stickerId : "sticker_" + System.currentTimeMillis(),
                                packName != null ? packName : "TwitSticker",
                                author != null ? author : "gifsticker.site",
                                stickerUrl,
                                emojis != null ? emojis : "[\"🔥\",\"✨\"]"
                            );
                        }
                        return;
                    }
                }
                pendingSharedUrl = data.toString();
                injectSharedUrlIfReady();
            }
        }
    }

    private String resolveDisplayName(Uri uri, String mimeType) {
        String name = null;
        try (Cursor cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    name = cursor.getString(idx);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not query display name for shared media: " + e.getMessage());
        }
        if (TextUtils.isEmpty(name)) {
            String ext = "bin";
            if (mimeType != null) {
                String lower = mimeType.toLowerCase(Locale.US);
                if (lower.contains("gif")) ext = "gif";
                else if (lower.contains("webp")) ext = "webp";
                else if (lower.contains("png")) ext = "png";
                else if (lower.contains("jpeg") || lower.contains("jpg")) ext = "jpg";
                else if (lower.contains("webm")) ext = "webm";
                else if (lower.contains("quicktime") || lower.contains("mov")) ext = "mov";
                else if (lower.startsWith("video/")) ext = "mp4";
                else if (lower.startsWith("image/")) ext = "png";
            }
            name = "shared_media_" + System.currentTimeMillis() + "." + ext;
        }
        return name;
    }

    private String extractUrlFromText(String text) {
        Pattern pattern = Pattern.compile("https?://[\\w\\d:#@%/;$()~_?\\+-=\\\\\\.&]+", Pattern.CASE_INSENSITIVE);
        Matcher matcher = pattern.matcher(text);
        if (matcher.find()) {
            return matcher.group(0);
        }
        return text.trim();
    }

    /** Opens a gifsticker.site link as a page in the app, rather than importing it as sticker media. */
    private void openWebsiteLink(Uri link) {
        String pageUrl = link.buildUpon().authority(SERVER_HOST).build().toString();
        String currentUrl = webView.getUrl();
        if (currentUrl == null) {
            // The app is still starting: loadCurrentServer() opens this page.
            pendingPageUrl = pageUrl;
            return;
        }
        Uri current = Uri.parse(currentUrl);
        String path = current.getPath();
        boolean onHomepage = SERVER_HOST.equalsIgnoreCase(current.getHost())
                && (TextUtils.isEmpty(path) || "/".equals(path));
        // Already on the homepage: don't reload, so a sticker being edited isn't lost.
        if (!onHomepage) {
            webView.loadUrl(pageUrl);
        }
    }

    private void injectSharedUrlIfReady() {
        if (pendingSharedUrl != null && webView != null && isPageReady) {
            String quotedUrl = JSONObject.quote(pendingSharedUrl);
            String script = "if (window.handleSharedUrl) { window.handleSharedUrl(" + quotedUrl + "); } " +
                            "else { var el = document.getElementById('tweetUrlInput'); if (el) { el.value = " + quotedUrl + "; var btn = document.getElementById('fetchBtn'); if(btn) btn.click(); } }";
            webView.evaluateJavascript(script, null);
            pendingSharedUrl = null;
        }
    }

    private void injectSharedMediaIfReady() {
        if (pendingSharedMediaUri != null && webView != null && isPageReady) {
            String mediaUrl = SERVER_URL + NATIVE_SHARED_MEDIA_PATH + "?t=" + System.currentTimeMillis();
            String quotedUrl = JSONObject.quote(mediaUrl);
            String quotedName = JSONObject.quote(pendingSharedMediaName != null ? pendingSharedMediaName : "shared_media");
            String quotedMime = JSONObject.quote(pendingSharedMediaMime != null ? pendingSharedMediaMime : "application/octet-stream");
            String script =
                    "(async function(){" +
                    "  var u=" + quotedUrl + ", n=" + quotedName + ", m=" + quotedMime + ";" +
                    "  if (window.handleSharedMedia) { window.handleSharedMedia(u, n, m); return; }" +
                    "  try {" +
                    "    var res = await fetch(u);" +
                    "    var blob = await res.blob();" +
                    "    var file = new File([blob], n, { type: m || blob.type });" +
                    "    var input = document.getElementById('fileInput');" +
                    "    if (input) {" +
                    "      var dt = new DataTransfer(); dt.items.add(file); input.files = dt.files;" +
                    "      input.dispatchEvent(new Event('change', { bubbles: true }));" +
                    "    }" +
                    "  } catch(e) { console.error('Shared media handoff failed', e); }" +
                    "})();";
            webView.evaluateJavascript(script, null);
        }
    }

    private boolean isInAppHost(String host) {
        if (host == null) return false;
        String lower = host.toLowerCase(Locale.US);
        return lower.equals(SERVER_HOST)
                || lower.equals("checkout.paystack.com")
                || lower.endsWith(".paystack.com")
                || lower.endsWith(".paystack.co");
    }

    private void openExternalUri(Uri uri) {
        if (uri == null) return;
        try {
            Intent intent;
            if ("intent".equalsIgnoreCase(uri.getScheme())) {
                intent = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
                // The link comes from a web page: only let it open screens meant for web links, never a chosen one
                intent.addCategory(Intent.CATEGORY_BROWSABLE);
                intent.setComponent(null);
                intent.setSelector(null);
                intent.setFlags(0);
            } else {
                intent = new Intent(Intent.ACTION_VIEW, uri);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No app found to open this link.", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Log.w(TAG, "Failed to open external URI: " + uri, e);
        }
    }

    private void handleWebDownload(String url, String userAgent, String contentDisposition, String mimeType) {
        if (TextUtils.isEmpty(url)) return;
        if (url.startsWith("blob:") || url.startsWith("data:")) {
            Toast.makeText(this, "Use the WhatsApp button to save this sticker directly.", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            String fileName = URLUtil.guessFileName(url, contentDisposition, mimeType);
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            if (!TextUtils.isEmpty(mimeType)) {
                request.setMimeType(mimeType);
            }
            String cookies = CookieManager.getInstance().getCookie(url);
            if (!TextUtils.isEmpty(cookies)) {
                request.addRequestHeader("cookie", cookies);
            }
            if (!TextUtils.isEmpty(userAgent)) {
                request.addRequestHeader("User-Agent", userAgent);
            }
            request.setTitle(fileName);
            request.setDescription("Downloading from TwitSticker...");
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);

            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm != null) {
                dm.enqueue(request);
                Toast.makeText(this, "Downloading " + fileName + "...", Toast.LENGTH_SHORT).show();
            } else {
                openExternalUri(Uri.parse(url));
            }
        } catch (Exception e) {
            Log.w(TAG, "DownloadManager failed, falling back to browser: " + e.getMessage());
            openExternalUri(Uri.parse(url));
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void setupWebView() {
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setUserAgentString(settings.getUserAgentString() + " TwitStickerApp/" + BuildConfig.VERSION_NAME);

        // Add JavaScript bridge for WhatsApp native sticker export
        webView.addJavascriptInterface(webAppInterface, "TwitStickerNative");

        // Handle <a download> and file download responses natively via DownloadManager
        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) ->
                handleWebDownload(url, userAgent, contentDisposition, mimeType));

        webView.setWebViewClient(new WebViewClient() {
            @Nullable
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && NATIVE_SHARED_MEDIA_PATH.equals(uri.getPath()) && pendingSharedMediaUri != null) {
                    try {
                        InputStream is = getContentResolver().openInputStream(pendingSharedMediaUri);
                        if (is != null) {
                            String mime = pendingSharedMediaMime != null ? pendingSharedMediaMime : "application/octet-stream";
                            Map<String, String> headers = new HashMap<>();
                            headers.put("Cache-Control", "no-store");
                            return new WebResourceResponse(mime, null, 200, "OK", headers, is);
                        }
                    } catch (Exception e) {
                        Log.e(TAG, "Failed to stream shared media to WebView", e);
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;

                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.US) : "";
                if ("twitsticker".equals(scheme)) {
                    handleIntent(new Intent(Intent.ACTION_VIEW, uri));
                    return true;
                }

                if ("http".equals(scheme) || "https".equals(scheme)) {
                    if (isInAppHost(uri.getHost())) {
                        return false;
                    }
                    openExternalUri(uri);
                    return true;
                }

                // whatsapp://, mailto:, tel:, intent://, etc.
                openExternalUri(uri);
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                isPageReady = false;
                progressBar.setVisibility(View.VISIBLE);
                updateBackNavigationState();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                isPageReady = true;
                progressBar.setVisibility(View.GONE);
                swipeRefresh.setRefreshing(false);
                updateBackNavigationState();
                injectSharedUrlIfReady();
                injectSharedMediaIfReady();
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                super.doUpdateVisitedHistory(view, url, isReload);
                updateBackNavigationState();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request.isForMainFrame()) {
                    progressBar.setVisibility(View.GONE);
                    swipeRefresh.setRefreshing(false);
                    showConnectionErrorDialog();
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progressBar.setProgress(newProgress);
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                WebView tempWebView = new WebView(MainActivity.this);
                tempWebView.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                        Uri target = req.getUrl();
                        if (target != null) {
                            if (isInAppHost(target.getHost())) {
                                webView.loadUrl(target.toString());
                            } else {
                                openExternalUri(target);
                            }
                        }
                        v.destroy();
                        return true;
                    }
                });
                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(tempWebView);
                resultMsg.sendToTarget();
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                if (fileUploadCallback != null) {
                    fileUploadCallback.onReceiveValue(null);
                }
                fileUploadCallback = filePathCallback;

                Intent intent = fileChooserParams.createIntent();
                try {
                    fileChooserLauncher.launch(intent);
                } catch (Exception e) {
                    fileUploadCallback = null;
                    return false;
                }
                return true;
            }
        });
    }

    public String getServerBaseUrl() {
        return SERVER_URL;
    }

    private GoogleSignInClient getOrCreateGoogleSignInClient() {
        if (googleSignInClient != null) return googleSignInClient;

        int webClientIdRes = getResources().getIdentifier("default_web_client_id", "string", getPackageName());
        if (webClientIdRes == 0) {
            return null;
        }
        String webClientId = getString(webClientIdRes);
        if (TextUtils.isEmpty(webClientId)) {
            return null;
        }

        GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                .requestIdToken(webClientId)
                .requestEmail()
                .build();
        googleSignInClient = GoogleSignIn.getClient(this, gso);
        return googleSignInClient;
    }

    public void launchNativeGoogleSignIn() {
        GoogleSignInClient client = getOrCreateGoogleSignInClient();
        if (client == null) {
            notifyWebGoogleSignInError("Google Sign-In is not configured in google-services.json yet (missing default_web_client_id).");
            return;
        }
        client.signOut().addOnCompleteListener(this, task -> {
            Intent signInIntent = client.getSignInIntent();
            googleSignInLauncher.launch(signInIntent);
        });
    }

    public void signOutNativeGoogle() {
        GoogleSignInClient client = getOrCreateGoogleSignInClient();
        if (client != null) {
            client.signOut();
        }
    }

    private void notifyWebGoogleIdToken(String idToken) {
        if (webView == null) return;
        String js = "if (window.TwitPro && window.TwitPro.onNativeGoogleIdToken) { window.TwitPro.onNativeGoogleIdToken(" + JSONObject.quote(idToken) + "); }";
        webView.evaluateJavascript(js, null);
    }

    private void notifyWebGoogleSignInError(String message) {
        if (webView == null) return;
        String js = "if (window.TwitPro && window.TwitPro.onNativeGoogleSignInError) { window.TwitPro.onNativeGoogleSignInError(" + JSONObject.quote(message) + "); }";
        webView.evaluateJavascript(js, null);
    }

    private void loadCurrentServer() {
        webView.loadUrl(pendingPageUrl != null ? pendingPageUrl : SERVER_URL);
        pendingPageUrl = null;
    }

    private void showConnectionErrorDialog() {
        new AlertDialog.Builder(this)
            .setTitle("Connection Error")
            .setMessage("Cannot reach TwitSticker server at " + SERVER_URL + ".\nPlease check your internet connection and try again.")
            .setPositiveButton("Retry", (dialog, which) -> webView.reload())
            .setNegativeButton("Dismiss", null)
            .show();
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        getMenuInflater().inflate(R.menu.main_menu, menu);
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        int id = item.getItemId();
        if (id == R.id.action_open_whatsapp_pack) {
            packManager.addPackToWhatsApp(this, "twitsticker_main");
            return true;
        } else if (id == R.id.action_refresh) {
            webView.reload();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }
}
