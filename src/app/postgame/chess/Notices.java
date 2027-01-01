package app.postgame.chess;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;

import java.io.File;

import org.json.JSONObject;

/** Everything the app shows in Android's notification list. */
final class Notices {
    static final int WATCHING = 1;
    private static final int UPDATE = 2, CARD = 3, BLIND = 4;

    private Notices() {}

    static boolean allowed(Context context) {
        return Build.VERSION.SDK_INT < 33 || context.checkSelfPermission("android.permission.POST_NOTIFICATIONS") == 0;
    }

    /** Android requires one while the app watches. It is silent and sits at the bottom of the list. */
    static Notification watching(Context context) {
        PendingIntent off = PendingIntent.getService(context, 0, new Intent(context, WatchService.class).setAction(WatchService.TURN_OFF), PendingIntent.FLAG_IMMUTABLE);
        return builder(context, "watch", "Watching for finished games", 1)
            .setContentTitle("Ready for your next game")
            .setContentIntent(open(context, WATCHING, null))
            .addAction(0, "Turn off", off)
            .build();
    }

    /** Takes the place of the notification above while a game is being reviewed. Percent is -1 while that isn't known. */
    static Notification working(Context context, String title, String detail, int percent) {
        return builder(context, "progress", "Review progress", 2)
            .setContentTitle(title)
            .setContentText(detail)
            .setProgress(100, Math.max(0, percent), percent < 0)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(open(context, WATCHING, null))
            .build();
    }

    static void card(Context context, JSONObject card, File picture) {
        boolean white = card.optString("me").equals("white");
        String me = white ? "white" : "black", them = white ? "black" : "white";
        String opponent = card.optJSONObject("players").optJSONArray(them).optString(0);
        String id = card.optString("id");
        String text = card.optJSONObject("accuracy").optInt(me) + "% accuracy, game rating " + card.optJSONObject("rating").optInt(me);
        Notification.Builder b = builder(context, "cards", "Game reviews", 3)
            .setContentTitle(card.optString("title") + " vs " + opponent)
            .setContentText(text)
            .setAutoCancel(true)
            .setWhen(card.optLong("at") * 1000)
            .setShowWhen(true)
            .setContentIntent(open(context, CARD, id));
        Bitmap image = picture.exists() ? BitmapFactory.decodeFile(picture.getPath()) : null;
        if (image != null) b.setStyle(new Notification.BigPictureStyle().bigPicture(image).setSummaryText(text));
        manager(context).notify(id, CARD, b.build());
    }

    static void update(Context context, String version) {
        manager(context).notify(UPDATE, builder(context, "updates", "App updates", 2)
            .setContentTitle("Postgame " + version + " is ready")
            .setContentText("Open the app to update.")
            .setAutoCancel(true)
            .setContentIntent(open(context, UPDATE, null))
            .build());
    }

    /** Usage access is gone, for example because the phone dropped it. */
    static void blind(Context context) {
        manager(context).notify(BLIND, builder(context, "problems", "Problems", 3)
            .setContentTitle("Postgame needs usage access again")
            .setContentText("Without it, the app can't tell when you leave chess.com.")
            .setAutoCancel(true)
            .setContentIntent(open(context, BLIND, null))
            .build());
    }

    private static PendingIntent open(Context context, int kind, String card) {
        Intent intent = new Intent(context, MainActivity.class).setAction("open:" + kind + ":" + card).putExtra("card", card);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static NotificationManager manager(Context context) {
        return (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    private static Notification.Builder builder(Context context, String channel, String name, int importance) {
        manager(context).createNotificationChannel(new NotificationChannel(channel, name, importance));
        return new Notification.Builder(context, channel).setSmallIcon(R.drawable.status).setColor(0xFF1F7A54);
    }
}
