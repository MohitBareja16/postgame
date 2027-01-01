package app.postgame.chess;

import android.app.Notification;
import android.content.Context;
import android.os.SystemClock;

import java.io.IOException;

import org.json.JSONException;
import org.json.JSONObject;

/** After leaving chess.com: asks the bot every two seconds how far it is, until the card is there. */
abstract class Follow {
    static final long LIMIT = 4 * 60000;

    private final Context context;

    Follow(Context context) {
        this.context = context;
    }

    abstract boolean over();

    abstract void show(Notification notification);

    void run() {
        Bot bot = new Bot(Store.of(context).getString(Store.PING, ""));
        long until = SystemClock.elapsedRealtime() + LIMIT;
        int misses = 0;
        while (!over() && SystemClock.elapsedRealtime() < until) {
            SystemClock.sleep(2000);
            try {
                JSONObject status = bot.status();
                misses = 0;
                Cards.take(context, status, !MainActivity.visible);
                JSONObject review = status.optJSONObject("reviewing");
                if (review != null) {
                    int left = review.optInt("left");
                    String detail = left <= 0 ? "" : left < 60 ? "About " + Math.max(5, (left + 4) / 5 * 5) + " seconds left" : "About " + (left + 30) / 60 + " min left";
                    show(Notices.working(context, "Reviewing your game vs " + review.optString("opponent"), detail, review.optInt("done")));
                } else if (status.optBoolean("looking")) {
                    show(Notices.working(context, "Finding your game", "", -1));
                } else {
                    // Done, or nothing new. If chess.com is slow, the bot looks again later and CardJob fetches the card then.
                    if (status.optBoolean("phone") && !status.isNull("nextIn")) CardJob.schedule(context, status.optLong("nextIn") + 40);
                    return;
                }
            } catch (IOException e) {
                if (++misses > 5) return;
            } catch (Problem | JSONException e) {
                return;
            }
        }
    }
}
