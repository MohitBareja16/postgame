package app.postgame.chess;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Reads GitHub's description of the newest release. */
public class Release {
    public static final String REPO = "MohitBareja16/postgame";
    public static final String LATEST = "https://api.github.com/repos/" + REPO + "/releases/latest";
    static final String FILES = "https://github.com/" + REPO + "/releases/download/";

    /** Returns { version, notes, url, size, sha256 } if the release is newer than `current` and has the app in it, else null. */
    public static JSONObject newer(String json, String current) throws JSONException {
        JSONObject release = new JSONObject(json);
        String version = release.optString("tag_name").replaceFirst("^v", "");
        if (!version.matches("\\d+(\\.\\d+)*") || compare(version, current) <= 0) return null;
        JSONArray assets = release.optJSONArray("assets");
        for (int i = 0; assets != null && i < assets.length(); i++) {
            JSONObject a = assets.getJSONObject(i);
            String url = a.optString("browser_download_url");
            if (!a.optString("name").equals("Postgame.apk") || !url.startsWith(FILES)) continue;
            String digest = a.optString("digest");
            return new JSONObject()
                .put("version", version)
                .put("notes", release.isNull("body") ? "" : release.optString("body").trim())
                .put("url", url)
                .put("size", a.optLong("size"))
                .put("sha256", digest.startsWith("sha256:") ? digest.substring(7) : "");
        }
        return null;
    }

    static int compare(String a, String b) {
        String[] x = a.split("\\."), y = b.split("\\.");
        for (int i = 0; i < Math.max(x.length, y.length); i++) {
            int p = i < x.length ? Integer.parseInt(x[i]) : 0, q = i < y.length ? Integer.parseInt(y[i]) : 0;
            if (p != q) return p < q ? -1 : 1;
        }
        return 0;
    }
}
