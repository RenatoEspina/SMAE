package Agentes;

import Aha.ModeloUsuario;
import Comportamientos.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jade.domain.DFService;
import jade.domain.FIPAException;
import jade.domain.FIPAAgentManagement.DFAgentDescription;
import jade.domain.FIPAAgentManagement.ServiceDescription;

import java.io.IOException;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Modelo de usuario de AHA: guarda y actualiza la superposición booleana de cada estudiante
 * (conceptos conocidos), los conceptos estudiados y un registro de accesos acotado.
 */
public class AgenteModeloEstudiante extends BDIAgent {

    public static final String NOMBRE = "modelo-estudiante";
    public static final String ROL = "modelo-usuario";
    public static final String ARCHIVO_MODELOS = "modelos-estudiantes.json";

    private final Map<String, ModeloUsuario> modelos = new LinkedHashMap<>();
    private final ConcurrentHashMap<String, ModeloUsuario.Instantanea> instantaneas = new ConcurrentHashMap<>();
    private ContextoAgentes contexto;

    @Override
    protected void setup() {
        contexto = ContextoAgentes.de(this);
        setLlmClient(contexto.llm());
        setMaxHistory(contexto.maxHistorial());

        setSkills(
            "INFORMAR_MODELO (consulta determinista: enviar al orientador el modelo de usuario del estudiante) | " +
            "REGISTRAR_ESTUDIO|<id> (marcar el concepto como estudiado y aplicar su 'genera', que vuelve conocidos esos conceptos) | " +
            "REGISTRAR_DUDA|<id> (marcar el concepto como estudiado sin generar conocimiento, cuando sus prerrequisitos no se cumplían)"
        );
        setBeliefs("Modelos de usuario -> 0 estudiantes | Estudiante en curso -> ninguno | Historial de interacciones -> ninguna");
        setDesires("Mantener un modelo de usuario AHA fiel de cada estudiante: qué conceptos conoce y cuáles estudió, "
                + "sin generar conocimiento a partir de conceptos cuyos prerrequisitos no cumple.");
        setIntentions("Esperar solicitudes del orientador para informar o actualizar modelos de usuario.");

        cargarModelos();

        // Registrar servicio en el DF (Páginas Amarillas)
        DFAgentDescription dfd = new DFAgentDescription();
        dfd.setName(getAID());
        ServiceDescription sd = new ServiceDescription();
        sd.setType(ROL);
        sd.setName("SMAE-apoyo-estudiantil");
        dfd.addServices(sd);
        try {
            DFService.register(this, dfd);
        } catch (FIPAException fe) {
            fe.printStackTrace();
        }

        addBehaviour(new InformarModeloServer(this));
        addBehaviour(new RegistrarEstudioServer(this));

        // Registrar en el coordinador de Entorno
        contexto.registro().registrarAgente(getLocalName(), this);
    }

    public ContextoAgentes getContexto() {
        return contexto;
    }

    /** Modelo del estudiante; se crea vacío la primera vez que se consulta. */
    public ModeloUsuario modeloDe(String studentId) {
        ModeloUsuario modelo = modelos.computeIfAbsent(studentId, ModeloUsuario::new);
        updateBeliefSegment("Modelos de usuario", modelos.size() + " estudiantes");
        return modelo;
    }

    /** Refleja el estado estructurado del estudiante en el string de BELIEFS y publica su instantánea inmutable. */
    public void reflejarEstudiante(ModeloUsuario modelo) {
        instantaneas.put(modelo.idEstudiante(), modelo.instantanea());
        updateBeliefSegment("Estudiante en curso", modelo.idEstudiante() + ": conoce " + modelo.conocidosOrdenados()
                + ", estudió " + modelo.visitadosOrdenados());
    }

    /** Reinicia el modelo del estudiante al estado inicial en el propio hilo del agente y actualiza la instantánea. */
    public void reiniciarModelo(String studentId) {
        modelos.remove(studentId);
        instantaneas.remove(studentId);
        guardarModelos();
        updateBeliefSegment("Modelos de usuario", modelos.size() + " estudiantes");
        updateBeliefSegment("Estudiante en curso", studentId + ": reiniciado");
        mutateBeliefs("Modelo de '" + studentId + "' reiniciado al estado inicial");
        mutateIntentions("Reiniciar el modelo de usuario de '" + studentId + "'");
    }

    /** Escribe atómicamente los modelos en modelos-estudiantes.json dentro del hilo propio del agente. */
    public void guardarModelos() {
        if (contexto == null || contexto.directorioDatos() == null) {
            return;
        }
        Path directorio = contexto.directorioDatos();
        Path destino = directorio.resolve(ARCHIVO_MODELOS);
        Path temporal = directorio.resolve(ARCHIVO_MODELOS + ".tmp");
        try {
            Files.createDirectories(directorio);
            ObjectNode raiz = ContenidoAcl.JSON.createObjectNode();
            ObjectNode estudiantes = raiz.putObject("students");
            for (Map.Entry<String, ModeloUsuario> entrada : modelos.entrySet()) {
                ModeloUsuario m = entrada.getValue();
                ObjectNode nodo = ContenidoAcl.modelo(m);
                ArrayNode log = nodo.putArray("log");
                for (ModeloUsuario.EntradaAcceso acceso : m.accesosOrdenados()) {
                    log.addObject()
                            .put("conceptId", acceso.conceptId())
                            .put("action", acceso.action())
                            .put("consultation", acceso.consultation());
                }
                estudiantes.set(entrada.getKey(), nodo);
            }
            byte[] bytes = ContenidoAcl.JSON.writerWithDefaultPrettyPrinter().writeValueAsBytes(raiz);
            Files.write(temporal, bytes,
                    StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE);
            try {
                Files.move(temporal, destino, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(temporal, destino, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException e) {
            System.err.println("[" + getLocalName() + "] No se pudo guardar " + destino + ": " + e.getMessage());
        }
    }

    private void cargarModelos() {
        if (contexto == null || contexto.directorioDatos() == null) {
            return;
        }
        Path directorio = contexto.directorioDatos();
        Path archivo = directorio.resolve(ARCHIVO_MODELOS);
        if (!Files.exists(archivo)) {
            return;
        }
        Set<String> conceptosDominio = Set.copyOf(contexto.dominio().ids());
        Map<String, ModeloUsuario> cargados = new LinkedHashMap<>();
        try {
            JsonNode raiz = ContenidoAcl.JSON.readTree(Files.readAllBytes(archivo));
            if (raiz == null || !raiz.isObject()) {
                throw new IllegalArgumentException("la raíz debe ser un objeto JSON");
            }
            JsonNode estudiantes = raiz.get("students");
            if (estudiantes == null || !estudiantes.isObject()) {
                throw new IllegalArgumentException("falta el objeto 'students'");
            }
            Iterator<Map.Entry<String, JsonNode>> campos = estudiantes.fields();
            while (campos.hasNext()) {
                Map.Entry<String, JsonNode> campo = campos.next();
                String id = campo.getKey();
                JsonNode nodo = campo.getValue();
                if (id == null || id.isBlank() || nodo == null || !nodo.isObject()) {
                    throw new IllegalArgumentException("entrada de estudiante inválida para '" + id + "'");
                }
                List<String> conocidos = leerConceptosValidos(nodo.get("known"), conceptosDominio, "known");
                List<String> visitados = leerConceptosValidos(nodo.get("visited"), conceptosDominio, "visited");
                List<ModeloUsuario.EntradaAcceso> entradas = leerLogValido(nodo.get("log"), conceptosDominio);
                ModeloUsuario modelo = ModeloUsuario.desde(id, conocidos, visitados, entradas);
                cargados.put(id, modelo);
            }
            modelos.clear();
            instantaneas.clear();
            for (Map.Entry<String, ModeloUsuario> entrada : cargados.entrySet()) {
                modelos.put(entrada.getKey(), entrada.getValue());
                instantaneas.put(entrada.getKey(), entrada.getValue().instantanea());
            }
            updateBeliefSegment("Modelos de usuario", modelos.size() + " estudiantes");
        } catch (IOException | RuntimeException e) {
            modelos.clear();
            instantaneas.clear();
            Path corrupto = directorio.resolve(ARCHIVO_MODELOS + ".corrupt-" + System.currentTimeMillis());
            try {
                Files.move(archivo, corrupto, StandardCopyOption.REPLACE_EXISTING);
                System.err.println("[" + getLocalName() + "] Archivo de modelos corrupto renombrado a "
                        + corrupto.getFileName() + ": " + e.getMessage());
            } catch (IOException moveError) {
                System.err.println("[" + getLocalName() + "] Archivo de modelos corrupto (" + e.getMessage()
                        + "); no se pudo renombrar: " + moveError.getMessage());
            }
        }
    }

    private static List<String> leerConceptosValidos(JsonNode arreglo, Set<String> conceptosDominio, String campo) {
        if (arreglo == null || arreglo.isNull()) {
            return List.of();
        }
        if (!arreglo.isArray()) {
            throw new IllegalArgumentException("el campo '" + campo + "' debe ser un arreglo");
        }
        List<String> resultado = new ArrayList<>();
        for (JsonNode item : arreglo) {
            if (!item.isTextual()) {
                throw new IllegalArgumentException("el campo '" + campo + "' solo admite textos");
            }
            String cid = item.asText();
            if (conceptosDominio.contains(cid)) {
                resultado.add(cid);
            }
        }
        return resultado;
    }

    private static List<ModeloUsuario.EntradaAcceso> leerLogValido(JsonNode arreglo, Set<String> conceptosDominio) {
        if (arreglo == null || arreglo.isNull()) {
            return List.of();
        }
        if (!arreglo.isArray()) {
            throw new IllegalArgumentException("el campo 'log' debe ser un arreglo");
        }
        List<ModeloUsuario.EntradaAcceso> resultado = new ArrayList<>();
        for (JsonNode item : arreglo) {
            if (!item.isObject()) {
                throw new IllegalArgumentException("cada entrada de 'log' debe ser un objeto");
            }
            JsonNode cidNode = item.get("conceptId");
            JsonNode actionNode = item.get("action");
            JsonNode consultationNode = item.get("consultation");
            if (cidNode == null || !cidNode.isTextual()
                    || actionNode == null || !actionNode.isTextual()
                    || consultationNode == null || !consultationNode.isInt()) {
                throw new IllegalArgumentException("entrada de 'log' mal formada");
            }
            String cid = cidNode.asText();
            if (conceptosDominio.contains(cid)) {
                resultado.add(new ModeloUsuario.EntradaAcceso(cid, actionNode.asText(), consultationNode.asInt()));
            }
        }
        return resultado;
    }

    /** Instantánea inmutable del modelo de un estudiante (segura para hilos HTTP sin tocar el estado mutable). */
    public ModeloUsuario.Instantanea instantaneaDe(String studentId) {
        return instantaneas.getOrDefault(studentId, ModeloUsuario.Instantanea.inicial(studentId));
    }

    public ObjectNode modeloComoJson(ModeloUsuario modelo) {
        ObjectNode nodo = ContenidoAcl.modelo(modelo);
        nodo.set("log", ContenidoAcl.arreglo(modelo.registro()));
        return nodo;
    }

    @Override
    protected void takeDown() {
        try {
            DFService.deregister(this);
        } catch (FIPAException fe) {
            // Ignorar si ya fue desregistrado
        }
        if (contexto != null) {
            contexto.registro().retirarAgente(getLocalName());
        }
        System.out.println("Agente " + getLocalName() + " terminando. Modelos en memoria: " + modelos.size());
    }
}
