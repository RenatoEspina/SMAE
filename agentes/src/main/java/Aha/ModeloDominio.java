package Aha;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Modelo de dominio AHA: un curso con conceptos, sus requisitos, lo que generan y la guía del tutor.
 * Se carga desde JSON y se valida completo al iniciar: cualquier error impide arrancar los agentes.
 */
public final class ModeloDominio {

    public static final String RECURSO_POR_DEFECTO = "dominio/programacion-avanzada-ici2241.json";
    public static final String VARIABLE_ENTORNO = "SMAE_DOMINIO";

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final Pattern ID_PARTE = Pattern.compile("^[a-z0-9-]{1,40}$");

    private final String curso;
    private final List<Parte> partes;
    private final List<Concepto> conceptos;
    private final Map<String, Concepto> porId;

    private ModeloDominio(String curso, List<Parte> partes, List<Concepto> conceptos) {
        this.curso = curso;
        this.partes = List.copyOf(partes);
        this.conceptos = List.copyOf(conceptos);
        Map<String, Concepto> indice = new LinkedHashMap<>();
        for (Concepto c : conceptos) {
            indice.put(c.id(), c);
        }
        this.porId = indice;
    }

    /** Carga el dominio indicado por {@code SMAE_DOMINIO}, o el curso por defecto (ICI 2241) si no está definido. */
    public static ModeloDominio cargarDesdeEntorno() {
        return cargar(System.getenv(VARIABLE_ENTORNO));
    }

    /** Carga un archivo JSON; con ruta nula o vacía usa el recurso del classpath {@value #RECURSO_POR_DEFECTO}. */
    public static ModeloDominio cargar(String ruta) {
        if (ruta == null || ruta.isBlank()) {
            ClassLoader cargador = ModeloDominio.class.getClassLoader();
            try (InputStream entrada = cargador.getResourceAsStream(RECURSO_POR_DEFECTO)) {
                if (entrada == null) {
                    throw new ErrorDominio("No se encontró el recurso de dominio " + RECURSO_POR_DEFECTO + " en el classpath");
                }
                return desdeJson(new String(entrada.readAllBytes(), StandardCharsets.UTF_8), "classpath:" + RECURSO_POR_DEFECTO);
            } catch (IOException e) {
                throw new ErrorDominio("No se pudo leer el recurso de dominio " + RECURSO_POR_DEFECTO + ": " + e.getMessage(), e);
            }
        }
        Path archivo = Path.of(ruta.trim());
        try {
            return desdeJson(Files.readString(archivo, StandardCharsets.UTF_8), archivo.toString());
        } catch (IOException e) {
            throw new ErrorDominio("No se pudo leer el archivo de dominio " + archivo + ": " + e.getMessage(), e);
        }
    }

    public static ModeloDominio desdeJson(String json, String origen) {
        JsonNode raiz;
        try {
            raiz = MAPPER.readTree(json);
        } catch (JsonProcessingException e) {
            throw new ErrorDominio("El dominio " + origen + " no es JSON válido: " + e.getOriginalMessage(), e);
        }
        if (raiz == null || !raiz.isObject()) {
            throw new ErrorDominio("El dominio " + origen + " debe ser un objeto JSON con 'curso' y 'conceptos'");
        }
        String curso = textoObligatorio(raiz, "curso", "El dominio " + origen);
        JsonNode lista = raiz.path("conceptos");
        if (!lista.isArray() || lista.isEmpty()) {
            throw new ErrorDominio("El dominio " + origen + " debe tener un arreglo 'conceptos' no vacío");
        }

        // Primera pasada: identificadores, para validar referencias en la segunda.
        Set<String> ids = new LinkedHashSet<>();
        for (JsonNode nodo : lista) {
            if (!nodo.isObject()) {
                throw new ErrorDominio("El dominio " + origen + ": cada concepto debe ser un objeto JSON");
            }
            String id = textoObligatorio(nodo, "id", "Un concepto del dominio " + origen);
            if (!AnalizadorExpresiones.esIdentificadorValido(id)) {
                throw new ErrorDominio("Concepto '" + id + "': el id solo admite letras, dígitos, '_' y '-', y no puede ser and/or/not");
            }
            if (!ids.add(id)) {
                throw new ErrorDominio("Concepto '" + id + "' duplicado en el dominio " + origen);
            }
        }

        List<Concepto> conceptos = new ArrayList<>();
        for (JsonNode nodo : lista) {
            String id = nodo.get("id").asText();
            String contexto = "Concepto '" + id + "'";
            String nombre = textoObligatorio(nodo, "nombre", contexto);
            String requiere = textoOpcional(nodo, "requiere", contexto);
            String guia = textoOpcional(nodo, "guia", contexto);

            Expresion requisito;
            PlantillaGuia plantilla;
            try {
                requisito = AnalizadorExpresiones.analizar(requiere);
                plantilla = PlantillaGuia.analizar(guia);
            } catch (ErrorDominio e) {
                throw new ErrorDominio(contexto + ": " + e.getMessage(), e);
            }
            exigirConocidos(requisito.referencias(), ids, contexto + ": 'requiere'");
            exigirConocidos(plantilla.referencias(), ids, contexto + ": los fragmentos de 'guia'");

            List<String> genera = new ArrayList<>();
            JsonNode nodoGenera = nodo.path("genera");
            if (!nodoGenera.isMissingNode() && !nodoGenera.isNull()) {
                if (!nodoGenera.isArray()) {
                    throw new ErrorDominio(contexto + ": 'genera' debe ser un arreglo de ids");
                }
                for (JsonNode g : nodoGenera) {
                    if (!g.isTextual() || g.asText().isBlank()) {
                        throw new ErrorDominio(contexto + ": 'genera' solo admite ids de concepto");
                    }
                    genera.add(g.asText().trim());
                }
            }
            exigirConocidos(genera, ids, contexto + ": 'genera'");

            conceptos.add(new Concepto(id, nombre, requiere, requisito, List.copyOf(genera), guia, plantilla));
        }

        JsonNode listaPartes = raiz.path("partes");
        if (!listaPartes.isArray() || listaPartes.isEmpty()) {
            throw new ErrorDominio("El dominio " + origen + " debe tener un arreglo 'partes' no vacío");
        }
        Set<String> idsPartes = new LinkedHashSet<>();
        Map<String, String> partePorConcepto = new LinkedHashMap<>();
        List<Parte> partes = new ArrayList<>();
        for (JsonNode nodoParte : listaPartes) {
            if (!nodoParte.isObject()) {
                throw new ErrorDominio("El dominio " + origen + ": cada parte debe ser un objeto JSON");
            }
            String idParte = textoObligatorio(nodoParte, "id", "Una parte del dominio " + origen);
            if (!ID_PARTE.matcher(idParte).matches()) {
                throw new ErrorDominio("Parte '" + idParte + "': el id debe coincidir con ^[a-z0-9-]{1,40}$");
            }
            if (!idsPartes.add(idParte)) {
                throw new ErrorDominio("Parte '" + idParte + "' duplicada en el dominio " + origen);
            }
            String contextoParte = "Parte '" + idParte + "'";
            String nombreParte = textoObligatorio(nodoParte, "nombre", contextoParte);
            JsonNode nodoConceptos = nodoParte.path("conceptos");
            if (!nodoConceptos.isArray()) {
                throw new ErrorDominio(contextoParte + ": 'conceptos' debe ser un arreglo de ids");
            }
            List<String> conceptosParte = new ArrayList<>();
            for (JsonNode c : nodoConceptos) {
                if (!c.isTextual() || c.asText().isBlank()) {
                    throw new ErrorDominio(contextoParte + ": 'conceptos' solo admite ids de concepto");
                }
                String cid = c.asText().trim();
                if (!ids.contains(cid)) {
                    throw new ErrorDominio(contextoParte + " referencia un concepto desconocido '" + cid + "'");
                }
                String partePrevia = partePorConcepto.putIfAbsent(cid, idParte);
                if (partePrevia != null) {
                    throw new ErrorDominio("Concepto '" + cid + "' pertenece a más de una parte ('" + partePrevia + "' y '" + idParte + "')");
                }
                conceptosParte.add(cid);
            }
            partes.add(new Parte(idParte, nombreParte, List.copyOf(conceptosParte)));
        }

        List<String> sinParte = new ArrayList<>();
        for (String cid : ids) {
            if (!partePorConcepto.containsKey(cid)) {
                sinParte.add(cid);
            }
        }
        if (!sinParte.isEmpty()) {
            throw new ErrorDominio("Conceptos sin parte asignada en el dominio " + origen + ": " + sinParte);
        }

        List<Concepto> conceptosConParte = conceptos.stream()
                .map(c -> new Concepto(c.id(), c.nombre(), partePorConcepto.get(c.id()), c.requiere(), c.requisito(), c.genera(), c.guia(), c.plantilla()))
                .toList();
        return new ModeloDominio(curso, partes, conceptosConParte);
    }

    public String curso() {
        return curso;
    }

    /** Conceptos en el orden del dominio. */
    public List<Concepto> conceptos() {
        return conceptos;
    }

    /** Partes del curso en el orden declarado. */
    public List<Parte> partes() {
        return partes;
    }

    /** Identificador de la parte a la que pertenece un concepto, o null si no existe. */
    public String parteDe(String idConcepto) {
        return buscar(idConcepto).map(Concepto::parteId).orElse(null);
    }

    public List<String> ids() {
        return conceptos.stream().map(Concepto::id).toList();
    }

    public Optional<Concepto> buscar(String id) {
        return Optional.ofNullable(id == null ? null : porId.get(id));
    }

    public boolean contiene(String id) {
        return id != null && porId.containsKey(id);
    }

    /** Busca un id sin distinguir mayúsculas (los LLM pequeños a veces capitalizan). */
    public Optional<String> idCanonico(String id) {
        if (id == null) {
            return Optional.empty();
        }
        String buscado = id.trim();
        if (porId.containsKey(buscado)) {
            return Optional.of(buscado);
        }
        String minusculas = buscado.toLowerCase(Locale.ROOT);
        return porId.keySet().stream().filter(k -> k.toLowerCase(Locale.ROOT).equals(minusculas)).findFirst();
    }

    private static void exigirConocidos(Iterable<String> referencias, Set<String> ids, String contexto) {
        List<String> desconocidos = new ArrayList<>();
        for (String ref : referencias) {
            if (!ids.contains(ref)) {
                desconocidos.add(ref);
            }
        }
        if (!desconocidos.isEmpty()) {
            throw new ErrorDominio(contexto + " referencia conceptos desconocidos " + desconocidos);
        }
    }

    private static String textoObligatorio(JsonNode nodo, String campo, String contexto) {
        JsonNode valor = nodo.get(campo);
        if (valor == null || !valor.isTextual() || valor.asText().isBlank()) {
            throw new ErrorDominio(contexto + " debe tener el campo de texto '" + campo + "'");
        }
        return valor.asText().trim();
    }

    private static String textoOpcional(JsonNode nodo, String campo, String contexto) {
        JsonNode valor = nodo.get(campo);
        if (valor == null || valor.isNull()) {
            return "";
        }
        if (!valor.isTextual()) {
            throw new ErrorDominio(contexto + ": '" + campo + "' debe ser texto");
        }
        return valor.asText();
    }
}
