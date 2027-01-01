package app.postgame.chess;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.os.Build;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

import org.json.JSONException;
import org.json.JSONObject;

/** Finds new versions of the app on GitHub and installs them. Android only accepts ones signed with the same key. */
final class Updater {
    private static final long DAY = 24 * 3600 * 1000L;

    private Updater() {}

    static String installed(Context context) {
        try {
            return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The waiting update, or null. */
    static JSONObject waiting(Context context) {
        try {
            String kept = Store.of(context).getString(Store.UPDATE, "");
            JSONObject update = kept.isEmpty() ? null : new JSONObject(kept);
            return update != null && Release.compare(update.getString("version"), installed(context)) > 0 ? update : null;
        } catch (JSONException e) {
            return null;
        }
    }

    /** Asks GitHub, at most once in `every` milliseconds. Returns false if GitHub could not be reached. */
    static boolean check(Context context, long every) {
        SharedPreferences store = Store.of(context);
        long now = System.currentTimeMillis();
        if (Math.abs(now - store.getLong(Store.CHECKED, 0)) < every) return true;
        try {
            Http.Reply r = Http.get(Release.LATEST, null);
            JSONObject update;
            if (r.status == 200) {
                update = Release.newer(r.text, installed(context));
            } else if (r.status == 403 || r.status == 429) {
                // GitHub answers a limited number of these per connection, and phones on one network share it.
                // The release page has no such limit, but only tells the version.
                update = Release.newerPage(Http.redirect(Release.PAGE), installed(context));
            } else if (r.status == 404) {
                update = null;
            } else {
                return false;
            }
            store.edit().putLong(Store.CHECKED, now).putString(Store.UPDATE, update == null ? "" : update.toString()).apply();
            return true;
        } catch (IOException | JSONException e) {
            return false;
        }
    }

    /** Once a day, while the phone is online and awake anyway. */
    static void daily(Context context) {
        if (!check(context, DAY)) return;
        JSONObject update = waiting(context);
        if (update == null || update.optString("version").equals(Store.of(context).getString(Store.TOLD, ""))) return;
        Store.of(context).edit().putString(Store.TOLD, update.optString("version")).apply();
        if (Notices.allowed(context)) Notices.update(context, update.optString("version"));
    }

    static void install(Context context, Setup.Progress progress) throws Problem {
        JSONObject update = waiting(context);
        if (update == null) throw new Problem("update", "You already have the newest version.");
        Store.of(context).edit().putString(Store.UPDATE_PROBLEM, "").apply();
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        int id = -1;
        try {
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(context.getPackageName());
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED); // Android may still ask
            id = installer.createSession(params);
            PackageInstaller.Session session = installer.openSession(id);
            try {
                download(update, session, progress);
                if (Store.ready(context)) WatchJob.soon(context);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0); // Android adds the result to it
                session.commit(PendingIntent.getBroadcast(context, id, new Intent(context, InstallReceiver.class), flags).getIntentSender());
            } finally {
                session.close();
            }
        } catch (IOException e) {
            if (id >= 0) try { installer.abandonSession(id); } catch (RuntimeException gone) { /* already closed */ }
            throw new Problem("net", "The download didn't finish. Check your internet and try again.");
        }
    }

    private static void download(JSONObject update, PackageInstaller.Session session, Setup.Progress progress) throws IOException, Problem {
        HttpURLConnection c = (HttpURLConnection) new URL(update.optString("url")).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        try {
            if (c.getResponseCode() != 200) throw new IOException("status " + c.getResponseCode());
            long size = update.optLong("size");
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            InputStream in = c.getInputStream();
            OutputStream out = session.openWrite("Postgame.apk", 0, size > 0 ? size : -1);
            long done = 0;
            byte[] buffer = new byte[65536];
            for (int n; (n = in.read(buffer)) > 0; ) {
                out.write(buffer, 0, n);
                digest.update(buffer, 0, n);
                done += n;
                if (size > 0) progress.at("Downloading", (int) (done * 100 / size));
            }
            session.fsync(out);
            out.close();
            StringBuilder hex = new StringBuilder();
            for (byte b : digest.digest()) hex.append(String.format("%02x", b));
            String want = update.optString("sha256");
            if (size > 0 && done != size) throw new IOException("short download");
            if (!want.isEmpty() && !want.equals(hex.toString())) {
                session.abandon();
                throw new Problem("update", "The downloaded file is damaged, so it wasn't installed. Try again.");
            }
            progress.at("Installing", 0);
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        } finally {
            c.disconnect();
        }
    }
}
