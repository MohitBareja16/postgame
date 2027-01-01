package app.postgame.chess;

import android.content.Context;
import android.content.SharedPreferences;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.HashSet;
import java.util.Set;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Keeps this phone's copy of the bot's cards up to date. */
final class Cards {
    private Cards() {}

    /** Saves the bot's answer and, if the person wants cards on this phone, tells them about new ones. */
    static synchronized void take(Context context, JSONObject status, boolean notify) throws IOException, JSONException {
        SharedPreferences store = Store.of(context);
        JSONArray cards = status.optJSONArray("cards");
        long seen = store.getLong(Store.SEEN, 0);
        long newest = seen;
        Set<String> keep = new HashSet<>();
        for (int i = (cards == null ? 0 : cards.length()) - 1; i >= 0; i--) { // oldest first
            JSONObject card = cards.getJSONObject(i);
            keep.add(card.getString("id") + ".png");
            long at = card.optLong("at");
            newest = Math.max(newest, at);
            if (at > seen && seen > 0 && notify && status.optBoolean("phone") && Notices.allowed(context)) {
                Notices.card(context, card, picture(context, card.getString("id")));
            }
        }
        if (seen == 0 && newest == 0) newest = 1; // from now on, every card is new
        File[] files = folder(context).listFiles();
        for (int i = 0; files != null && i < files.length; i++) if (!keep.contains(files[i].getName())) files[i].delete();
        store.edit().putString(Store.STATUS, status.toString()).putLong(Store.SEEN, newest).apply();
    }

    /** The card's picture, fetched from the bot the first time. */
    static File picture(Context context, String id) throws IOException {
        File file = new File(folder(context), id + ".png");
        if (file.exists()) return file;
        byte[] bytes = new Bot(Store.of(context).getString(Store.PING, "")).picture(id);
        if (bytes == null) return file;
        File part = new File(context.getCacheDir(), id + "-" + Thread.currentThread().getId() + ".part");
        FileOutputStream out = new FileOutputStream(part);
        out.write(bytes);
        out.close();
        if (!part.renameTo(file)) part.delete();
        return file;
    }

    private static File folder(Context context) {
        File folder = new File(context.getFilesDir(), "cards");
        folder.mkdirs();
        return folder;
    }
}
