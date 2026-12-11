package Agentes;

import com.fasterxml.jackson.databind.node.ObjectNode;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Consulta de un estudiante que Entorno entrega al orientador por O2A.
 * Cada consulta tiene su propio identificador de conversación ACL y su propio resultado,
 * de modo que una respuesta tardía de una consulta vencida nunca completa otra.
 */
public final class Consulta {

    public record TurnoHistorial(String role, String content) {}

    private final String conversationId = "consulta-" + UUID.randomUUID();
    private final String studentId;
    private final String question;
    private final String workspaceId;
    private final List<String> documentIds;
    private final List<TurnoHistorial> history;
    private final boolean reinicio;
    private final CompletableFuture<ObjectNode> resultado = new CompletableFuture<>();
    private final AtomicBoolean cancelada = new AtomicBoolean(false);
    private volatile int numero;

    public Consulta(String studentId, String question, String workspaceId, List<String> documentIds) {
        this(studentId, question, workspaceId, documentIds, List.of(), false);
    }

    public Consulta(String studentId, String question, String workspaceId, List<String> documentIds, List<TurnoHistorial> history) {
        this(studentId, question, workspaceId, documentIds, history, false);
    }

    private Consulta(String studentId, String question, String workspaceId, List<String> documentIds, List<TurnoHistorial> history, boolean reinicio) {
        this.studentId = studentId;
        this.question = question;
        this.workspaceId = workspaceId;
        this.documentIds = documentIds == null ? null : List.copyOf(documentIds);
        this.history = history == null ? List.of() : List.copyOf(history);
        this.reinicio = reinicio;
    }

    /** Crea una solicitud de reinicio de modelo de usuario serializada en el mismo despachador FIFO. */
    public static Consulta reinicio(String studentId) {
        return new Consulta(studentId, "", null, null, List.of(), true);
    }

    public boolean esReinicio() {
        return reinicio;
    }

    public String conversationId() {
        return conversationId;
    }

    public String studentId() {
        return studentId;
    }

    public String question() {
        return question;
    }

    /** null significa sin RAG. */
    public String workspaceId() {
        return workspaceId;
    }

    public List<String> documentIds() {
        return documentIds;
    }

    public List<TurnoHistorial> history() {
        return history;
    }

    /** Número de consulta atendida en esta ejecución (contexto de sesión). */
    public int numero() {
        return numero;
    }

    public void asignarNumero(int numero) {
        this.numero = numero;
    }

    public CompletableFuture<ObjectNode> resultado() {
        return resultado;
    }

    public boolean completar(ObjectNode respuesta) {
        return resultado.complete(respuesta);
    }

    public boolean fallar(Throwable causa) {
        return resultado.completeExceptionally(causa);
    }

    /** Marca la consulta como vencida: el orientador la abandona y descarta sus respuestas tardías. */
    public void cancelar() {
        cancelada.set(true);
    }

    public boolean estaCancelada() {
        return cancelada.get();
    }
}
