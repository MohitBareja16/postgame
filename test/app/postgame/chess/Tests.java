package app.postgame.chess;

import java.io.*;
import java.util.*;
import org.json.*;

/** Setup, bot and release logic against test/server.mjs, which runs the uploaded bot in Cloudflare's own runtime. */
public class Tests {
  static final String H = "http://127.0.0.1:8799", K = "GOODKEYGOODKEYGOODKEYGOODKEYGOODKEYGOOD0";
  static int n; static List<String> steps = new ArrayList<>();
  static void ok(boolean b, String what) { if (!b) throw new AssertionError(what); n++; System.out.println("ok   " + what); }
  interface Go { Object run() throws Exception; }
  static String fails(Go g) throws Exception { try { Object o = g.run(); return "worked: " + o; } catch (Problem p) { return p.code + "|" + p.getMessage(); } }
  static JSONObject ctl(String q) throws Exception { return new JSONObject(Http.get(H + "/control?" + q, null).text); }
  static Setup.Progress P = new Setup.Progress() { public void at(String s, int p) { if (steps.isEmpty() || !steps.get(steps.size()-1).equals(s)) steps.add(s); } };
  // In the app the address is https://NAME.SUB.workers.dev/ping/KEY; here the server plays that part at /w/NAME/SUB.
  static String real(String ping) { return ping.replaceAll("^http://127.0.0.1:8799/w/([^/]+)/([^/]+)", "https://$1.$2.workers.dev"); }
  public static void main(String[] x) throws Exception {
    LeaveDetector d = new LeaveDetector();
    ok(!d.takeLeave(100000), "nothing has happened: no signal");
    d.event(true, 1000); ok(!d.takeLeave(600000), "playing for ten minutes: no signal");
    d.event(false, 601000); d.event(true, 601000); ok(!d.takeLeave(640000), "moving between chess.com screens: no signal");
    d.event(false, 700000); ok(!d.takeLeave(703000), "just closed: waits"); d.event(true, 703500); ok(!d.takeLeave(720000), "came straight back: no signal");
    d.event(false, 800000); ok(d.takeLeave(804000), "left: signal"); ok(d.takeSeconds() == 795, "knows how long it was open"); ok(!d.takeLeave(830000), "only once");
    d.event(true, 705000); d.event(false, 800000); ok(!d.takeLeave(840000), "same events read again: still only once");
    d.event(true, 900000); d.event(false, 950000); ok(d.takeLeave(960000) && d.takeSeconds() == 50, "next game: signal again"); d.event(false, 970000); ok(d.takeSeconds() == -1, "not seen opening: says it doesn't know");
    LeaveDetector e = new LeaveDetector(); e.lastEvent = e.leftAt = 950000; e.handled = 950000; ok(!e.takeLeave(990000), "after a restart: no repeat");
    e.event(true, 1000000); e.event(false, 1100000); ok(!e.takeLeave(1100000 + 13 * 3600000L), "found half a day late: ignored");

    String apk = "https://github.com/MohitBareja16/postgame/releases/download/v1.10/Postgame.apk";
    String rel = "{\"tag_name\":\"v1.10\",\"body\":\"New things\",\"assets\":[{\"name\":\"source.zip\",\"browser_download_url\":\"" + apk + "\"},{\"name\":\"Postgame.apk\",\"size\":5,\"digest\":\"sha256:ab\",\"browser_download_url\":\"" + apk + "\"}]}";
    JSONObject r1 = Release.newer(rel, "1.9"); ok(r1.getString("version").equals("1.10") && r1.getString("sha256").equals("ab") && r1.getLong("size") == 5, "1.10 is newer than 1.9");
    ok(Release.newer(rel, "1.10") == null && Release.newer(rel, "2.0") == null, "same or older release: nothing to do");
    ok(Release.newer(rel.replace("github.com/MohitBareja16", "github.com/someone"), "1.9") == null, "file from another place: ignored");
    ok(Release.newer(rel.replace("Postgame.apk\",\"size", "Other.apk\",\"size"), "1.9") == null && Release.newer(rel.replace("v1.10\",\"body", "nightly\",\"body"), "1.9") == null, "release without the app, or with an odd name: ignored");

    File f = File.createTempFile("library", ".json"); f.delete(); Library lib = new Library(f);
    String two = "[{'id':'9','me':'white','made':200,'at':20},{'id':'8','me':'black','made':100,'at':10}]"; List<JSONObject> added = lib.merge(new JSONArray(two), 1000);
    ok(added.size() == 2 && added.get(0).getString("id").equals("8") && lib.since() == 200 && lib.merge(new JSONArray(two), 1000).isEmpty(), "library: new cards once, oldest first");
    lib.edit("9", new JSONObject("{'pinned':true,'solved':{'12':1}}"), 1000); lib.edit("9", new JSONObject("{'solved':{'14':2}}"), 1000); lib.edit("8", new JSONObject("{'gone':true}"), 1000); lib.edit("77", new JSONObject("{'pinned':true}"), 1000);
    lib = new Library(f); ok(lib.shown().length() == 1 && lib.shown().getJSONObject(0).getJSONObject("solved").length() == 2 && lib.shown().getJSONObject(0).getBoolean("pinned"), "pin, puzzles and deletion survive a restart");
    lib.edit("8", new JSONObject("{'gone':false}"), 1100); ok(lib.shown().length() == 2 && lib.purge(99999).isEmpty(), "deletion undone"); lib.edit("8", new JSONObject("{'gone':true}"), 1100);
    ok(lib.purge(1200).isEmpty() && lib.purge(1800).get(0).equals("8") && lib.merge(new JSONArray(two), 1900).isEmpty() && !lib.has("8"), "deleted for good, and the bot's copy doesn't bring it back");
    ok(lib.merge(new JSONArray("[{'id':'8','me':'black','made':300},{'id':'9','me':'white','made':301}]"), 2000).size() == 2 && lib.has("8") && lib.shown().getJSONObject(1).getBoolean("pinned"), "reviewed again on request: back, and pins kept");
    try (FileWriter w = new FileWriter(f)) { w.write("[{"); } lib = new Library(f); ok(lib.shown().length() == 0 && lib.merge(new JSONArray(two), 1).size() == 2, "damaged file: starts again");

    String page = "https://github.com/MohitBareja16/postgame/releases/tag/v1.10"; ok(Release.newerPage(page, "1.9").getString("url").equals(apk) && Release.newerPage(page, "1.10") == null && Release.newerPage(null, "1.9") == null && Release.newerPage("https://github.com/login", "1.9") == null, "version also read from the release page");

    final Setup s = new Setup(new Setup.Files() { public InputStream open(String f) throws IOException { return new FileInputStream("assets/bot/" + f); } });
    s.chess = H + "/chess/"; s.cloudflare = H + "/cf"; s.worker = H + "/w/%s/%s"; s.pause = 100; s.patience = 8000;
    ok(s.player(" @pawnpusher ").equals("PawnPusher"), "username tidied up");
    ok(fails(() -> s.player("nobody_here")).startsWith("user|"), "unknown player"); ok(fails(() -> s.player("a b")).startsWith("user|"), "bad username");
    String r = fails(() -> s.create("PawnPusher", "x".repeat(40), "", "", P)); System.out.println("     " + r); ok(r.startsWith("key|"), "wrong Cloudflare key");
    ctl("mode=none"); ok(fails(() -> s.create("PawnPusher", K, "", "", P)).startsWith("key|"), "key without an account");
    ctl("mode=email"); ok(fails(() -> s.create("PawnPusher", K, "", "", P)).startsWith("email|"), "email not confirmed");
    ctl("mode=two"); ok(fails(() -> s.create("PawnPusher", K, "", "", P)).startsWith("accounts|"), "asks which account");
    ctl("mode="); steps.clear(); String ping = s.create("PawnPusher", K, "", "", P); System.out.println("     " + steps);
    Set<String> want = new TreeSet<>(), got = new TreeSet<>(); for (String[] m : Setup.MODULES) { byte[] b = java.nio.file.Files.readAllBytes(new File("assets/bot/" + m[0]).toPath()); StringBuilder h = new StringBuilder(); for (byte y : java.security.MessageDigest.getInstance("SHA-256").digest(b)) h.append(String.format("%02x", y)); want.add(m[0] + " " + h); }
    JSONArray hs = ctl("").getJSONObject("hashes").getJSONArray("chess-bot"); for (int i = 0; i < hs.length(); i++) got.add(hs.getString(i)); ok(want.equals(got), "new account: bot uploaded unchanged and running");
    Bot bot = new Bot(ping); JSONObject st = bot.status(); ok(st.getInt("version") == s.version() && st.getString("user").equals("PawnPusher") && st.isNull("telegram"), "the app can talk to it");
    ok(fails(() -> new Bot(ping.replaceAll(".{4}$", "0000")).status()).startsWith("refused|"), "wrong key refused");
    ok(bot.settings("{\"phone\":true}").getBoolean("phone"), "settings are kept"); ok(fails(() -> bot.settings("{\"discord\":\"https://evil.example\"}")).startsWith("bot|That isn't a Discord"), "the bot's own message is shown");
    ok(bot.ask().getBoolean("asked"), "asks for a review"); ok(bot.picture("1") == null, "no such picture");
    ctl("played=1"); JSONObject past = bot.past(""); String pick = past.getJSONArray("games").getJSONObject(0).getString("id"); ok(pick.equals("5000") && fails(() -> bot.past("nope")).startsWith("bot|No such"), "past games listed");
    ok(bot.review(new JSONObject().put("id", pick).put("month", past.getString("month")).toString()).getJSONArray("queue").length() == 1 && fails(() -> bot.review("{\"id\":\"1\",\"month\":\"2026/01\"}")).startsWith("bot|chess.com's list"), "a past game is sent for review");
    String again = s.create("someone else", K, "", real(ping), P); JSONObject c = ctl(""); System.out.println("     " + c.getJSONArray("log").getString(1));
    ok(again.equals(ping) && new Bot(ping).status().getString("user").equals("PawnPusher"), "update: same address, username kept");
    ok(c.getJSONArray("log").getString(1).contains("no migration"), "update: storage untouched");
    ctl("mode=two"); ok(s.create("x", K, "", real(ping), P).equals(ping), "update finds the bot's account by itself"); ctl("mode=");
    ok(fails(() -> s.create("x", K, "", real(ping).replaceAll("\\.games-[^.]+", ".other"), P)).contains("different Cloudflare account"), "update with someone else's key refused");
    ctl("legacy=chess-bot"); ok(Http.get(H + "/w/chess-bot/" + c.getString("sub") + "/app/status", null).text.startsWith("Chess bot"), "(a bot from before version 2 is running)");
    String old = H + "/w/chess-bot/" + c.getString("sub") + "/ping/" + ctl("").getString("legacyKey"); ok(new Bot(old).status().getInt("version") == 1, "old bot recognised");
    ok(s.create("", K, "", real(old), P).equals(old), "old bot updated, same address"); st = new Bot(old).status(); System.out.println("     " + st); ok(st.getInt("version") == s.version() && st.getJSONObject("telegram").getString("bot").equals("Old_bot") && st.getString("user").equals("OldUser"), "and it keeps its Telegram bot and username");
    ctl("scripts=" + java.net.URLEncoder.encode("{\"chess-bot\":{\"meta\":{\"bindings\":[]}}}", "UTF-8")); ok(s.create("PawnPusher", K, "", "", P).contains("chess-review-bot"), "someone's own project called chess-bot is left alone");
    ok(fails(() -> s.link("hello")).startsWith("link|"), "pasted text without an address");
    s.chess = "http://127.0.0.1:1/"; ok(fails(() -> s.player("abc")).startsWith("net|"), "no internet");
    System.out.println(n + " passed"); System.exit(0);
  }
}
