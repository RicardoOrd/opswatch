package io.github.ricardoord.opswatch.identity.domain;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface UserRepository extends JpaRepository<User, UUID> {

    /** Expects the normalized email ({@link User#normalizeEmail}). */
    boolean existsByEmail(String email);

    /** Expects the normalized email ({@link User#normalizeEmail}). */
    Optional<User> findByEmail(String email);

    /** Ids and not entities: the caller only needs to know which accounts they are. */
    @Query("SELECT u.id FROM User u WHERE u.status = :status")
    List<UUID> findIdsByStatus(UserStatus status);
}
