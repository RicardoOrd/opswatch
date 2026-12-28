package io.github.ricardoord.opswatch.organization;

/**
 * Which accounts and organizations may not run monitors, for the modules that start or stop things on behalf of an
 * account (docs/architecture/modules.md#organization). Authorization is not here: it is {@link AccessControl}.
 */
public interface AccountSuspensions {

    /**
     * What is suspended right now, worked out every time and never kept, so that reactivating an account or adding an
     * owner lifts the suspension at once. A single query when no account is disabled, which is the normal case.
     */
    Suspensions current();
}
