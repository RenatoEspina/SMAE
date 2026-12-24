package Agentes;

import Aha.ModeloUsuario;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jade.lang.acl.MessageTemplate;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/** Contenido JSON (Jackson) de los mensajes ACL entre los tres agentes. */
public final class ContenidoAcl {

    public static final ObjectMapper JSON = new ObjectMapper();

    private ContenidoAcl() {
    }

    public static JsonNode leer(String contenido) {
        try {
            JsonNode nodo = JSON.readTree(contenido == null ? "" : contenido);
            if (nodo == null || !nodo.isObject()) {
                throw new IllegalArgumentException("el contenido ACL debe ser un objeto JSON");
            }
            return nodo;
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalArgumentException("contenido ACL no es JSON válido: " + e.getOriginalMessage(), e);
        }
    }

    public static String escribir(JsonNode nodo) {
        return nodo.toString();
    }

    /** {"studentId","known":[...],"visited":[...]} */
    public static ObjectNode modelo(ModeloUsuario m) {
        ObjectNode nodo = JSON.createObjectNode();
        nodo.put("studentId", m.idEstudiante());
        nodo.set("known", arreglo(m.conocidosOrdenados()));
        nodo.set("visited", arreglo(m.visitadosOrdenados()));
        return nodo;
    }

    public static ModeloUsuario modeloDesde(String studentId, JsonNode nodo) {
        return ModeloUsuario.desde(studentId, textos(nodo.path("known")), textos(nodo.path("visited")));
    }

    public static ArrayNode arreglo(Collection<String> valores) {
        ArrayNode arreglo = JSON.createArrayNode();
        valores.forEach(arreglo::add);
        return arreglo;
    }

    public static List<String> textos(JsonNode arreglo) {
        List<String> valores = new ArrayList<>();
        if (arreglo != null && arreglo.isArray()) {
            arreglo.forEach(v -> {
                if (v.isTextual()) {
                    valores.add(v.asText());
                }
            });
        }
        return valores;
    }

    public static ArrayNode traza(List<EntradaTraza> entradas) {
        return JSON.valueToTree(entradas);
    }

    public static List<EntradaTraza> trazaDesde(JsonNode arreglo) {
        List<EntradaTraza> entradas = new ArrayList<>();
        if (arreglo != null && arreglo.isArray()) {
            for (JsonNode t : arreglo) {
                entradas.add(new EntradaTraza(t.path("agent").asText(), t.path("phase").asText(), t.path("text").asText()));
            }
        }
        return entradas;
    }

    /** Mensajes de una performativa que pertenecen a una consulta de SMAE (conversation-id "consulta-…"). */
    public static MessageTemplate deConsulta(int performativa) {
        return MessageTemplate.and(
                MessageTemplate.MatchPerformative(performativa),
                new MessageTemplate((MessageTemplate.MatchExpression) m ->
                        m.getConversationId() != null && m.getConversationId().startsWith("consulta-")));
    }

    public static String recortar(String texto, int maximo) {
        String limpio = texto == null ? "" : texto.replaceAll("\\s+", " ").strip();
        return limpio.length() > maximo ? limpio.substring(0, maximo) + "…" : limpio;
    }
}
