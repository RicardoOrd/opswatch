package io.github.ricardoord.opswatch.shared.web;

import java.time.Instant;
import java.util.UUID;

/**
 * The position of a row in a series newest first whose instants can repeat: the instant and, to break the tie, the id.
 * The rows after it are those with {@code (at, id)} below it, compared as a pair.
 */
public record Keyset(Instant at, UUID id) {}
