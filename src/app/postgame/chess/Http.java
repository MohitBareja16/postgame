package app.postgame.chess;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** One small HTTP call. */
public class Http {
    public interface Body {
        long length() throws IOException;
        void writeTo(OutputStream out) throws IOException;
    }

    public static class Reply {
        public final int status;
        public final byte[] bytes;
        public final String text;

        Reply(int status, byte[] bytes) throws IOException {
            this.status = status;
            this.bytes = bytes;
            this.text = new String(bytes, "UTF-8");
        }
    }

    public static String[] bearer(String key) {
        return new String[] {"Authorization", "Bearer " + key};
    }

    public static Reply get(String url, String[] header) throws IOException {
        return send("GET", url, header, null, null);
    }

    /** Where an address leads, without going there. */
    public static String redirect(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setInstanceFollowRedirects(false);
            c.getResponseCode();
            return c.getHeaderField("Location");
        } finally {
            c.disconnect();
        }
    }

    public static Reply json(String method, String url, String[] header, String body) throws IOException {
        final byte[] bytes = body.getBytes("UTF-8");
        return send(method, url, header, "application/json", new Body() {
            @Override public long length() { return bytes.length; }
            @Override public void writeTo(OutputStream out) throws IOException { out.write(bytes); }
        });
    }

    public static Reply send(String method, String url, String[] header, String type, Body body) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(15000);
            c.setReadTimeout(body == null ? 20000 : 120000);
            c.setUseCaches(false);
            c.setRequestMethod(method);
            c.setRequestProperty("User-Agent", "Postgame (Android; github.com/MohitBareja16/postgame)");
            if (header != null) c.setRequestProperty(header[0], header[1]);
            if (body != null) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", type);
                c.setFixedLengthStreamingMode(body.length());
                OutputStream out = c.getOutputStream();
                body.writeTo(out);
                out.close();
            }
            int status = c.getResponseCode();
            InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            return new Reply(status, in == null ? new byte[0] : read(in));
        } finally {
            c.disconnect();
        }
    }

    private static byte[] read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
        in.close();
        return out.toByteArray();
    }
}
