package app.postgame.chess;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Moves the bot's cards into the phone's library, with their pictures. */
final class Cards {
    private static Library library;
    private static boolean fetching;

    private Cards() {}

    static synchronized Library library(Context context) {
        if (library != null) return library;
        library = new Library(new File(context.getFilesDir(), "library.json"));
        if (!library.exists()) { // before version 1.4, the cards were kept with the bot's last answer
            try {
                String status = Store.of(context).getString(Store.STATUS, "");
                if (!status.isEmpty()) library.merge(new JSONObject(status).optJSONArray("cards"), now());
            } catch (IOException | JSONException e) {
                Log.w("Postgame", "no older cards", e);
            }
        }
        return library;
    }

    /** Asks the bot how it is doing, and for the cards this phone doesn't have yet. */
    static JSONObject status(Context context) throws Problem, IOException {
        return new Bot(Store.of(context).getString(Store.PING, "")).status(library(context).since());
    }

    /** Saves the bot's answer and, if the person wants cards on this phone, tells them about new ones. */
    static synchronized void take(Context context, JSONObject status, boolean notify) throws IOException, JSONException {
        SharedPreferences store = Store.of(context);
        Library library = library(context);
        JSONArray cards = (JSONArray) status.remove("cards");
        long seen = store.getLong(Store.SEEN, 0);
        long newest = seen;
        for (JSONObject card : library.merge(cards, now())) {
            String id = card.getString("id");
            if (card.optBoolean("picked")) file(context, id).delete(); // it may have been drawn again
            long at = card.optLong("at");
            newest = Math.max(newest, at);
            if ((at > seen || card.optBoolean("picked")) && seen > 0 && notify && status.optBoolean("phone") && Notices.allowed(context)) {
                Notices.card(context, card, picture(context, id));
            }
        }
        if (seen == 0 && newest == 0) newest = 1; // from now on, every card is new
        for (String id : library.purge(now())) file(context, id).delete();
        store.edit().putString(Store.STATUS, status.toString()).putLong(Store.SEEN, newest).apply();
        fetch(context, cards);
    }

    /** The bot drops pictures of older games, so they are fetched while it has them. */
    private static void fetch(final Context context, JSONArray cards) {
        final List<String> missing = new ArrayList<>();
        for (int i = 0; cards != null && i < cards.length(); i++) {
            JSONObject card = cards.optJSONObject(i);
            String id = card.optString("id");
            if (card.optBoolean("picture") && library.has(id) && !file(context, id).exists()) missing.add(id);
        }
        if (missing.isEmpty() || fetching) return;
        fetching = true;
        new Thread("pictures") {
            @Override public void run() {
                try {
                    for (String id : missing) picture(context, id);
                } catch (IOException | RuntimeException e) {
                    Log.w("Postgame", "pictures", e);
                }
                fetching = false;
            }
        }.start();
    }

    /** The card's picture, fetched from the bot the first time. */
    static File picture(Context context, String id) throws IOException {
        File file = file(context, id);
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

    static long now() {
        return System.currentTimeMillis() / 1000;
    }

    private static File file(Context context, String id) {
        File folder = new File(context.getFilesDir(), "cards");
        folder.mkdirs();
        return new File(folder, id + ".png");
    }
}
