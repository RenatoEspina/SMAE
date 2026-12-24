package Agentes;

import Comportamientos.*;
import jade.domain.DFService;
import jade.domain.FIPAException;
import jade.domain.FIPAAgentManagement.DFAgentDescription;
import jade.domain.FIPAAgentManagement.ServiceDescription;

/**
 * Motor de adaptación de AHA: recibe las consultas de Entorno por O2A, coordina a modelo-estudiante
 * y tutor, clasifica los conceptos (bueno, neutral, malo) y decide la recomendación.
 * Atiende una consulta a la vez: toma la siguiente solo al terminar la actual.
 */
public class AgenteOrientador extends BDIAgent {

    public static final String NOMBRE = "orientador";
    public static final String ROL = "adaptacion";

    private ContextoAgentes contexto;
    private RecibirConsultasBehaviour receptor;
    private volatile String conversacionActual;

    @Override
    protected void setup() {
        // Entorno entrega las consultas por O2A (cola sin límite: Entorno ya las serializa)
        setEnabledO2ACommunication(true, 0);

        contexto = ContextoAgentes.de(this);
        setLlmClient(contexto.llm());
        setMaxHistory(contexto.maxHistorial());

        setSkills(
            "RECOMENDAR_CONCEPTO|<id> (recomendar un concepto bueno: cumple sus requisitos y aún no se estudia, azul en AHA) | " +
            "SUGERIR_PRERREQUISITO|<id> (sugerir un prerrequisito faltante y bueno del concepto de la pregunta, cuando ese concepto es malo) | " +
            "RESPONDER (entregar solo la respuesta del tutor, sin recomendar otro concepto)"
        );
        setBeliefs("Curso -> " + contexto.dominio().curso() + " (" + contexto.dominio().conceptos().size() + " conceptos)"
                + " | Consulta en curso -> ninguna | Clasificación de enlaces -> sin calcular | Historial de interacciones -> ninguna");
        setDesires("Guiar a cada estudiante por el curso según AHA: que reciba respuesta a su pregunta y una recomendación "
                + "del siguiente concepto deseable (bueno), o del prerrequisito que le falta cuando pregunta por un concepto malo.");
        setIntentions("Esperar consultas de Entorno (O2A) y coordinar a modelo-estudiante y tutor.");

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

        receptor = new RecibirConsultasBehaviour(this);
        addBehaviour(receptor);
        addBehaviour(new DescartarRespuestasTardias(this));

        // Registrar en el coordinador de Entorno
        contexto.registro().registrarAgente(getLocalName(), this);
    }

    public ContextoAgentes getContexto() {
        return contexto;
    }

    public boolean hayConsultaEnCurso() {
        return conversacionActual != null;
    }

    /** Conversación ACL de la consulta en curso; las respuestas de otras se descartan. */
    public String getConversacionActual() {
        return conversacionActual;
    }

    public void iniciarConsulta(Consulta consulta) {
        conversacionActual = consulta.conversationId();
        if (!consulta.esReinicio()) {
            setSessionContext(consulta.numero());
        }
        adoptIntention(
            consulta.esReinicio()
                ? "Reiniciar el modelo de '" + consulta.studentId() + "' en modelo-estudiante"
                : "Atender la consulta " + consulta.numero() + " de '" + consulta.studentId()
                    + "' coordinando a modelo-estudiante y tutor",
            new AtenderConsultaPerformer(this, consulta)
        );
    }

    public void finalizarConsulta() {
        conversacionActual = null;
        updateBeliefSegment("Consulta en curso", "ninguna");
        if (receptor != null) {
            receptor.restart();
        }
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
        System.out.println("Agente " + getLocalName() + " terminando. Final Beliefs: [" + getBeliefs() + "]");
    }
}
