package io.github.ricardoord.opswatch.notification.domain;

import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

public interface NotificationChannelRepository extends JpaRepository<NotificationChannel, UUID> {

    Page<NotificationChannel> findByOrganizationId(UUID organizationId, Pageable pageable);

    /** Every channel counts toward the quota, disabled ones included: channels are never deleted logically. */
    long countByOrganizationId(UUID organizationId);
}
