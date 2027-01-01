package app.postgame.chess;

/** Something the person can act on. The message is shown to them as it is. */
public class Problem extends Exception {
    public final String code;

    public Problem(String code, String message) {
        super(message);
        this.code = code;
    }
}
