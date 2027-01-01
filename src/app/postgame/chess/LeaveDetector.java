package app.postgame.chess;

/**
 * Works out when the person has left chess.com, from Android's list of "screen opened" and
 * "screen closed" events. Moving between two chess.com screens closes one and opens the next
 * within a moment, so a close only counts once nothing has reopened for a few seconds.
 */
public class LeaveDetector {
    static final long SETTLE = 4000;
    static final long TOO_OLD = 12 * 3600 * 1000L;

    boolean inside;
    long lastEvent;
    long leftAt;
    long handled;
    private long openedAt;
    private long spent; // milliseconds in chess.com since the last time it was reported

    /** Events may be given again; older ones are skipped. */
    void event(boolean opened, long time) {
        if (time < lastEvent) return;
        lastEvent = time;
        if (opened && !inside) openedAt = time;
        if (!opened && inside && openedAt > 0) spent += time - openedAt;
        inside = opened;
        if (!opened) leftAt = time;
    }

    /** A close that has not been reported yet, whether or not it has settled. */
    boolean waiting() {
        return !inside && leftAt > handled;
    }

    /** Seconds spent in chess.com since this was last asked, or -1 if it isn't known. */
    long takeSeconds() {
        long seconds = openedAt == 0 ? -1 : spent / 1000;
        spent = 0;
        openedAt = 0;
        return seconds;
    }

    /** True once for each time the person leaves. */
    boolean takeLeave(long now) {
        if (!waiting() || now - leftAt < SETTLE) return false;
        handled = leftAt;
        return now - leftAt < TOO_OLD;
    }
}
