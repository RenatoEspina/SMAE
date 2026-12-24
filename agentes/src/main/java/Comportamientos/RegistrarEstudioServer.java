package Comportamientos;

import Agentes.*;
import Aha.AlineacionBdis;
import Aha.ClaseEnlace;
import Aha.Concepto;
import Aha.ModeloUsuario;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jade.lang.acl.ACLMessage;
import jade.lang.acl.MessageTemplate;

/**
 * MAPE-K del modelo de usuario: el orientador informa qué concepto estudió el estudiante y su clase
 * de enlace; la regla clásica de AHA! decide sin LLM: concepto bueno o neutral -> REGISTRAR_ESTUDIO; malo -> REGISTRAR_DUDA.
 * Vale para cualquier valor de SMAE_DECISION_AHA, que solo cambia el orientador; la traza de analyze y plan
 * lo marca con {@link AlineacionBdis#SIN_LLM}.
 */
public class RegistrarEstudioServer extends MapekCyclicBehaviour {
    private final AgenteModeloEstudiante modeloAgent;
    private ACLMessage currentMsg;
    private int consulta;
    private String studentId;
    private Concepto concepto;
    private String linkClassRecibida;
    private ClaseEnlace clase;
    private AlineacionBdis.Decision decision;

    public RegistrarEstudioServer(AgenteModeloEstudiante modeloAgent) {
        super(modeloAgent);
        this.modeloAgent = modeloAgent;
    }

    @Override
    protected String monitor() {
        MessageTemplate mt = ContenidoAcl.deConsulta(ACLMessage.INFORM);
        while ((currentMsg = modeloAgent.receive(mt)) != null) {
            try {
                JsonNode contenido = ContenidoAcl.leer(currentMsg.getContent());
                consulta = contenido.path("consultation").asInt(0);
                studentId = contenido.path("studentId").asText("");
                concepto = modeloAgent.getContexto().dominio().buscar(contenido.path("conceptId").asText(null))
                        .orElseThrow(() -> new IllegalArgumentException("concepto desconocido " + contenido.path("conceptId")));
                if (studentId.isBlank()) {
                    throw new IllegalArgumentException("falta studentId");
                }
                linkClassRecibida = contenido.path("linkClass").asText(null);
            } catch (RuntimeException e) {
                responderFallo(e);
                continue;
            }
            modeloAgent.setSessionContext(consulta);
            ModeloUsuario modelo = modeloAgent.modeloDe(studentId);
            clase = AlineacionBdis.claseDeRegistro(linkClassRecibida, concepto, modelo, modeloAgent.getContexto().motor());
            decision = AlineacionBdis.decidirRegistro(clase, concepto.id());
            modeloAgent.mutateBeliefs("Consulta " + consulta + ": '" + studentId + "' estudió '" + concepto.id() + "' (" + clase.valor() + ")");
            return "Consulta " + consulta + ": el orientador informa (INFORM) que el estudiante '" + studentId + "' estudió '"
                    + concepto.id() + "' (" + concepto.nombre() + "), cuya clase de enlace AHA era " + clase.valor()
                    + ". Modelo actual: conoce " + modelo.conocidosOrdenados() + ", estudió " + modelo.visitadosOrdenados() + ".";
        }
        return null;
    }

    @Override
    protected String analyze(String perceptionPrompt) {
        return "Regla AHA: concepto " + clase.valor() + " -> " + decision.comando() + " (" + AlineacionBdis.SIN_LLM + ")";
    }

    @Override
    protected String plan(String analysisPrompt) {
        return decision.comando() + " (" + AlineacionBdis.SIN_LLM + ")";
    }

    @Override
    protected void execute(String planPrompt) {
        ModeloUsuario modelo = modeloAgent.modeloDe(studentId);
        if (AlineacionBdis.REGISTRAR_ESTUDIO.equals(decision.skill())) {
            modeloAgent.getContexto().motor().registrarEstudio(concepto, modelo);
        } else {
            modeloAgent.getContexto().motor().registrarDuda(concepto, modelo);
        }
        modelo.registrarAcceso("Consulta " + consulta + ": " + decision.comando());
        modeloAgent.reflejarEstudiante(modelo);
        modeloAgent.guardarModelos();
        modeloAgent.mutateIntentions("Ejecutar skill " + decision.comando() + " para '" + studentId + "'");
        System.out.println(">>> [" + modeloAgent.getLocalName() + "] " + decision.comando() + " para '" + studentId
                + "': conoce " + modelo.conocidosOrdenados() + ", estudió " + modelo.visitadosOrdenados());

        recordTrace("execute", decision.comando() + ". " + decision.motivo()
                + " Modelo actualizado: conoce " + modelo.conocidosOrdenados() + ", estudió " + modelo.visitadosOrdenados() + ".");

        ObjectNode respuesta = modeloAgent.modeloComoJson(modelo);
        respuesta.put("registro", decision.comando());
        respuesta.set("trace", ContenidoAcl.traza(getTrace()));
        ACLMessage reply = currentMsg.createReply();
        reply.setPerformative(ACLMessage.INFORM);
        reply.setContent(ContenidoAcl.escribir(respuesta));
        modeloAgent.send(reply);
    }

    @Override
    protected void onFailure(RuntimeException error) {
        responderFallo(error);
    }

    private void responderFallo(RuntimeException error) {
        if (currentMsg == null) {
            return;
        }
        ACLMessage reply = currentMsg.createReply();
        reply.setPerformative(ACLMessage.FAILURE);
        reply.setContent("{\"error\":" + ContenidoAcl.JSON.valueToTree(String.valueOf(error.getMessage())) + "}");
        modeloAgent.send(reply);
    }
}
