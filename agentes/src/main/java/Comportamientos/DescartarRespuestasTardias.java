package Comportamientos;

import Agentes.*;
import jade.core.behaviours.CyclicBehaviour;
import jade.lang.acl.ACLMessage;
import jade.lang.acl.MessageTemplate;

/**
 * Descarta las respuestas de consultas que ya no están en curso (por ejemplo, la respuesta tardía del
 * tutor a una consulta que Entorno dio por vencida), para que nunca se confundan con la actual.
 */
public class DescartarRespuestasTardias extends CyclicBehaviour {
    private final AgenteOrientador orientador;
    private final MessageTemplate plantilla;

    public DescartarRespuestasTardias(AgenteOrientador orientador) {
        super(orientador);
        this.orientador = orientador;
        this.plantilla = new MessageTemplate((MessageTemplate.MatchExpression) mensaje -> {
            String conversacion = mensaje.getConversationId();
            return conversacion != null && conversacion.startsWith("consulta-")
                    && !conversacion.equals(orientador.getConversacionActual());
        });
    }

    @Override
    public void action() {
        ACLMessage tardio = orientador.receive(plantilla);
        if (tardio != null) {
            System.out.println("[" + orientador.getLocalName() + " | Descarte]: respuesta tardía de "
                    + tardio.getSender().getLocalName() + " para " + tardio.getConversationId() + " descartada.");
        } else {
            block();
        }
    }
}
