package app.postgame.chess;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Creates someone's own review bot, or updates it, in their Cloudflare account. */
public class Setup {
    public interface Files {
        InputStream open(String name) throws IOException;
    }

    public interface Progress {
        void at(String step, int percent);
    }

    static final String[] NAMES = {"chess-bot", "chess-review-bot"};
    static final String[][] MODULES = {
        {"worker.js", "application/javascript+module"},
        {"engine.js", "application/javascript+module"},
        {"chess.js", "application/javascript+module"},
        {"resvg.js", "application/javascript+module"},
        {"stockfish.wasm", "application/wasm"},
        {"resvg.wasm", "application/wasm"},
        {"medium.ttf", "application/octet-stream"},
        {"semibold.ttf", "application/octet-stream"},
        {"bold.ttf", "application/octet-stream"},
        {"book.txt", "text/plain"},
    };
    static final Pattern ADDRESS = Pattern.compile("https://([a-z0-9-]+)\\.([a-z0-9-]+)\\.workers\\.dev/ping/([0-9a-f]{32})");
    static final Pattern PING = Pattern.compile("https://[A-Za-z0-9.-]+/ping/[0-9a-f]{32}");

    // Replaced in tests.
    String chess = "https://api.chess.com/pub/player/";
    String cloudflare = "https://api.cloudflare.com/client/v4";
    String worker = "https://%s.%s.workers.dev";
    long pause = 5000;
    long patience = 240000;

    private final Files files;

    public Setup(Files files) {
        this.files = files;
    }

    // ----- checks -----

    /** Returns the username the way chess.com writes it. */
    public String player(String name) throws Problem {
        name = name.trim().replaceFirst("^@", "");
        if (!name.matches("[A-Za-z0-9_-]{2,40}")) throw new Problem("user", "Enter your chess.com username, without spaces.");
        try {
            Http.Reply r = Http.get(chess + name.toLowerCase(java.util.Locale.ROOT), null);
            if (r.status == 404) throw new Problem("user", "Chess.com has no player called " + name + ". Check the spelling.");
            if (r.status != 200) throw new Problem("net", "Chess.com is not answering right now. Try again in a minute.");
            String url = new JSONObject(r.text).optString("url");
            String shown = url.substring(url.lastIndexOf('/') + 1);
            return shown.equalsIgnoreCase(name) ? shown : name;
        } catch (IOException | JSONException e) {
            throw offline("chess.com");
        }
    }

    /** Checks the private address that an existing bot gives when it is sent /auto. */
    public String link(String text) throws Problem {
        Matcher m = PING.matcher(text);
        if (!m.find()) throw new Problem("link", "That isn't the address. Send /auto to your bot, then copy the address in its reply.");
        try {
            if (Http.get(m.group(), null).status != 200) throw new Problem("link", "Your bot didn't accept that address. Send /auto again and copy the new one.");
            return m.group();
        } catch (IOException e) {
            throw offline("your bot");
        }
    }

    // ----- creating the bot -----

    /** The version of the bot inside this app. */
    public int version() throws IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        copy("worker.js", out, null, 0, 1);
        Matcher m = Pattern.compile("(?m)^const VERSION = (\\d+);").matcher(out.toString("UTF-8"));
        if (!m.find()) throw new IOException("no version");
        return Integer.parseInt(m.group(1));
    }

    /**
     * Creates the bot, or brings an existing one up to date when its address is given. Safe to run
     * again. Returns the private address the phone calls.
     */
    public String create(String user, String key, String account, String existing, Progress progress) throws Problem {
        try {
            progress.at("Checking your Cloudflare key", 0);
            Matcher old = ADDRESS.matcher(existing == null ? "" : existing);
            boolean update = old.find();
            String secret = update ? old.group(3) : UUID.randomUUID().toString().replace("-", "");
            if (account == null || account.isEmpty()) account = account(key, update ? old.group(2) : null);
            String base = "/accounts/" + account + "/workers";
            String subdomain = subdomain(key, base);
            String[] slot = slot(key, base, update ? old.group(1) : null);

            progress.at("Uploading your bot", 0);
            upload(key, base + "/scripts/" + slot[0], metadata(update ? null : user, secret, slot[1]), progress);

            progress.at("Turning it on", 0);
            api("POST", base + "/scripts/" + slot[0] + "/subdomain", key, "{\"enabled\":true,\"previews_enabled\":false}");

            progress.at("Waiting for it to start", 0);
            String home = String.format(worker, slot[0], subdomain);
            waitFor(home, secret, version());
            String ping = home + "/ping/" + secret;
            return ping;
        } catch (IOException e) {
            throw offline("Cloudflare");
        } catch (JSONException e) {
            throw new Problem("cloudflare", "Cloudflare sent an answer this app doesn't understand. Try again in a minute.");
        }
    }

    /** The account to use. For an existing bot, the one it lives in. */
    private String account(String key, String subdomain) throws IOException, JSONException, Problem {
        JSONArray list = api("GET", "/accounts?per_page=50", key, null).getJSONArray("result");
        if (list.length() == 0) throw new Problem("key", "That key can't see your account. Make it with the button, without changing the permissions.");
        if (subdomain != null) {
            for (int i = 0; i < list.length(); i++) {
                String id = list.getJSONObject(i).getString("id");
                if (Http.get(cloudflare + "/accounts/" + id + "/workers/subdomain", Http.bearer(key)).text.contains("\"" + subdomain + "\"")) return id;
            }
            throw new Problem("key", "That key belongs to a different Cloudflare account from the one your bot is in.");
        }
        if (list.length() == 1) return list.getJSONObject(0).getString("id");
        JSONArray choices = new JSONArray();
        for (int i = 0; i < list.length(); i++) {
            JSONObject a = list.getJSONObject(i);
            choices.put(new JSONObject().put("id", a.getString("id")).put("name", a.optString("name")));
        }
        throw new Problem("accounts", choices.toString());
    }

    /** Every account has one address ending in workers.dev. New accounts have to pick it first. */
    private String subdomain(String key, String base) throws IOException, JSONException, Problem {
        Http.Reply r = Http.get(cloudflare + base + "/subdomain", Http.bearer(key));
        JSONObject answer = new JSONObject(r.text);
        JSONObject result = answer.optJSONObject("result");
        String have = result == null ? "" : result.optString("subdomain");
        if (!have.isEmpty() && !have.equals("null")) return have;
        if (r.status == 401 || r.status == 403) check(r.status, answer);
        String pick = "games-" + UUID.randomUUID().toString().substring(0, 8);
        JSONObject made = api("PUT", base + "/subdomain", key, new JSONObject().put("subdomain", pick).toString());
        return made.getJSONObject("result").getString("subdomain");
    }

    /** Which name to use, and which version of the bot's storage is there. Never touches an unrelated project. */
    private String[] slot(String key, String base, String only) throws IOException, JSONException, Problem {
        JSONArray scripts = api("GET", base + "/scripts", key, null).getJSONArray("result");
        for (String name : only == null ? NAMES : new String[] {only}) {
            JSONObject found = null;
            for (int i = 0; i < scripts.length(); i++) {
                if (name.equals(scripts.getJSONObject(i).optString("id"))) found = scripts.getJSONObject(i);
            }
            if (found == null) return new String[] {name, ""};
            JSONArray bindings = api("GET", base + "/scripts/" + name + "/settings", key, null).getJSONObject("result").optJSONArray("bindings");
            for (int i = 0; bindings != null && i < bindings.length(); i++) {
                if ("CHESSCOM_USERNAME".equals(bindings.getJSONObject(i).optString("name"))) {
                    return new String[] {name, found.isNull("migration_tag") ? "" : found.optString("migration_tag")};
                }
            }
        }
        throw new Problem("cloudflare", "Your Cloudflare account already has other projects called " + NAMES[0] + " and " + NAMES[1] + ". Rename or remove one, then try again.");
    }

    static String metadata(String user, String secret, String tag) throws JSONException {
        JSONArray bindings = new JSONArray()
            .put(new JSONObject().put("type", "secret_text").put("name", "APP_KEY").put("text", secret))
            .put(new JSONObject().put("type", "durable_object_namespace").put("name", "COACH").put("class_name", "Coach"))
            .put(new JSONObject().put("type", "durable_object_namespace").put("name", "SCOUT").put("class_name", "Scout"));
        if (user != null) bindings.put(new JSONObject().put("type", "plain_text").put("name", "CHESSCOM_USERNAME").put("text", user));
        JSONObject meta = new JSONObject()
            .put("main_module", "worker.js")
            .put("compatibility_date", "2025-09-01")
            .put("observability", new JSONObject().put("enabled", true))
            .put("bindings", bindings)
            .put("keep_bindings", new JSONArray().put("secret_text").put("plain_text")); // an update keeps the username, and the Telegram token of older bots
        JSONObject coach = new JSONObject().put("new_sqlite_classes", new JSONArray().put("Coach"));
        JSONObject scout = new JSONObject().put("new_sqlite_classes", new JSONArray().put("Scout"));
        if (tag.isEmpty()) {
            meta.put("migrations", new JSONObject().put("new_tag", "v2").put("steps", new JSONArray().put(coach).put(scout)));
        } else if (tag.equals("v1")) {
            meta.put("migrations", new JSONObject().put("old_tag", "v1").put("new_tag", "v2").put("steps", new JSONArray().put(scout)));
        }
        return meta.toString();
    }

    private void upload(String key, String path, String metadata, final Progress progress) throws IOException, JSONException, Problem {
        final String boundary = "postgame" + UUID.randomUUID().toString().replace("-", "");
        final byte[][] heads = new byte[MODULES.length + 1][];
        long size = 0;
        heads[0] = ("--" + boundary + "\r\nContent-Disposition: form-data; name=\"metadata\"; filename=\"metadata.json\"\r\n"
            + "Content-Type: application/json\r\n\r\n" + metadata).getBytes("UTF-8");
        size += heads[0].length;
        for (int i = 0; i < MODULES.length; i++) {
            heads[i + 1] = ("\r\n--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + MODULES[i][0] + "\"; filename=\"" + MODULES[i][0] + "\"\r\n"
                + "Content-Type: " + MODULES[i][1] + "\r\n\r\n").getBytes("UTF-8");
            size += heads[i + 1].length + copy(MODULES[i][0], null, null, 0, 0);
        }
        final byte[] tail = ("\r\n--" + boundary + "--\r\n").getBytes("UTF-8");
        final long total = size + tail.length;
        Http.Reply r = Http.send("PUT", cloudflare + path, Http.bearer(key), "multipart/form-data; boundary=" + boundary, new Http.Body() {
            @Override public long length() { return total; }
            @Override public void writeTo(OutputStream out) throws IOException {
                out.write(heads[0]);
                long sent = heads[0].length;
                for (int i = 0; i < MODULES.length; i++) {
                    out.write(heads[i + 1]);
                    sent += heads[i + 1].length;
                    sent += copy(MODULES[i][0], out, progress, sent, total);
                }
                out.write(tail);
            }
        });
        check(r.status, new JSONObject(r.text));
    }

    private long copy(String name, OutputStream out, Progress progress, long before, long total) throws IOException {
        InputStream in = files.open(name);
        long done = 0;
        byte[] buffer = new byte[32768];
        for (int n; (n = in.read(buffer)) > 0; ) {
            done += n;
            if (out == null) continue;
            out.write(buffer, 0, n);
            if (progress != null) progress.at("Uploading your bot", (int) ((before + done) * 100 / total));
        }
        in.close();
        return done;
    }

    /** A new address can take a few minutes to start working, so keep trying. */
    private void waitFor(String home, String secret, int version) throws Problem {
        long until = System.currentTimeMillis() + patience;
        while (true) {
            sleep(pause);
            try {
                Http.Reply r = Http.get(home + "/app/status", new String[] {Bot.HEADER, secret});
                if (r.status == 200 && new JSONObject(r.text).optInt("version") >= version) return;
            } catch (IOException | JSONException e) {
                // Not reachable yet.
            }
            if (System.currentTimeMillis() > until) {
                throw new Problem("slow", "Your bot is uploaded, but its new address isn't working yet. Wait a few minutes, then try again.");
            }
        }
    }

    // ----- Cloudflare -----

    private JSONObject api(String method, String path, String key, String body) throws IOException, JSONException, Problem {
        Http.Reply r = body == null ? Http.send(method, cloudflare + path, Http.bearer(key), null, null) : Http.json(method, cloudflare + path, Http.bearer(key), body);
        JSONObject answer = new JSONObject(r.text);
        check(r.status, answer);
        return answer;
    }

    private static void check(int status, JSONObject answer) throws Problem {
        if (status < 300 && answer.optBoolean("success")) return;
        JSONArray errors = answer.optJSONArray("errors");
        JSONObject first = errors == null ? null : errors.optJSONObject(0);
        String said = first == null ? "error " + status : first.optString("message");
        if (said.toLowerCase(java.util.Locale.ROOT).contains("verify your email") || (first != null && first.optInt("code") == 10034)) {
            throw new Problem("email", "Cloudflare wants you to confirm your email first. Open the email it sent you, then try again.");
        }
        if (status == 400 || status == 401 || status == 403) {
            int code = first == null ? 0 : first.optInt("code");
            if (status != 400 || code == 6003 || code == 6111 || code == 9109 || code == 10000) {
                throw new Problem("key", "Cloudflare didn't accept that key. Make a new one and copy all of it.");
            }
        }
        throw new Problem("cloudflare", "Cloudflare refused: " + said);
    }

    private static Problem offline(String who) {
        return new Problem("net", "Couldn't reach " + who + ". Check your internet and try again.");
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
