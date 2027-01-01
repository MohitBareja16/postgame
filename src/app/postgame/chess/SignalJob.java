package app.postgame.chess;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** A signal that failed earlier, tried again by Android when there is internet. */
public class SignalJob extends JobService {
    @Override
    public boolean onStartJob(final JobParameters params) {
        new Thread("signal") {
            @Override public void run() {
                boolean done = Signal.send(SignalJob.this);
                jobFinished(params, !done);
            }
        }.start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }
}
