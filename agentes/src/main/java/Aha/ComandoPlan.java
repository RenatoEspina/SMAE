package Aha;

import java.util.Collection;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Comando de plan en formato {@code SKILL|arg} (como en Parte 5), extraído de la respuesta del LLM.
 * Toma la primera skill permitida que aparezca como palabra completa; el argumento es opcional.
 */
public record ComandoPlan(String skill, String argumento) {

    public static Optional<ComandoPlan> analizar(String plan, Collection<String> skillsPermitidas) {
        if (plan == null || plan.isBlank() || skillsPermitidas.isEmpty()) {
            return Optional.empty();
        }
        String alternativas = skillsPermitidas.stream().map(Pattern::quote).collect(Collectors.joining("|"));
        Pattern patron = Pattern.compile(
                "(?<![A-Za-z0-9]_)(?<![A-Za-z0-9])[*_`]*(" + alternativas + ")(?![A-Za-z0-9]|_[A-Za-z0-9])[*_`]*(?:\\s*\\|\\s*([^\\s|]+))?",
                Pattern.CASE_INSENSITIVE);
        Matcher m = patron.matcher(plan);
        if (!m.find()) {
            return Optional.empty();
        }
        String skill = m.group(1).toUpperCase(Locale.ROOT);
        String argumento = m.group(2) == null ? null
                : m.group(2).replaceAll("^[\"'`<(\\[*_]+", "").replaceAll("[\"'`>)\\].,;:!?*_]+$", "");
        return Optional.of(new ComandoPlan(skill, argumento == null || argumento.isBlank() ? null : argumento));
    }
}
