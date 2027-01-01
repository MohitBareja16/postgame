package app.postgame.chess;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;

/** A safety net: once an hour, starts watching again if the phone has closed the app. */
public class WatchJob extends JobService {
    private static final int JOB = 3;
    private static final long HOUR = 3600 * 1000L;

    static void keep(Context context) {
        if (jobs(context).getPendingJob(JOB) == null) jobs(context).schedule(job(context).setPeriodic(HOUR).build());
    }

    /** Before an update, which closes the app and on some phones fails to start it again. */
    static void soon(Context context) {
        jobs(context).schedule(job(context).setMinimumLatency(45000).setOverrideDeadline(75000).build());
    }

    static void cancel(Context context) {
        jobs(context).cancel(JOB);
    }

    private static JobScheduler jobs(Context context) {
        return (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
    }

    private static JobInfo.Builder job(Context context) {
        return new JobInfo.Builder(JOB, new ComponentName(context, WatchJob.class)).setPersisted(true);
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        WatchService.sync(this);
        // After soon(), go back to once an hour. That job has to be over first.
        final Context app = getApplicationContext();
        new Handler().postDelayed(new Runnable() {
            @Override public void run() { if (Store.ready(app)) keep(app); }
        }, 2000);
        return false;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return false;
    }
}
