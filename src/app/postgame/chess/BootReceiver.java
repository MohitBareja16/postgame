package app.postgame.chess;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Starts watching again after the phone restarts or the app is updated. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        WatchService.sync(context);
        if (Store.ready(context) && !WatchService.allowed(context) && Notices.allowed(context)) Notices.blind(context);
    }
}
