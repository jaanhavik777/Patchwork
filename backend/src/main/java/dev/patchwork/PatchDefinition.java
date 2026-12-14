package dev.patchwork;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.web.server.ResponseStatusException;

import java.util.Set;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

record PatchDefinition(String name, JsonNode actions) {
    void validate() {
        if (name == null || name.isBlank() || name.length() > 80) {
            throw invalid("Use a patch name between 1 and 80 characters.");
        }
        if (actions == null || !actions.isArray() || actions.isEmpty() || actions.size() > 12) {
            throw invalid("Provide between 1 and 12 actions.");
        }
        int number = 0;
        for (JsonNode action : actions) {
            number++;
            String type = action.path("type").asText();
            Set<String> fields = switch (type) {
                case "hide" -> Set.of("type", "target");
                case "change-text" -> Set.of("type", "target", "selector", "text");
                case "add-shortcut" -> Set.of("type", "target", "label", "fragment");
                case "style" -> Set.of("type", "target", "preset");
                default -> Set.of();
            };
            JsonNode target = action.path("target");
            if (!action.isObject() || fields.isEmpty() || action.size() != fields.size() ||
                    !fields.stream().allMatch(action::has) || !target.isObject() || target.size() != 2 ||
                    !validText(target, "selector", 300) || !validText(target, "label", 160)) {
                throw invalid("Action " + number + " needs a supported type and a selector and label.");
            }
            boolean valid = switch (type) {
                case "change-text" -> validText(action, "selector", 300) && validText(action, "text", 500)
                        && !action.path("selector").asText().strip().equals(":self");
                case "add-shortcut" -> validText(action, "label", 160) &&
                        validText(action, "fragment", 100) && action.get("fragment").asText().matches("[A-Za-z][A-Za-z0-9_-]*");
                case "style" -> validText(action, "preset", 32) &&
                        Set.of("highlight", "larger-text", "compact").contains(action.get("preset").asText());
                default -> true;
            };
            if (!valid) throw invalid("Action " + number + " contains invalid action settings.");
        }
    }

    private static boolean validText(JsonNode node, String field, int limit) {
        JsonNode value = node.path(field);
        return value.isTextual() && !value.asText().isBlank() && value.asText().length() <= limit;
    }

    static ResponseStatusException invalid(String detail) {
        return new ResponseStatusException(BAD_REQUEST, detail);
    }
}
