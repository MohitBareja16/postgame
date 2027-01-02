package app.postgame.chess;

import java.io.IOException;

import org.json.JSONException;
import org.json.JSONObject;

/** Talks to the person's own bot. */
public class Bot {
    public static final String HEADER = "X-Postgame-Key";

    private final String home;
    private final String[] key;

    /** Takes the private address, which ends in /ping/ and the key. */
    public Bot(String ping) {
        int cut = ping.lastIndexOf("/ping/");
        home = ping.substring(0, cut);
        key = new String[] {HEADER, ping.substring(cut + 6)};
    }

    /** What the bot is doing and the latest cards. Bots from before version 2 only say that they are old. */
    public JSONObject status() throws Problem, IOException {
        return status(0);
    }

    /** The same, with only the cards made after this time. Bots from before version 5 send all they have. */
    public JSONObject status(long since) throws Problem, IOException {
        return read(Http.get(home + "/app/status" + (since > 0 ? "?since=" + since : ""), key));
    }

    /** The games of a month such as 2026/12, or of the newest one. */
    public JSONObject past(String month) throws Problem, IOException {
        return checked(read(Http.get(home + "/app/past" + (month.isEmpty() ? "" : "?month=" + month), key)));
    }

    /** Has any past game reviewed: { id, month }. */
    public JSONObject review(String game) throws Problem, IOException {
        return checked(read(Http.json("POST", home + "/app/review", key, game)));
    }

    public JSONObject ask() throws Problem, IOException {
        return read(Http.json("POST", home + "/app/ask", key, "{}"));
    }

    /** Changes where cards go or whose games are reviewed. */
    public JSONObject settings(String patch) throws Problem, IOException {
        return checked(read(Http.json("POST", home + "/app/settings", key, patch)));
    }

    private static JSONObject checked(JSONObject answer) throws Problem {
        if (!answer.optString("error").isEmpty()) throw new Problem("bot", answer.optString("error"));
        return answer;
    }

    public byte[] picture(String id) throws IOException {
        Http.Reply r = Http.get(home + "/app/card/" + id + ".png", key);
        return r.status == 200 ? r.bytes : null;
    }

    private static JSONObject read(Http.Reply r) throws Problem {
        if (r.status == 403) throw new Problem("refused", "Your bot no longer accepts this phone. Connect it again in Settings.");
        try {
            if (r.status == 200 && r.text.startsWith("Chess bot")) return new JSONObject().put("version", 1);
            if (r.status == 200) return new JSONObject(r.text);
        } catch (JSONException e) {
            // Falls through to the message below.
        }
        throw new Problem("bot", "Your bot didn't answer (error " + r.status + "). Try again in a minute.");
    }
}
