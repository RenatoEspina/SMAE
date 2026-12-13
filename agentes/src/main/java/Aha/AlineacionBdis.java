package Aha;

import java.text.Normalizer;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;

/**
 * "Alineación BDIS" (Parte 5) para SMAE: el EXECUTE de cada agente valida el plan del LLM contra
 * sus creencias y las reglas de AHA y, si el plan no es válido, aplica la regla determinista.
 */
public final class AlineacionBdis {

    public static final String RECOMENDAR_CONCEPTO = "RECOMENDAR_CONCEPTO";
    public static final String SUGERIR_PRERREQUISITO = "SUGERIR_PRERREQUISITO";
    public static final String RESPONDER = "RESPONDER";
    public static final String REGISTRAR_ESTUDIO = "REGISTRAR_ESTUDIO";
    public static final String REGISTRAR_DUDA = "REGISTRAR_DUDA";
    public static final String IDENTIFICAR_CONCEPTO = "IDENTIFICAR_CONCEPTO";

    private static final List<String> SKILLS_ORIENTADOR = List.of(RECOMENDAR_CONCEPTO, SUGERIR_PRERREQUISITO, RESPONDER);
    private static final List<String> SKILLS_REGISTRO = List.of(REGISTRAR_ESTUDIO, REGISTRAR_DUDA);
    private static final List<String> SKILLS_TUTOR = List.of(IDENTIFICAR_CONCEPTO);

    /**
     * Decisión ejecutada.
     *
     * @param ajustada verdadero si el plan del LLM no era válido y se aplicó la regla determinista
     * @param motivo   explicación en español para la traza
     */
    public record Decision(String skill, String conceptoId, boolean ajustada, String motivo) {
        public String comando() {
            if (conceptoId != null) {
                return skill + "|" + conceptoId;
            }
            return IDENTIFICAR_CONCEPTO.equals(skill) ? skill + "|null" : skill;
        }

        /** Forma legible para el historial de BELIEFS, cuyo separador de segmentos es " | ". */
        public String descripcion() {
            return conceptoId == null ? skill : skill + " (" + conceptoId + ")";
        }
    }

    private AlineacionBdis() {
    }

    // --- Orientador (motor de adaptación) ---

    /**
     * RECOMENDAR_CONCEPTO|id exige un concepto bueno; SUGERIR_PRERREQUISITO|id exige un prerrequisito
     * faltante y bueno del concepto de la pregunta; RESPONDER siempre es válido.
     * Regla determinista: prerrequisito faltante bueno si el concepto de la pregunta es malo; si no,
     * el primer concepto bueno en el orden del dominio; si no hay, RESPONDER.
     */
    public static Decision decidirRecomendacion(String plan, String conceptoPreguntaId, List<ConceptoClasificado> clasificados) {
        Optional<ComandoPlan> comando = ComandoPlan.analizar(plan, SKILLS_ORIENTADOR);
        Optional<ConceptoClasificado> pregunta = buscar(clasificados, conceptoPreguntaId);
        if (comando.isPresent()) {
            ComandoPlan c = comando.get();
            Optional<ConceptoClasificado> objetivo = buscar(clasificados, c.argumento());
            switch (c.skill()) {
                case RESPONDER -> {
                    return new Decision(RESPONDER, null, false, "Plan del LLM válido: responder sin recomendar otro concepto.");
                }
                case RECOMENDAR_CONCEPTO -> {
                    if (objetivo.isPresent() && objetivo.get().clase() == ClaseEnlace.BUENO) {
                        return new Decision(RECOMENDAR_CONCEPTO, objetivo.get().concepto().id(), false,
                                "Plan del LLM válido: '" + objetivo.get().concepto().id() + "' es un concepto bueno.");
                    }
                }
                case SUGERIR_PRERREQUISITO -> {
                    if (objetivo.isPresent() && pregunta.isPresent()
                            && pregunta.get().faltantes().contains(objetivo.get().concepto().id())
                            && objetivo.get().clase() == ClaseEnlace.BUENO) {
                        return new Decision(SUGERIR_PRERREQUISITO, objetivo.get().concepto().id(), false,
                                "Plan del LLM válido: '" + objetivo.get().concepto().id() + "' es un prerrequisito faltante y bueno.");
                    }
                }
                default -> {
                }
            }
        }
        String rechazo = "El plan '" + resumir(plan) + "' no cumple las reglas AHA; ";
        if (pregunta.isPresent() && pregunta.get().clase() == ClaseEnlace.MALO) {
            for (String faltante : pregunta.get().faltantes()) {
                Optional<ConceptoClasificado> f = buscar(clasificados, faltante);
                if (f.isPresent() && f.get().clase() == ClaseEnlace.BUENO) {
                    return new Decision(SUGERIR_PRERREQUISITO, faltante, true,
                            rechazo + "el concepto de la pregunta es malo y le falta '" + faltante + "', que es bueno.");
                }
            }
        }
        for (ConceptoClasificado c : clasificados) {
            if (c.clase() == ClaseEnlace.BUENO) {
                return new Decision(RECOMENDAR_CONCEPTO, c.concepto().id(), true,
                        rechazo + "se recomienda el primer concepto bueno del dominio, '" + c.concepto().id() + "'.");
            }
        }
        return new Decision(RESPONDER, null, true, rechazo + "no hay conceptos buenos que recomendar.");
    }

    // --- Modelo estudiante (modelo de usuario) ---

    /**
     * REGISTRAR_ESTUDIO|id y REGISTRAR_DUDA|id exigen el id del concepto estudiado; REGISTRAR_ESTUDIO
     * no se acepta sobre un concepto malo. Regla determinista: REGISTRAR_ESTUDIO salvo que el concepto
     * fuera malo, en cuyo caso REGISTRAR_DUDA.
     */
    public static Decision decidirRegistro(String plan, String conceptoId, ClaseEnlace clase) {
        Optional<ComandoPlan> comando = ComandoPlan.analizar(plan, SKILLS_REGISTRO);
        if (comando.isPresent() && conceptoId != null && conceptoId.equals(comando.get().argumento())) {
            String skill = comando.get().skill();
            if (skill.equals(REGISTRAR_DUDA)) {
                return new Decision(REGISTRAR_DUDA, conceptoId, false, "Plan del LLM válido: registrar duda sin generar conocimiento.");
            }
            if (clase != ClaseEnlace.MALO) {
                return new Decision(REGISTRAR_ESTUDIO, conceptoId, false, "Plan del LLM válido: el concepto era " + (clase != null ? clase.valor() : "sin clase") + ", se aplica 'genera'.");
            }
        }
        String rechazo = "El plan '" + resumir(plan) + "' no es válido para '" + conceptoId + "' (" + (clase != null ? clase.valor() : "sin clase") + "); ";
        if (clase == ClaseEnlace.MALO) {
            return new Decision(REGISTRAR_DUDA, conceptoId, true, rechazo + "un concepto malo solo se registra como duda.");
        }
        return new Decision(REGISTRAR_ESTUDIO, conceptoId, true, rechazo + "se registra el estudio y se aplica 'genera'.");
    }

    // --- Reglas AHA que deciden sin el LLM (SMAE_DECISION_AHA=reglas-primero) ---

    /** Texto que marca en la traza las fases resueltas por una regla AHA sin llamar al LLM. */
    public static final String SIN_LLM = "regla AHA sin LLM";

    /**
     * Regla de registro de AHA: leer un concepto que no es malo genera conocimiento (REGISTRAR_ESTUDIO);
     * uno malo solo se registra como duda. Es la misma regla determinista de {@link #decidirRegistro}.
     */
    public static Decision reglaRegistro(String conceptoId, ClaseEnlace clase) {
        if (clase == ClaseEnlace.MALO) {
            return new Decision(REGISTRAR_DUDA, conceptoId, false,
                    "Decisión por " + SIN_LLM + ": '" + conceptoId + "' era malo (prerrequisitos sin cumplir), solo se registra como duda.");
        }
        return new Decision(REGISTRAR_ESTUDIO, conceptoId, false,
                "Decisión por " + SIN_LLM + ": '" + conceptoId + "' era " + (clase != null ? clase.valor() : "sin clase")
                + ", se registra el estudio y se aplica 'genera'.");
    }

    /**
     * Casos en que las reglas AHA dejan una sola recomendación razonable: si el concepto de la pregunta es
     * malo y le falta un prerrequisito bueno, se sugiere ese prerrequisito; si no hay conceptos buenos,
     * solo cabe RESPONDER. En los demás casos hay que elegir entre varios conceptos buenos y decide el LLM.
     */
    public static Optional<Decision> reglaRecomendacion(String conceptoPreguntaId, List<ConceptoClasificado> clasificados) {
        Optional<ConceptoClasificado> pregunta = buscar(clasificados, conceptoPreguntaId);
        if (pregunta.isPresent() && pregunta.get().clase() == ClaseEnlace.MALO) {
            for (String faltante : pregunta.get().faltantes()) {
                Optional<ConceptoClasificado> f = buscar(clasificados, faltante);
                if (f.isPresent() && f.get().clase() == ClaseEnlace.BUENO) {
                    return Optional.of(new Decision(SUGERIR_PRERREQUISITO, f.get().concepto().id(), false,
                            "Decisión por " + SIN_LLM + ": el concepto de la pregunta es malo y le falta '"
                            + f.get().concepto().id() + "', que es bueno."));
                }
            }
        }
        if (clasificados.stream().noneMatch(c -> c.clase() == ClaseEnlace.BUENO)) {
            return Optional.of(new Decision(RESPONDER, null, false,
                    "Decisión por " + SIN_LLM + ": no hay conceptos buenos que recomendar."));
        }
        return Optional.empty();
    }

    // --- Tutor (modelo de dominio) ---

    /** IDENTIFICAR_CONCEPTO|id restringido a los ids del dominio; si no, identificación léxica; si no, null. */
    public static Decision decidirConcepto(String plan, ModeloDominio dominio, String pregunta) {
        Optional<ComandoPlan> comando = ComandoPlan.analizar(plan, SKILLS_TUTOR);
        if (comando.isPresent()) {
            Optional<String> id = dominio.idCanonico(comando.get().argumento());
            if (id.isPresent()) {
                return new Decision(IDENTIFICAR_CONCEPTO, id.get(), false, "Plan del LLM válido: '" + id.get() + "' pertenece al dominio.");
            }
        }
        String lexico = identificarLexico(dominio, pregunta);
        String rechazo = "El plan '" + resumir(plan) + "' no identifica un concepto del dominio; ";
        if (lexico != null) {
            return new Decision(IDENTIFICAR_CONCEPTO, lexico, true, rechazo + "la coincidencia léxica con la pregunta indica '" + lexico + "'.");
        }
        return new Decision(IDENTIFICAR_CONCEPTO, null, true, rechazo + "tampoco hay coincidencia léxica: la pregunta no trata un concepto del curso.");
    }

    /**
     * Identificación léxica determinista: compara las palabras de la pregunta (sin tildes, con plural
     * simple) con el id (peso 2) y el nombre (peso 1) de cada concepto. Si dos o más conceptos empatan
     * en el puntaje máximo, devuelve {@code null} para que el LLM resuelva la ambigüedad.
     */
    public static String identificarLexico(ModeloDominio dominio, String pregunta) {
        if (pregunta == null || pregunta.isBlank()) {
            return null;
        }
        List<Set<String>> palabrasPregunta = palabras(pregunta).stream().map(AlineacionBdis::formas).toList();
        String mejor = null;
        int mejorPuntaje = 0;
        boolean empate = false;
        for (Concepto concepto : dominio.conceptos()) {
            Set<String> formasId = new LinkedHashSet<>();
            for (String p : palabras(concepto.id().replace('_', ' ').replace('-', ' '))) {
                formasId.addAll(formas(p));
            }
            Set<String> formasNombre = new LinkedHashSet<>();
            for (String p : palabras(concepto.nombre())) {
                formasNombre.addAll(formas(p));
            }
            int puntaje = 0;
            for (Set<String> formas : palabrasPregunta) {
                if (intersectan(formas, formasId)) {
                    puntaje += 2;
                } else if (intersectan(formas, formasNombre)) {
                    puntaje += 1;
                }
            }
            if (puntaje > mejorPuntaje) {
                mejorPuntaje = puntaje;
                mejor = concepto.id();
                empate = false;
            } else if (puntaje > 0 && puntaje == mejorPuntaje) {
                empate = true;
            }
        }
        return empate ? null : mejor;
    }

    private static Optional<ConceptoClasificado> buscar(List<ConceptoClasificado> clasificados, String id) {
        if (id == null) {
            return Optional.empty();
        }
        String buscado = id.trim().toLowerCase(Locale.ROOT);
        return clasificados.stream().filter(c -> c.concepto().id().toLowerCase(Locale.ROOT).equals(buscado)).findFirst();
    }

    private static List<String> palabras(String texto) {
        String sinTildes = Normalizer.normalize(texto, Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase(Locale.ROOT);
        return java.util.Arrays.stream(sinTildes.split("[^a-z0-9]+")).filter(p -> p.length() >= 4).toList();
    }

    /** La palabra y sus formas sin plural simple ("-s", "-es"). */
    private static Set<String> formas(String palabra) {
        Set<String> formas = new LinkedHashSet<>();
        formas.add(palabra);
        if (palabra.endsWith("s") && palabra.length() > 4) {
            formas.add(palabra.substring(0, palabra.length() - 1));
        }
        if (palabra.endsWith("es") && palabra.length() > 5) {
            formas.add(palabra.substring(0, palabra.length() - 2));
        }
        return formas;
    }

    private static boolean intersectan(Set<String> a, Set<String> b) {
        for (String x : a) {
            if (b.contains(x)) {
                return true;
            }
        }
        return false;
    }

    private static String resumir(String plan) {
        if (plan == null) {
            return "null";
        }
        String limpio = plan.replaceAll("\\s+", " ").trim();
        return limpio.length() > 80 ? limpio.substring(0, 80) + "…" : limpio;
    }
}
