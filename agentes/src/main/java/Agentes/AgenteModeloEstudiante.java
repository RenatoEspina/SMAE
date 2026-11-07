package Agentes;

import Aha.ModeloUsuario;
import Comportamientos.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jade.domain.DFService;
import jade.domain.FIPAException;
import jade.domain.FIPAAgentManagement.DFAgentDescription;
import jade.domain.FIPAAgentManagement.ServiceDescription;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Modelo de usuario de AHA: guarda y actualiza la superposición booleana de cada estudiante
 * (conceptos conocidos), los conceptos estudiados y un registro de accesos acotado.
 */
public class AgenteModeloEstudiante extends BDIAgent {

    public static final String NOMBRE = "modelo-estudiante";
    public static final String ROL = "modelo-usuario";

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
        updateBeliefSegment("Modelos de usuario", modelos.size() + " estudiantes");
        updateBeliefSegment("Estudiante en curso", studentId + ": reiniciado");
        mutateBeliefs("Modelo de '" + studentId + "' reiniciado al estado inicial");
        mutateIntentions("Reiniciar el modelo de usuario de '" + studentId + "'");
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
