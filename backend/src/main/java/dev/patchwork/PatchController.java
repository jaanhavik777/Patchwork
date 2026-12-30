package dev.patchwork;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.net.URI;
import java.security.Principal;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.springframework.http.HttpStatus.*;

@RestController
class PatchController {
    private static final String VERSIONS = """
            SELECT p.id, p.owner, p.site_id, p.active_version, v.version, v.name, v.actions
            FROM patch p JOIN patch_version v ON p.id = v.patch_id
            """;

    private final JdbcClient db;
    private final ObjectMapper json;
    private final PasswordEncoder passwords;

    PatchController(JdbcClient db, ObjectMapper json, PasswordEncoder passwords) {
        this.db = db;
        this.json = json;
        this.passwords = passwords;
    }

    record Account(String username, String password) {}
    record NewPatch(String siteId, String name, JsonNode actions) {}
    record Version(UUID id, String owner, String siteId, int activeVersion, int version, String name, JsonNode actions) {}

    @GetMapping("/api/csrf")
    Map<String, String> csrf(CsrfToken token) {
        return Map.of("header", token.getHeaderName(), "token", token.getToken());
    }

    @GetMapping("/api/me")
    Map<String, String> me(Principal user) {
        return Map.of("username", user.getName());
    }

    @PostMapping("/api/accounts")
    @ResponseStatus(CREATED)
    void register(@RequestBody Account account) {
        if (account.username() == null || !account.username().matches("[a-zA-Z0-9_-]{3,32}") ||
                account.password() == null || account.password().length() < 12 ||
                account.password().getBytes(StandardCharsets.UTF_8).length > 72) {
            throw PatchDefinition.invalid("Use a 3–32 character username and a password of at least 12 characters and at most 72 UTF-8 bytes.");
        }
        try {
            db.sql("INSERT INTO patchwork_user (username, password_hash) VALUES (?, ?)")
                    .params(account.username(), passwords.encode(account.password())).update();
        } catch (DuplicateKeyException error) {
            throw new ResponseStatusException(CONFLICT, "That username is already in use.");
        }
    }

    @GetMapping("/api/patches")
    List<Version> catalog() {
        return db.sql(VERSIONS + " WHERE v.version = p.active_version ORDER BY p.id")
                .query(row()).list();
    }

    @GetMapping("/api/patches/{id}/versions")
    List<Version> history(@PathVariable UUID id) {
        return db.sql(VERSIONS + " WHERE p.id = ? ORDER BY v.version DESC")
                .param(id).query(row()).list();
    }

    @PostMapping("/api/patches")
    @ResponseStatus(CREATED)
    @Transactional
    Version create(Principal user, @RequestBody NewPatch body) {
        if (!validSiteId(body.siteId())) {
            throw PatchDefinition.invalid("Choose a demo site or enter an HTTP or HTTPS origin.");
        }
        var definition = new PatchDefinition(body.name(), body.actions());
        definition.validate();
        UUID id = UUID.randomUUID();
        db.sql("INSERT INTO patch (id, owner, site_id) VALUES (?, ?, ?)")
                .params(id, user.getName(), body.siteId()).update();
        return publish(id, 1, definition);
    }

    private static boolean validSiteId(String value) {
        if (value == null || value.length() > 300) return false;
        if (Set.of("account", "workspace").contains(value)) return true;
        try {
            URI uri = URI.create(value);
            return ("http".equals(uri.getScheme()) || "https".equals(uri.getScheme())) &&
                    uri.getHost() != null && uri.getRawUserInfo() == null && uri.getRawQuery() == null &&
                    uri.getRawFragment() == null && "".equals(uri.getRawPath()) &&
                    uri.getPort() <= 65535 && uri.getPort() != 0 &&
                    value.equals(uri.getScheme() + "://" + uri.getRawAuthority().toLowerCase(java.util.Locale.ROOT)) &&
                    !(uri.getPort() == 80 && "http".equals(uri.getScheme())) &&
                    !(uri.getPort() == 443 && "https".equals(uri.getScheme()));
        } catch (IllegalArgumentException error) {
            return false;
        }
    }

    @PostMapping("/api/patches/{id}/versions")
    @ResponseStatus(CREATED)
    @Transactional
    Version revise(Principal user, @PathVariable UUID id, @RequestBody PatchDefinition definition) {
        definition.validate();
        lockOwned(id, user);
        int next = db.sql("SELECT MAX(version) + 1 FROM patch_version WHERE patch_id = ?")
                .param(id).query(Integer.class).single();
        return publish(id, next, definition);
    }

    @PutMapping("/api/patches/{id}/active/{version}")
    @Transactional
    Version activate(Principal user, @PathVariable UUID id, @PathVariable int version) {
        lockOwned(id, user);
        getVersion(id, version);
        setActive(id, version);
        return getVersion(id, version);
    }

    private Version publish(UUID id, int version, PatchDefinition definition) {
        db.sql("INSERT INTO patch_version (patch_id, version, name, actions) VALUES (?, ?, ?, ?)")
                .params(id, version, definition.name().strip(), definition.actions().toString()).update();
        setActive(id, version);
        return getVersion(id, version);
    }

    private void setActive(UUID id, int version) {
        db.sql("UPDATE patch SET active_version = ? WHERE id = ?").params(version, id).update();
    }

    private void lockOwned(UUID id, Principal user) {
        String owner = db.sql("SELECT owner FROM patch WHERE id = ? FOR UPDATE")
                .param(id).query(String.class).optional()
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Patch not found."));
        if (!owner.equals(user.getName())) throw new ResponseStatusException(FORBIDDEN, "Only the owner can change this patch.");
    }

    private Version getVersion(UUID id, int version) {
        return db.sql(VERSIONS + " WHERE p.id = ? AND v.version = ?")
                .params(id, version).query(row()).optional()
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Patch version not found."));
    }

    private RowMapper<Version> row() {
        return (rs, index) -> {
            try {
                return new Version(rs.getObject("id", UUID.class), rs.getString("owner"), rs.getString("site_id"),
                        rs.getInt("active_version"), rs.getInt("version"), rs.getString("name"),
                        json.readTree(rs.getString("actions")));
            } catch (JsonProcessingException error) {
                throw new IllegalStateException("Stored patch actions are invalid", error);
            }
        };
    }
}
