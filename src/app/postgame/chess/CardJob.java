package app.postgame.chess;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

import java.io.IOException;

import org.json.JSONException;
import org.json.JSONObject;

/** Fetches new cards a little after leaving chess.com. Only used when cards go to this phone. */
public class CardJob extends JobService {
    private static final int JOB = 2;

    static void schedule(Context context, long seconds) {
        ((JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE)).schedule(
            new JobInfo.Builder(JOB, new ComponentName(context, CardJob.class))
                .setMinimumLatency(seconds * 1000)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setBackoffCriteria(60000, JobInfo.BACKOFF_POLICY_LINEAR)
                .setPersisted(true)
                .build());
    }

    static void cancel(Context context) {
        ((JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE)).cancel(JOB);
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        new Thread("cards") {
            @Override public void run() {
                boolean again = false;
                long next = -1;
                try {
                    JSONObject status = new Bot(Store.of(CardJob.this).getString(Store.PING, "")).status();
                    Cards.take(CardJob.this, status, !MainActivity.visible);
                    // The bot says when it will next have something: soon while it reviews, later if chess.com is slow.
                    if (!status.isNull("nextIn") && status.has("nextIn")) next = Math.max(40, status.optLong("nextIn") + 40);
                } catch (IOException e) {
                    again = true;
                } catch (Problem | JSONException | RuntimeException e) {
                    android.util.Log.w("Postgame", "no cards", e);
                }
                jobFinished(params, again);
                if (next > 0 && Store.ready(CardJob.this)) schedule(CardJob.this, next);
            }
        }.start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }
}
