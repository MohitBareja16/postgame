package app.postgame.chess;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Every reviewed game, kept on the phone. The bot only holds the newest ones.
 * A card is the bot's own, plus what the person did with it: "pinned", "solved" (puzzles, by move number) and "gone".
 */
public class Library {
    static final long UNDO = 10 * 60; // seconds a deleted game can be brought back

    private final File file;
    private JSONArray cards;
    private long stamp = System.currentTimeMillis();

    public Library(File file) {
        this.file = file;
    }

    public synchronized boolean exists() {
        return file.exists();
    }

    /** Changes whenever the contents do. */
    public synchronized long stamp() {
        return stamp;
    }

    /** When the newest card was made, by the bot's clock. */
    public synchronized long since() {
        long newest = 0;
        for (JSONObject card : all()) newest = Math.max(newest, card.optLong("made"));
        return newest;
    }

    /** Adds cards from the bot. Returns those that are new, or were made again on request; oldest first. */
    public synchronized List<JSONObject> merge(JSONArray fresh, long now) throws IOException, JSONException {
        List<JSONObject> added = new ArrayList<>();
        for (int i = (fresh == null ? 0 : fresh.length()) - 1; i >= 0; i--) {
            JSONObject card = new JSONObject(fresh.getJSONObject(i).toString());
            int at = find(card.getString("id"));
            if (at >= 0) {
                JSONObject had = cards.getJSONObject(at);
                if (card.optLong("made") <= had.optLong("made")) continue;
                for (String own : new String[] {"pinned", "solved"}) if (had.has(own)) card.put(own, had.get(own));
                cards.put(at, card);
            } else {
                cards.put(card);
            }
            added.add(card);
        }
        if (!added.isEmpty()) save();
        return added;
    }

    /** Changes what the person decides: { pinned: bool, gone: bool, solved: { "12": 1 } }. */
    public synchronized void edit(String id, JSONObject patch, long now) throws IOException, JSONException {
        int at = find(id);
        if (at < 0) return;
        JSONObject card = cards.getJSONObject(at);
        if (patch.has("pinned")) card.put("pinned", patch.getBoolean("pinned"));
        if (patch.has("gone")) {
            if (patch.getBoolean("gone")) card.put("gone", now);
            else card.remove("gone");
        }
        JSONObject solved = patch.optJSONObject("solved");
        if (solved != null) {
            JSONObject had = card.optJSONObject("solved");
            if (had == null) card.put("solved", had = new JSONObject());
            for (Iterator<String> keys = solved.keys(); keys.hasNext();) {
                String key = keys.next();
                had.put(key, solved.getInt(key));
            }
        }
        save();
    }

    /** Empties games deleted a while ago. Their ids stay, so that the bot's copy doesn't bring them back. Returns those ids. */
    public synchronized List<String> purge(long now) throws IOException, JSONException {
        List<String> emptied = new ArrayList<>();
        for (int i = 0; i < load().length(); i++) {
            JSONObject card = cards.getJSONObject(i);
            if (!card.has("gone") || !card.has("me") || now - card.getLong("gone") < UNDO) continue;
            cards.put(i, new JSONObject().put("id", card.getString("id")).put("gone", card.getLong("gone")).put("made", card.optLong("made")));
            emptied.add(card.getString("id"));
        }
        if (!emptied.isEmpty()) save();
        return emptied;
    }

    public synchronized boolean has(String id) {
        int at = find(id);
        return at >= 0 && !cards.optJSONObject(at).has("gone");
    }

    /** The games that aren't deleted. */
    public synchronized JSONArray shown() {
        JSONArray out = new JSONArray();
        for (JSONObject card : all()) if (!card.has("gone")) out.put(card);
        return out;
    }

    private List<JSONObject> all() {
        List<JSONObject> out = new ArrayList<>();
        for (int i = 0; i < load().length(); i++) out.add(cards.optJSONObject(i));
        return out;
    }

    private int find(String id) {
        for (int i = 0; i < load().length(); i++) if (cards.optJSONObject(i).optString("id").equals(id)) return i;
        return -1;
    }

    private JSONArray load() {
        if (cards != null) return cards;
        cards = new JSONArray();
        if (!file.exists()) return cards;
        try (FileInputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] part = new byte[65536];
            for (int n; (n = in.read(part)) > 0;) out.write(part, 0, n);
            cards = new JSONArray(out.toString("UTF-8"));
        } catch (IOException | JSONException e) {
            // Keep the damaged file aside and start again; the bot still has the newest games.
            file.renameTo(new File(file.getPath() + ".damaged"));
        }
        return cards;
    }

    private void save() throws IOException {
        File part = new File(file.getPath() + ".part");
        try (FileOutputStream out = new FileOutputStream(part)) {
            out.write(load().toString().getBytes("UTF-8"));
            out.getFD().sync();
        }
        if (!part.renameTo(file)) throw new IOException("library not saved");
        stamp++;
    }
}
