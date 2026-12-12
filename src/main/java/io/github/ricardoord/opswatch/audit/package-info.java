/**
 * The audit log of the sensitive actions of an organization: who did what, to what and when. It writes in the
 * transaction of each action and nobody depends on it.
 */
@ApplicationModule(
        displayName = "Audit",
        allowedDependencies = {"organization", "monitoring", "notification", "identity", "shared"})
@NullMarked
package io.github.ricardoord.opswatch.audit;

import org.jspecify.annotations.NullMarked;
import org.springframework.modulith.ApplicationModule;
