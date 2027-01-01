package app.postgame.chess;

/**
 * Works out when the person has left chess.com, from Android's list of "screen opened" and
 * "screen closed" events. Moving between two chess.com screens closes one and opens the next
 * within a moment, so a close only counts once nothing has reopened for a few seconds.
 */
public class LeaveDetector {
    static final long SETTLE = 8000;
    static final long TOO_OLD = 12 * 3600 * 1000L;

    boolean inside;
    long lastEvent;
    long leftAt;
    long handled;

    /** Events may be given again; older ones are skipped. */
    void event(boolean opened, long time) {
        if (time < lastEvent) return;
        lastEvent = time;
        inside = opened;
        if (!opened) leftAt = time;
    }

    /** A close that has not been reported yet, whether or not it has settled. */
    boolean waiting() {
        return !inside && leftAt > handled;
    }

    /** True once for each time the person leaves. */
    boolean takeLeave(long now) {
        if (!waiting() || now - leftAt < SETTLE) return false;
        handled = leftAt;
        return now - leftAt < TOO_OLD;
    }
}
