package app.postgame.chess;

import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;

import java.io.IOException;

/** Tells the bot that chess.com was just closed. */
final class Signal {
    private static final int JOB = 1;

    private Signal() {}

    /** Returns false if it is worth trying again. */
    static boolean send(Context context) {
        return send(context, -1);
    }

    /** The bot looks less often if chess.com was only open for a moment. */
    static boolean send(Context context, long seconds) {
        SharedPreferences store = Store.of(context);
        String ping = store.getString(Store.PING, "");
        if (ping.isEmpty()) return true;
        String problem;
        boolean done = true;
        try {
            int status = Http.get(seconds < 0 ? ping : ping + "?s=" + seconds, null).status;
            if (status == 200) {
                problem = "";
            } else if (status == 403) {
                problem = "Your bot no longer accepts this phone. Connect it again in Settings.";
            } else {
                problem = "Your bot didn't answer (error " + status + "). Trying again soon.";
                done = false;
            }
        } catch (IOException e) {
            problem = "No internet when you left chess.com. It will be sent when you're back online.";
            done = false;
        }
        SharedPreferences.Editor edit = store.edit().putString(Store.PROBLEM, problem);
        if (problem.isEmpty()) edit.putLong(Store.SENT, System.currentTimeMillis());
        edit.apply();
        // In case the phone stops this app before the card is there.
        if (problem.isEmpty() && store.getString(Store.STATUS, "").contains("\"phone\":true")) CardJob.schedule(context, 150);
        return done;
    }

    static void cancel(Context context) {
        ((JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE)).cancel(JOB);
    }

    /** Lets Android try again once there is internet. */
    static void later(Context context) {
        JobScheduler jobs = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        jobs.schedule(new JobInfo.Builder(JOB, new ComponentName(context, SignalJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setBackoffCriteria(30000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
            .setPersisted(true)
            .build());
    }
}
