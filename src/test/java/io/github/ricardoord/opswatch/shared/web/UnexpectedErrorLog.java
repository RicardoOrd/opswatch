package io.github.ricardoord.opswatch.shared.web;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.github.ricardoord.opswatch.shared.error.ProblemDetailsHandler;
import java.util.List;
import org.slf4j.LoggerFactory;

/**
 * Collects the {@code ERROR} events of {@link ProblemDetailsHandler}, the log of every unexpected exception, while it is
 * open. A request that a client got wrong must answer 4xx and leave this empty: an {@code ERROR} is what the alerts
 * for unexpected errors watch.
 */
public final class UnexpectedErrorLog implements AutoCloseable {

    private final Logger logger = (Logger) LoggerFactory.getLogger(ProblemDetailsHandler.class);
    private final ListAppender<ILoggingEvent> events = new ListAppender<>();

    public UnexpectedErrorLog() {
        events.start();
        logger.addAppender(events);
    }

    /** The formatted messages of the {@code ERROR} events so far, with the exception class when there is one. */
    public List<String> errors() {
        return events.list.stream()
                .filter(event -> event.getLevel().isGreaterOrEqual(Level.ERROR))
                .map(event -> event.getFormattedMessage()
                        + (event.getThrowableProxy() == null
                                ? ""
                                : " [" + event.getThrowableProxy().getClassName() + "]"))
                .toList();
    }

    @Override
    public void close() {
        logger.detachAppender(events);
        events.stop();
    }
}
