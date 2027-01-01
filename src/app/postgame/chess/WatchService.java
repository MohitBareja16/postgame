package app.postgame.chess;

import android.app.AppOpsManager;
import android.app.NotificationManager;
import android.app.Service;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.Process;
import android.util.Log;

/**
 * Notices when chess.com is closed. While the screen is on it reads Android's list of opened and
 * closed screens every 15 seconds, and every 3 while chess.com is open; while the screen is off it does nothing.
 */
public class WatchService extends Service {
    static final String CHESS = "com.chess";
    static final String TURN_OFF = "off";
    private static final String TAG = "Postgame";
    private static final long EVERY = 15000;
    private static final long EVERY_IN_CHESS = 3000;
    private static final long OVERLAP = 60000;

    private final LeaveDetector detector = new LeaveDetector();
    private final Runnable look = new Runnable() {
        @Override public void run() { look(); }
    };
    private HandlerThread thread;
    private Handler handler;
    private SharedPreferences store;
    private PowerManager power;
    private PowerManager.WakeLock awake;
    private volatile int following;
    private volatile boolean stopped;

    private final BroadcastReceiver screen = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            // Stay awake just long enough to notice a game that ended with the screen being switched off.
            if (Intent.ACTION_SCREEN_OFF.equals(intent.getAction())) awake.acquire(LeaveDetector.SETTLE + 7000);
            again(Intent.ACTION_SCREEN_OFF.equals(intent.getAction()) ? 2000 : 0);
        }
    };

    /** Switching off stops everything the app does on its own. */
    static void turn(Context context, boolean on) {
        Store.of(context).edit().putBoolean(Store.OFF, !on).commit();
        if (!on) {
            Signal.cancel(context);
            CardJob.cancel(context);
        }
        sync(context);
    }

    /** Starts or stops watching, depending on whether it is switched on and everything is set up. */
    static void sync(Context context) {
        Intent intent = new Intent(context, WatchService.class);
        boolean ready = Store.ready(context) && allowed(context);
        Log.i(TAG, "watch: " + ready + ", switched on and set up: " + Store.ready(context) + ", usage access: " + allowed(context));
        try {
            if (!ready) {
                WatchJob.cancel(context);
                context.stopService(intent);
            } else {
                WatchJob.keep(context);
                context.startForegroundService(intent);
            }
        } catch (RuntimeException e) { // Android sometimes refuses in the background; opening the app starts it
            Log.w(TAG, "could not start", e);
        }
    }

    /** Whether the person has switched on "Usage access" for this app. */
    static boolean allowed(Context context) {
        AppOpsManager ops = (AppOpsManager) context.getSystemService(Context.APP_OPS_SERVICE);
        int mode = ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.getPackageName());
        return mode == AppOpsManager.MODE_ALLOWED;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        startForeground(Notices.WATCHING, Notices.watching(this));
        store = Store.of(this);
        power = (PowerManager) getSystemService(POWER_SERVICE);
        awake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "postgame:leave");
        awake.setReferenceCounted(false);
        detector.inside = store.getBoolean(Store.INSIDE, false);
        detector.lastEvent = store.getLong(Store.EVENT, 0);
        detector.leftAt = detector.inside ? 0 : detector.lastEvent;
        detector.handled = store.getLong(Store.HANDLED, 0);
        if (store.getLong(Store.SINCE, 0) == 0) store.edit().putLong(Store.SINCE, System.currentTimeMillis()).apply();
        thread = new HandlerThread("watch");
        thread.start();
        handler = new Handler(thread.getLooper());
        IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_ON);
        filter.addAction(Intent.ACTION_SCREEN_OFF);
        registerReceiver(screen, filter);
        again(0);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startForeground(Notices.WATCHING, Notices.watching(this));
        if (intent != null && TURN_OFF.equals(intent.getAction())) {
            turn(this, false);
            return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        stopped = true;
        unregisterReceiver(screen);
        handler.removeCallbacks(look);
        thread.quitSafely();
        if (awake.isHeld()) awake.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void again(long delay) {
        handler.removeCallbacks(look);
        handler.postDelayed(look, delay);
    }

    private void look() {
        try {
            read();
            if (detector.takeLeave(System.currentTimeMillis())) {
                store.edit().putLong(Store.LEFT, detector.leftAt).putLong(Store.HANDLED, detector.handled).commit();
                follow();
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "could not look", e);
        }
        if (power.isInteractive()) again(detector.inside || detector.waiting() ? EVERY_IN_CHESS : EVERY);
        else if (detector.waiting() || detector.inside) again(3000); // settles within seconds, then sleeps with the phone
    }

    /** Tells the bot and shows how the review is coming along. On its own thread, so that the next game is noticed too. */
    private void follow() {
        final long seconds = detector.takeSeconds();
        final int mine = ++following;
        new Thread("follow") {
            @Override public void run() {
                PowerManager.WakeLock busy = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "postgame:review");
                busy.acquire(Follow.LIMIT + 60000);
                try {
                    show(Notices.working(WatchService.this, "Finding your game", "", -1));
                    if (!Signal.send(WatchService.this, seconds)) {
                        Signal.later(WatchService.this);
                        return;
                    }
                    new Follow(WatchService.this) {
                        @Override boolean over() { return stopped || following != mine; }
                        @Override void show(android.app.Notification n) { WatchService.this.show(n); }
                    }.run();
                    Updater.daily(WatchService.this);
                } catch (RuntimeException e) {
                    Log.w(TAG, "could not follow", e);
                } finally {
                    if (following == mine) show(Notices.watching(WatchService.this));
                    busy.release();
                }
            }
        }.start();
    }

    private void show(android.app.Notification notification) {
        if (!stopped) ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(Notices.WATCHING, notification);
    }

    private void read() {
        long now = System.currentTimeMillis();
        long since = Math.min(store.getLong(Store.SINCE, now), now);
        UsageStatsManager usage = (UsageStatsManager) getSystemService(Context.USAGE_STATS_SERVICE);
        UsageEvents events = usage.queryEvents(Math.max(since - OVERLAP, now - LeaveDetector.TOO_OLD), now);
        if (events == null) return;
        long before = detector.lastEvent;
        boolean was = detector.inside;
        UsageEvents.Event e = new UsageEvents.Event();
        while (events.hasNextEvent()) {
            events.getNextEvent(e);
            if (!CHESS.equals(e.getPackageName())) continue;
            int type = e.getEventType();
            if (type == UsageEvents.Event.MOVE_TO_FOREGROUND) detector.event(true, e.getTimeStamp());
            else if (type == UsageEvents.Event.MOVE_TO_BACKGROUND) detector.event(false, e.getTimeStamp());
        }
        SharedPreferences.Editor edit = store.edit().putLong(Store.SINCE, now);
        if (detector.lastEvent != before || detector.inside != was) {
            edit.putLong(Store.EVENT, detector.lastEvent).putBoolean(Store.INSIDE, detector.inside);
        }
        edit.apply();
    }
}
