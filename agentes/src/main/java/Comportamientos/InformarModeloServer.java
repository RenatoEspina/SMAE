package Comportamientos;

import Agentes.*;
import Aha.ModeloUsuario;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jade.core.behaviours.CyclicBehaviour;
import jade.lang.acl.ACLMessage;
import jade.lang.acl.MessageTemplate;

import java.util.List;

/**
 * INFORMAR_MODELO: consulta determinista (sin LLM). Responde al QUERY_REF del orientador con el
 * modelo de usuario del estudiante y las entradas de traza de este agente, y atiende REQUEST de
 * reinicio de modelo en el hilo propio del agente.
 */
public class InformarModeloServer extends CyclicBehaviour {
    private static final MessageTemplate PLANTILLA = MessageTemplate.or(
            ContenidoAcl.deConsulta(ACLMessage.QUERY_REF),
            ContenidoAcl.deConsulta(ACLMessage.REQUEST));

    private final AgenteModeloEstudiante modeloAgent;

    public InformarModeloServer(AgenteModeloEstudiante modeloAgent) {
        super(modeloAgent);
        this.modeloAgent = modeloAgent;
    }

    @Override
    public void action() {
        ACLMessage msg = modeloAgent.receive(PLANTILLA);
        if (msg == null) {
            block();
            return;
        }
        ACLMessage reply = msg.createReply();
        try {
            JsonNode contenido = ContenidoAcl.leer(msg.getContent());
            String studentId = contenido.path("studentId").asText("");
            if (studentId.isBlank()) {
                throw new IllegalArgumentException("falta studentId");
            }
            if (msg.getPerformative() == ACLMessage.REQUEST) {
                modeloAgent.reiniciarModelo(studentId);
                System.out.println("[" + modeloAgent.getLocalName() + " | REINICIAR_MODELO]: modelo de '" + studentId + "' reiniciado.");
                ObjectNode respuesta = ContenidoAcl.JSON.createObjectNode();
                respuesta.put("studentId", studentId);
                respuesta.put("reset", true);
                reply.setPerformative(ACLMessage.INFORM);
                reply.setContent(ContenidoAcl.escribir(respuesta));
                modeloAgent.send(reply);
                return;
            }
            int consulta = contenido.path("consultation").asInt(0);
            modeloAgent.setSessionContext(consulta);
            ModeloUsuario modelo = modeloAgent.modeloDe(studentId);
            modeloAgent.mutateBeliefs("Consulta " + consulta + ": el orientador pide el modelo de '" + studentId + "'");
            modeloAgent.reflejarEstudiante(modelo);
            modeloAgent.mutateIntentions("Ejecutar skill INFORMAR_MODELO para '" + studentId + "'");

            String ejecucion = "INFORMAR_MODELO|" + studentId + ": conoce " + modelo.conocidosOrdenados()
                    + ", estudió " + modelo.visitadosOrdenados() + " (consulta determinista, sin LLM).";
            System.out.println("[" + modeloAgent.getLocalName() + " | INFORMAR_MODELO]: " + ejecucion);

            ObjectNode respuesta = modeloAgent.modeloComoJson(modelo);
            respuesta.set("trace", ContenidoAcl.traza(List.of(
                    EntradaTraza.de(modeloAgent.getLocalName(), "monitor",
                            "Consulta " + consulta + ": el orientador solicita (QUERY_REF) el modelo de usuario de '" + studentId + "'."),
                    EntradaTraza.de(modeloAgent.getLocalName(), "execute", ejecucion))));
            reply.setPerformative(ACLMessage.INFORM);
            reply.setContent(ContenidoAcl.escribir(respuesta));
        } catch (RuntimeException e) {
            reply.setPerformative(ACLMessage.FAILURE);
            reply.setContent("{\"error\":" + ContenidoAcl.JSON.valueToTree(e.getMessage()) + "}");
        }
        modeloAgent.send(reply);
    }
}
