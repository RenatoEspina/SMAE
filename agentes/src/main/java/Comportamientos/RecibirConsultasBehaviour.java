package Comportamientos;

import Agentes.*;
import jade.core.behaviours.CyclicBehaviour;

/**
 * Toma las consultas que Entorno entrega por O2A, de una en una: mientras hay una consulta en curso
 * no lee la cola. putO2AObject reactiva los comportamientos bloqueados; el bloqueo con plazo
 * cubre la carrera entre leer la cola vacía y bloquearse.
 */
public class RecibirConsultasBehaviour extends CyclicBehaviour {
    private static final long ESPERA_MS = 250;

    private final AgenteOrientador orientador;

    public RecibirConsultasBehaviour(AgenteOrientador orientador) {
        super(orientador);
        this.orientador = orientador;
    }

    @Override
    public void action() {
        if (orientador.hayConsultaEnCurso()) {
            block();
            return;
        }
        Object objeto = orientador.getO2AObject();
        if (objeto == null) {
            block(ESPERA_MS);
            return;
        }
        if (objeto instanceof Consulta consulta) {
            if (consulta.estaCancelada()) {
                System.out.println("[" + orientador.getLocalName() + " | O2A]: consulta " + consulta.numero()
                        + " descartada: venció antes de empezar.");
                return;
            }
            if (consulta.esReinicio()) {
                orientador.mutateBeliefs("Reinicio de modelo recibido de Entorno (O2A) para '" + consulta.studentId() + "'");
            } else {
                orientador.mutateBeliefs("Consulta " + consulta.numero() + " recibida de Entorno (O2A) para '" + consulta.studentId() + "'");
            }
            orientador.iniciarConsulta(consulta);
        } else {
            System.err.println("[" + orientador.getLocalName() + " | O2A]: objeto ignorado " + objeto);
        }
    }
}
