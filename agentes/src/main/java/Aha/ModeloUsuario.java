package Aha;

import java.util.ArrayDeque;
import java.util.Collection;
import java.util.Deque;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Modelo de usuario AHA de un estudiante: superposición booleana (concepto conocido o no),
 * conjunto de conceptos estudiados ("visitados") y un registro de accesos acotado.
 * No es seguro entre hilos: lo posee el agente modelo-estudiante; los demás reciben copias.
 */
public final class ModeloUsuario {

    public static final int MAX_REGISTRO = 20;

    private final String idEstudiante;
    private final Set<String> conocidos = new LinkedHashSet<>();
    private final Set<String> visitados = new LinkedHashSet<>();
    private final Deque<String> registro = new ArrayDeque<>();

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
}
