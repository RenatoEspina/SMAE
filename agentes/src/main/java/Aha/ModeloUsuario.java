package Aha;

import java.util.ArrayDeque;
import java.util.Collection;
import java.util.Deque;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Modelo de usuario AHA de un estudiante: superposición booleana (concepto conocido o no),
 * conjunto de conceptos estudiados ("visitados") y un registro de accesos acotado.
 * No es seguro entre hilos: lo posee el agente modelo-estudiante; los demás reciben copias.
 */
public final class ModeloUsuario {

    public static final int MAX_REGISTRO = 20;
    private static final Pattern PATRON_ACCESO = Pattern.compile("^Consulta\\s+(\\d+):\\s+(REGISTRAR_ESTUDIO|REGISTRAR_DUDA)\\|(.+)$");

    /** Entrada estructurada e inmutable del registro de accesos. */
    public record EntradaAcceso(String conceptId, String action, int consultation) {
    }

    /** Instantánea inmutable del modelo de un estudiante para lecturas HTTP sin bloqueo. */
    public record Instantanea(String studentId, List<String> known, List<String> visited, List<EntradaAcceso> log) {
        public static Instantanea inicial(String studentId) {
            return new Instantanea(studentId, List.of(), List.of(), List.of());
        }
    }

    private final String idEstudiante;
    private final Set<String> conocidos = new LinkedHashSet<>();
    private final Set<String> visitados = new LinkedHashSet<>();
    private final Deque<String> registro = new ArrayDeque<>();
    private final Deque<EntradaAcceso> accesos = new ArrayDeque<>();

    public ModeloUsuario(String idEstudiante) {
        this.idEstudiante = idEstudiante;
    }

    /** Reconstruye una copia a partir del contenido ACL (conocidos y visitados). */
    public static ModeloUsuario desde(String idEstudiante, Collection<String> conocidos, Collection<String> visitados) {
        ModeloUsuario m = new ModeloUsuario(idEstudiante);
        m.conocidos.addAll(conocidos);
        m.visitados.addAll(visitados);
        return m;
    }

    /** Reconstruye un modelo completo (conocidos, visitados y registro de accesos) desde almacenamiento persistente. */
    public static ModeloUsuario desde(String idEstudiante, Collection<String> conocidos,
                                      Collection<String> visitados, Collection<EntradaAcceso> entradas) {
        ModeloUsuario m = desde(idEstudiante, conocidos, visitados);
        if (entradas != null) {
            for (EntradaAcceso e : entradas) {
                if (e != null && e.conceptId() != null && !e.conceptId().isBlank()
                        && e.action() != null && !e.action().isBlank()) {
                    m.registrarAcceso("Consulta " + e.consultation() + ": " + e.action() + "|" + e.conceptId());
                }
            }
        }
        return m;
    }

    public String idEstudiante() {
        return idEstudiante;
    }

    public boolean conoce(String idConcepto) {
        return conocidos.contains(idConcepto);
    }

    public boolean visito(String idConcepto) {
        return visitados.contains(idConcepto);
    }

    public void marcarConocido(String idConcepto) {
        conocidos.add(idConcepto);
    }

    public void marcarVisitado(String idConcepto) {
        visitados.add(idConcepto);
    }

    public void registrarAcceso(String entrada) {
        registro.addLast(entrada);
        while (registro.size() > MAX_REGISTRO) {
            registro.removeFirst();
        }
        Matcher m = PATRON_ACCESO.matcher(entrada == null ? "" : entrada.trim());
        if (m.matches()) {
            accesos.addLast(new EntradaAcceso(m.group(3).trim(), m.group(2), Integer.parseInt(m.group(1))));
            while (accesos.size() > MAX_REGISTRO) {
                accesos.removeFirst();
            }
        }
    }

    public Instantanea instantanea() {
        return new Instantanea(idEstudiante, conocidosOrdenados(), visitadosOrdenados(), List.copyOf(accesos));
    }

    public Set<String> conocidos() {
        return Set.copyOf(conocidos);
    }

    /** Conocidos en orden de adquisición (para mostrarlos y serializarlos). */
    public List<String> conocidosOrdenados() {
        return List.copyOf(conocidos);
    }

    public List<String> visitadosOrdenados() {
        return List.copyOf(visitados);
    }

    public List<String> registro() {
        return List.copyOf(registro);
    }

    public List<EntradaAcceso> accesosOrdenados() {
        return List.copyOf(accesos);
    }
}
