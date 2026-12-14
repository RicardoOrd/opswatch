package io.github.ricardoord.opswatch.shared.web;

import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Deliberately vulnerable: OW-042 test PR that CodeQL must flag. Never merged. */
@RestController
class SeededSqlInjectionController {

    private final JdbcClient jdbc;

    SeededSqlInjectionController(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping("/api/v1/seeded-sql")
    List<String> find(@RequestParam String name) {
        return jdbc.sql("SELECT email FROM users WHERE display_name = '" + name + "'")
                .query(String.class)
                .list();
    }
}
