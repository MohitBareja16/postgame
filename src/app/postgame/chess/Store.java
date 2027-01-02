package app.postgame.chess;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;

import java.security.Key;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.spec.GCMParameterSpec;

/** The few things the app keeps, readable only by this app and never backed up. */
final class Store {
    static final String USER = "user";          // chess.com username
    static final String PING = "ping";          // private address called after leaving chess.com
    static final String OFF = "off";            // switched off by the person
    static final String STEP = "step";          // where the setup was left
    static final String STATUS = "status";      // the bot's last answer
    static final String VIEW = "view";          // how the list of games is filtered and sorted
    static final String SEEN = "seen";          // end time of the newest game already shown or notified
    static final String LEFT = "left";          // last time chess.com was left
    static final String SENT = "sent";          // last time the bot was told
    static final String PROBLEM = "problem";    // why the last signal failed, or empty
    static final String INSIDE = "inside";
    static final String EVENT = "event";
    static final String HANDLED = "handled";
    static final String SINCE = "since";        // events up to here have been read
    static final String UPDATE = "update";      // the newer release, if there is one
    static final String CHECKED = "checked";    // last time GitHub was asked
    static final String TOLD = "told";          // the version the person was notified about
    static final String UPDATE_PROBLEM = "updateProblem";
    private static final String CLOUD = "cloud"; // Cloudflare key, encrypted, only if the person wants it kept

    private Store() {}

    static SharedPreferences of(Context context) {
        return context.getSharedPreferences("postgame", Context.MODE_PRIVATE);
    }

    static boolean ready(Context context) {
        SharedPreferences s = of(context);
        return !s.getBoolean(OFF, false) && !s.getString(PING, "").isEmpty();
    }

    // The Cloudflare key is locked with a key that stays inside Android's keystore.

    static void keepCloudKey(Context context, String key) {
        if (key.isEmpty()) {
            of(context).edit().remove(CLOUD).apply();
            return;
        }
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, lock());
            of(context).edit().putString(CLOUD, Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":"
                + Base64.encodeToString(c.doFinal(key.getBytes("UTF-8")), Base64.NO_WRAP)).apply();
        } catch (Exception e) {
            Log.w("Postgame", "key not kept", e);
        }
    }

    static String cloudKey(Context context) {
        String[] kept = of(context).getString(CLOUD, "").split(":");
        if (kept.length != 2) return "";
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, lock(), new GCMParameterSpec(128, Base64.decode(kept[0], Base64.NO_WRAP)));
            return new String(c.doFinal(Base64.decode(kept[1], Base64.NO_WRAP)), "UTF-8");
        } catch (Exception e) {
            Log.w("Postgame", "key not readable", e);
            return "";
        }
    }

    static boolean hasCloudKey(Context context) {
        return of(context).contains(CLOUD);
    }

    private static Key lock() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        Key key = store.getKey(CLOUD, null);
        if (key != null) return key;
        KeyGenerator make = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        make.init(new KeyGenParameterSpec.Builder(CLOUD, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build());
        return make.generateKey();
    }
}
