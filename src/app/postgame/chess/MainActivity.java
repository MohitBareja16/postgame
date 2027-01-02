package app.postgame.chess;

import android.annotation.SuppressLint;
import android.annotation.TargetApi;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;

import org.json.JSONException;
import org.json.JSONObject;

/** The app's one screen. Its pages are in assets/ui; this class gives them access to the phone. */
public class MainActivity extends Activity {
    static volatile boolean visible;
    private static final String PICTURES = "https://postgame.invalid/card/"; // never leaves the phone

    private WebView web;
    private String openCard = "";

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved == null) take(getIntent());
        web = new WebView(this);
        web.setBackgroundColor(dark() ? 0xFF12181B : 0xFFF1F4F2);
        web.getSettings().setJavaScriptEnabled(true);
        web.setWebViewClient(new WebViewClient() {
            // Only the pages inside the app are ever shown here.
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                return url.startsWith("file:///android_asset/ui/") ? null : picture(url);
            }
        });
        web.addJavascriptInterface(new Phone(), "phone");
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(dark() ? 0xFF12181B : 0xFFF1F4F2);
        frame.addView(web);
        if (Build.VERSION.SDK_INT >= 35) fit(frame);
        setContentView(frame);
        if (Build.VERSION.SDK_INT >= 33) listenForBack();
        web.loadUrl("file:///android_asset/ui/index.html");
    }

    /** From Android 15 on, apps are drawn behind the bars and the keyboard, so leave room for them. */
    @TargetApi(35)
    private static void fit(View frame) {
        frame.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override public WindowInsets onApplyWindowInsets(View view, WindowInsets insets) {
                Insets room = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(room.left, room.top, room.right, room.bottom);
                return WindowInsets.CONSUMED;
            }
        });
    }

    @TargetApi(33)
    private void listenForBack() {
        getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, new OnBackInvokedCallback() {
            @Override public void onBackInvoked() { back(); }
        });
    }

    /** Card pictures come from the phone's own files. Anything else is refused. */
    private WebResourceResponse picture(String url) {
        if (url.matches("\\Q" + PICTURES + "\\E\\d+\\.png(\\?\\d+)?")) { // the number after ? changes when the card does
            try {
                File file = Cards.picture(this, url.substring(PICTURES.length(), url.indexOf(".png")));
                if (file.exists()) return new WebResourceResponse("image/png", null, new FileInputStream(file));
            } catch (IOException | RuntimeException e) {
                // Answered below.
            }
        }
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0]));
    }

    private boolean dark() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private void take(Intent intent) {
        String card = intent == null ? null : intent.getStringExtra("card");
        if (card != null) openCard = card;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        take(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        WatchService.sync(this);
        web.onResume();
        web.evaluateJavascript("window.resumed&&resumed()", null);
    }

    @Override
    protected void onPause() {
        visible = false;
        web.onPause();
        super.onPause();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        // "Don't allow" twice means Android won't ask again, so go to the settings page instead.
        if (results.length == 1 && results[0] != PackageManager.PERMISSION_GRANTED && !shouldShowRequestPermissionRationale(permissions[0])) show("notificationSettings");
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() { // before Android 13
        back();
    }

    private void back() {
        web.evaluateJavascript("!!(window.goBack&&goBack())", new ValueCallback<String>() {
            @Override public void onReceiveValue(String handled) {
                if (!"true".equals(handled)) moveTaskToBack(true);
            }
        });
    }

    private void answer(final int id, final boolean ok, final String value) {
        runOnUiThread(new Runnable() {
            @Override public void run() {
                if (isDestroyed()) return;
                web.evaluateJavascript("answer(" + id + "," + ok + "," + JSONObject.quote(value) + ")", null);
            }
        });
    }

    private void keepScreenOn(final boolean on) {
        runOnUiThread(new Runnable() {
            @Override public void run() {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        });
    }

    private void show(String what) {
        Uri self = Uri.parse("package:" + getPackageName());
        Intent info = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, self);
        if (what.equals("botfather")) web("https://t.me/BotFather?text=%2Fnewbot");
        else if (what.equals("discord")) web("https://discord.com/channels/@me");
        else if (what.equals("signup")) web("https://dash.cloudflare.com/sign-up");
        else if (what.equals("key")) web("https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%5D&accountId=%2A&zoneId=all&name=Postgame");
        else if (what.equals("source")) web("https://github.com/" + Release.REPO);
        else if (what.matches("bot:\\w{5,40}")) web("https://t.me/" + what.substring(4) + "?start=1");
        else if (what.matches("link:https://(lichess\\.org|www\\.chess\\.com|[a-z0-9-]+\\.[a-z0-9-]+\\.workers\\.dev)/[\\w/#.-]*")) web(what.substring(5));
        else if (what.equals("info")) go(info, null);
        else if (what.equals("battery")) go(new Intent("android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS", self), info);
        else if (what.equals("usage")) go(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS, self), new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS));
        else if (what.equals("installs")) go(new Intent("android.settings.MANAGE_UNKNOWN_APP_SOURCES", self), info);
        else if (what.equals("notifications")) requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 1);
        else if (what.equals("notificationSettings")) go(new Intent("android.settings.APP_NOTIFICATION_SETTINGS").putExtra("android.provider.extra.APP_PACKAGE", getPackageName()), info);
        else if (what.equals("chess")) {
            Intent chess = getPackageManager().getLaunchIntentForPackage(WatchService.CHESS);
            if (chess == null) web("https://play.google.com/store/apps/details?id=" + WatchService.CHESS);
            else go(chess, null);
        }
    }

    private void web(String url) {
        go(new Intent(Intent.ACTION_VIEW, Uri.parse(url)), null);
    }

    private void go(Intent intent, Intent otherwise) {
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException | SecurityException e) {
            if (otherwise != null) go(otherwise, null);
            else Toast.makeText(this, "Your phone has no app that can open this.", Toast.LENGTH_LONG).show();
        }
    }

    /** Whether Android lets this app install its own updates. */
    private boolean mayInstall() {
        return getPackageManager().canRequestPackageInstalls();
    }

    /** Installed from a file, in which case Android blocks the usage access switch until the person allows it. */
    private boolean fromFile() {
        if (Build.VERSION.SDK_INT < 33) return false;
        try {
            int source = getPackageManager().getInstallSourceInfo(getPackageName()).getPackageSource();
            return source == PackageInstaller.PACKAGE_SOURCE_LOCAL_FILE || source == PackageInstaller.PACKAGE_SOURCE_DOWNLOADED_FILE;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    /** What the pages can ask the phone to do. */
    private class Phone {
        private final Context context = MainActivity.this;
        private final Setup setup = new Setup(new Setup.Files() {
            @Override public InputStream open(String name) throws IOException { return getAssets().open("bot/" + name); }
        });
        private int botVersion;

        @JavascriptInterface
        public String state() {
            try {
                SharedPreferences s = Store.of(context);
                PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
                String status = s.getString(Store.STATUS, "");
                JSONObject update = Updater.waiting(context);
                if (botVersion == 0) {
                    try { botVersion = setup.version(); } catch (IOException e) { botVersion = -1; }
                }
                return new JSONObject()
                    .put("user", s.getString(Store.USER, ""))
                    .put("linked", !s.getString(Store.PING, "").isEmpty())
                    .put("on", !s.getBoolean(Store.OFF, false))
                    .put("step", s.getString(Store.STEP, ""))
                    .put("status", status.isEmpty() ? null : new JSONObject(status))
                    .put("library", Cards.library(context).stamp())
                    .put("view", s.getString(Store.VIEW, ""))
                    .put("botVersion", botVersion)
                    .put("cloudKey", Store.hasCloudKey(context))
                    .put("usage", WatchService.allowed(context))
                    .put("battery", power.isIgnoringBatteryOptimizations(getPackageName()))
                    .put("notifications", Notices.allowed(context))
                    .put("left", s.getLong(Store.LEFT, 0))
                    .put("sent", s.getLong(Store.SENT, 0))
                    .put("problem", s.getString(Store.PROBLEM, ""))
                    .put("version", Updater.installed(context))
                    .put("update", update)
                    .put("updateProblem", s.getString(Store.UPDATE_PROBLEM, ""))
                    .put("mayInstall", mayInstall())
                    .put("fromFile", fromFile())
                    .put("dark", dark())
                    .put("sdk", Build.VERSION.SDK_INT)
                    .put("maker", Build.MANUFACTURER)
                    .toString();
            } catch (JSONException e) {
                return "{}";
            }
        }

        /** Every game that is kept. Long, so the pages only ask again when state().library has changed. */
        @JavascriptInterface
        public String games() {
            return Cards.library(context).shown().toString();
        }

        /** Pins, deletes or brings back a game, or notes solved puzzles. See Library.edit. */
        @JavascriptInterface
        public void edit(String id, String patch) {
            try {
                Cards.library(context).edit(id, new JSONObject(patch), Cards.now());
            } catch (IOException | JSONException e) {
                android.util.Log.w("Postgame", "edit", e);
            }
        }

        @JavascriptInterface
        public void view(String how) {
            Store.of(context).edit().putString(Store.VIEW, how).apply();
        }

        /** The card whose notification was tapped, once. */
        @JavascriptInterface
        public String opened() {
            String card = openCard;
            openCard = "";
            return card;
        }

        @JavascriptInterface
        public void step(String name) {
            Store.of(context).edit().putString(Store.STEP, name).apply();
        }

        @JavascriptInterface
        public void turn(boolean on) {
            WatchService.turn(context, on);
        }

        @JavascriptInterface
        public void open(final String what) {
            runOnUiThread(new Runnable() {
                @Override public void run() { show(what); }
            });
        }

        @JavascriptInterface
        public void copy(String text) {
            ((ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("Postgame", text));
        }

        @JavascriptInterface
        public String paste() {
            ClipData clip = ((ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE)).getPrimaryClip();
            if (clip == null || clip.getItemCount() == 0) return "";
            CharSequence text = clip.getItemAt(0).coerceToText(context);
            return text == null ? "" : text.toString();
        }

        /** Work that takes a while. The answer comes back through answer() in app.js. */
        @JavascriptInterface
        public void call(final int id, final String what, final String a, final String b) {
            new Thread("work") {
                @Override public void run() {
                    try {
                        answer(id, true, work(id, what, a, b));
                    } catch (Problem p) {
                        answer(id, false, p.code + "|" + p.getMessage());
                    } catch (IOException e) {
                        answer(id, false, "net|Couldn't reach your bot. Check your internet and try again.");
                    } catch (JSONException | RuntimeException e) {
                        android.util.Log.w("Postgame", what, e);
                        answer(id, false, "app|Something went wrong in the app. Try again.");
                    }
                }
            }.start();
        }

        private String work(final int id, String what, String a, String b) throws Problem, IOException, JSONException {
            SharedPreferences s = Store.of(context);
            String ping = s.getString(Store.PING, "");
            Setup.Progress progress = new Setup.Progress() {
                private String last = "";
                @Override public void at(String step, int percent) {
                    String now = percent > 0 ? step + " (" + percent + "%)" : step;
                    if (now.equals(last)) return;
                    last = now;
                    answer(-id, true, now);
                }
            };
            if (what.equals("player")) {
                String user = setup.player(a);
                s.edit().putString(Store.USER, user).apply();
                return user;
            }
            if (what.equals("create")) { // a: { key, keep, account, update }
                JSONObject in = new JSONObject(a);
                String key = in.optString("key").isEmpty() ? Store.cloudKey(context) : in.optString("key");
                if (key.isEmpty()) throw new Problem("nokey", "Paste a Cloudflare key first.");
                boolean update = in.optBoolean("update") && !ping.isEmpty();
                keepScreenOn(true);
                try {
                    String made = setup.create(s.getString(Store.USER, ""), key, in.optString("account"), update ? ping : "", progress);
                    if (!in.optString("key").isEmpty()) Store.keepCloudKey(context, in.optBoolean("keep") ? key : "");
                    if (!update) link(s, made);
                } catch (Problem p) {
                    if (p.code.equals("key") && in.optString("key").isEmpty()) { // the kept key was deleted or has expired
                        Store.keepCloudKey(context, "");
                        throw new Problem("nokey", "Your saved Cloudflare key no longer works. Make a new one.");
                    }
                    throw p;
                } finally {
                    keepScreenOn(false);
                }
                // A new bot starts with cards on this phone; the next page can change that.
                return took(update ? Cards.status(context) : bot().settings(new JSONObject().put("phone", true).put("user", s.getString(Store.USER, "")).toString()));
            }
            if (what.equals("link")) {
                link(s, setup.link(a));
                return took(Cards.status(context));
            }
            if (what.equals("status")) return took(Cards.status(context));
            if (what.equals("past")) return bot().past(a).toString();
            if (what.equals("review")) {
                JSONObject status = bot().review(a);
                if (status.optBoolean("phone")) CardJob.schedule(context, 120);
                return took(status);
            }
            if (what.equals("ask")) {
                JSONObject status = bot().ask();
                if (status.optBoolean("phone")) CardJob.schedule(context, 90);
                return took(status);
            }
            if (what.equals("settings")) {
                JSONObject status = bot().settings(a);
                s.edit().putString(Store.USER, status.optString("user")).apply();
                return took(status);
            }
            if (what.equals("test")) {
                if (Signal.send(context)) return s.getString(Store.PROBLEM, "");
                throw new Problem("net", "Couldn't reach your bot. Check your internet and try again.");
            }
            if (what.equals("check")) {
                if (!Updater.check(context, a.equals("now") ? 0 : 6 * 3600 * 1000L) && a.equals("now")) throw new Problem("net", "Couldn't reach GitHub. Check your internet and try again.");
                return "";
            }
            if (what.equals("install")) {
                Updater.install(context, progress);
                return "";
            }
            if (what.equals("forgetKey")) {
                Store.keepCloudKey(context, "");
                return "";
            }
            throw new Problem("app", "Something went wrong in the app. Try again.");
        }

        private Bot bot() {
            return new Bot(Store.of(context).getString(Store.PING, ""));
        }

        private String took(JSONObject status) throws IOException, JSONException {
            Cards.take(context, status, false);
            return status.toString();
        }

        private void link(SharedPreferences s, String ping) {
            s.edit().putString(Store.PING, ping).putString(Store.PROBLEM, "").remove(Store.STATUS).remove(Store.SEEN).remove(Store.OFF).commit();
            WatchService.sync(context);
        }
    }
}
