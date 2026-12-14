package dev.patchwork;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;

import static org.springframework.http.HttpStatus.UNAUTHORIZED;

@Configuration
class SecurityConfiguration {
    @Bean PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    @Bean UserDetailsService users(JdbcClient db) {
        return username -> db.sql("SELECT password_hash FROM patchwork_user WHERE username = ?")
                .param(username).query(String.class).optional()
                .map(hash -> User.withUsername(username).password(hash).roles("AUTHOR").build())
                .orElseThrow(() -> new UsernameNotFoundException("Unknown account"));
    }

    @Bean SecurityFilterChain security(HttpSecurity http) throws Exception {
        return http.authorizeHttpRequests(auth -> auth
                        .requestMatchers(HttpMethod.GET, "/", "/index.html", "/editor.js", "/editor.css", "/openapi.yaml",
                                "/api/csrf", "/api/patches", "/api/patches/**").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/accounts").permitAll()
                        .anyRequest().authenticated())
                .formLogin(login -> login
                        .successHandler((request, response, principal) -> response.setStatus(204))
                        .failureHandler((request, response, error) -> response.setStatus(401)))
                .exceptionHandling(errors -> errors.authenticationEntryPoint(new HttpStatusEntryPoint(UNAUTHORIZED)))
                .logout(logout -> logout.logoutSuccessHandler((request, response, principal) -> response.setStatus(204)))
                .build();
    }
}
