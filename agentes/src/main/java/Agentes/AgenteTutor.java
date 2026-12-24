package Agentes;

import Comportamientos.*;
import jade.domain.DFService;
import jade.domain.FIPAException;
import jade.domain.FIPAAgentManagement.DFAgentDescription;
import jade.domain.FIPAAgentManagement.ServiceDescription;

/**
 * Modelo de dominio de AHA + RAG: identifica el concepto de la pregunta, recupera contexto de los
 * documentos del estudiante en el gestor y responde con presentación adaptativa.
 */
public class AgenteTutor extends BDIAgent {

    public static final String NOMBRE = "tutor";
    public static final String ROL = "dominio";

    private ContextoAgentes contexto;

    @Override
    protected void setup() {
        contexto = ContextoAgentes.de(this);
        setLlmClient(contexto.llm());
        setMaxHistory(contexto.maxHistorial());

        setSkills(
            "IDENTIFICAR_CONCEPTO|<id> (elegir el concepto del curso que trata la pregunta; solo ids del dominio). " +
            "Tras identificarlo, respondo con la guía del concepto resuelta para el estudiante, el contexto RAG de sus documentos y sus prerrequisitos faltantes"
        );
        setBeliefs("Curso -> " + contexto.dominio().curso() + " (" + contexto.dominio().conceptos().size() + " conceptos)"
                + " | Concepto identificado -> ninguno | Contexto RAG -> sin consultar | Historial de interacciones -> ninguna");
        setDesires("Responder cada pregunta con presentación adaptativa (AHA): explicar el concepto según lo que el estudiante "
                + "ya conoce, apoyarme en sus documentos cuando existan y advertirle de los prerrequisitos que le faltan.");
        setIntentions("Esperar solicitudes del orientador con preguntas de estudiantes.");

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

        addBehaviour(new TutoriaServer(this));

        // Registrar en el coordinador de Entorno
        contexto.registro().registrarAgente(getLocalName(), this);
    }

    public ContextoAgentes getContexto() {
        return contexto;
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
        System.out.println("Agente " + getLocalName() + " terminando.");
    }
}
