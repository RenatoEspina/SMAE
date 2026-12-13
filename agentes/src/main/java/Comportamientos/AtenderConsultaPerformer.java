package Comportamientos;

import Agentes.*;
import Aha.AlineacionBdis;
import Aha.ClaseEnlace;
import Aha.Concepto;
import Aha.ConceptoClasificado;
import Aha.ModeloDominio;
import Aha.ModeloUsuario;
import Aha.MotorAdaptacion;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jade.core.AID;
import jade.core.behaviours.Behaviour;
import jade.domain.DFService;
import jade.domain.FIPAAgentManagement.DFAgentDescription;
import jade.domain.FIPAAgentManagement.ServiceDescription;
import jade.lang.acl.ACLMessage;
import jade.lang.acl.MessageTemplate;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.stream.Collectors;

/**
 * Coordinación de una consulta (patrón de pasos de RequestPerformer en Parte 5):
 * 0 QUERY_REF a modelo-estudiante, 1 recibir el modelo, 2 REQUEST al tutor, 3 recibir la respuesta,
 * 4 INFORM a modelo-estudiante con el concepto estudiado y su clase, 5 recibir el modelo actualizado,
 * 6 clasificar los conceptos y decidir la recomendación (analyze → plan → execute), 7 fin.
 * Con SMAE_DECISION_AHA=reglas-primero, si las reglas AHA dejan una sola recomendación razonable
 * (ver {@link AlineacionBdis#reglaRecomendacion}), analyze y plan se resuelven sin llamar al LLM.
 */
public class AtenderConsultaPerformer extends Behaviour {
    private static final long ESPERA_MS = 200;
    private static final int FIN = 7;

    private final AgenteOrientador orientador;
    private final Consulta consulta;
    private final ModeloDominio dominio;
    private final MotorAdaptacion motor;

    private final List<EntradaTraza> traza = new ArrayList<>();
    private MessageTemplate mt;
    private int step = 0;

    private AID modeloAid;
    private AID tutorAid;
    private ModeloUsuario modeloPrevio;
    private ModeloUsuario modeloActual;
    private String respuesta = "";
    private String conceptoId;
    private ArrayNode fuentes = ContenidoAcl.JSON.createArrayNode();
    private boolean ragUsado;

    public AtenderConsultaPerformer(AgenteOrientador orientador, Consulta consulta) {
        super(orientador);
        this.orientador = orientador;
        this.consulta = consulta;
        this.dominio = orientador.getContexto().dominio();
        this.motor = orientador.getContexto().motor();
    }

    @Override
    public void action() {
        if (step < FIN && consulta.estaCancelada()) {
            abandonar();
            return;
        }
        try {
            switch (step) {
                case 0 -> solicitarModelo();
                case 1 -> recibirModelo();
                case 2 -> solicitarTutoria();
                case 3 -> recibirTutoria();
                case 4 -> informarEstudio();
                case 5 -> recibirRegistro();
                case 6 -> decidirRecomendacion();
                default -> {
                }
            }
        } catch (RuntimeException e) {
            System.err.println("[" + orientador.getLocalName() + " | Consulta " + consulta.numero() + "]: error " + e);
            e.printStackTrace();
            consulta.fallar(e);
            step = FIN;
        }
    }

    private void solicitarModelo() {
        modeloAid = buscarServicio(AgenteModeloEstudiante.ROL, AgenteModeloEstudiante.NOMBRE);
        if (consulta.esReinicio()) {
            orientador.updateBeliefSegment("Consulta en curso", "reinicio (" + consulta.studentId() + ")");
            ObjectNode contenido = ContenidoAcl.JSON.createObjectNode();
            contenido.put("action", "REINICIAR_MODELO");
            contenido.put("studentId", consulta.studentId());
            enviar(ACLMessage.REQUEST, modeloAid, contenido, "reinicio");
            step = 1;
            return;
        }
        String percepcion = "Consulta " + consulta.numero() + ": el estudiante '" + consulta.studentId() + "' pregunta «"
                + consulta.question() + "»" + (consulta.workspaceId() == null ? " (sin espacio de trabajo)"
                : " (espacio de trabajo " + consulta.workspaceId() + ")") + ".";
        orientador.mutateBeliefs("Consulta " + consulta.numero() + ": '" + consulta.studentId() + "' pregunta «"
                + ContenidoAcl.recortar(consulta.question(), 120) + "»");
        orientador.updateBeliefSegment("Consulta en curso", consulta.numero() + " (" + consulta.studentId() + ")");
        registrar("monitor", percepcion);

        // Descubrir a los otros agentes en el DF (como FindSellersTickerBehaviour)
        tutorAid = buscarServicio(AgenteTutor.ROL, AgenteTutor.NOMBRE);

        ObjectNode contenido = ContenidoAcl.JSON.createObjectNode();
        contenido.put("consultation", consulta.numero());
        contenido.put("studentId", consulta.studentId());
        enviar(ACLMessage.QUERY_REF, modeloAid, contenido, "modelo");
        step = 1;
    }

    private void recibirModelo() {
        ACLMessage r = orientador.receive(mt);
        if (r == null) {
            block(ESPERA_MS);
            return;
        }
        if (consulta.esReinicio()) {
            if (r.getPerformative() == ACLMessage.INFORM) {
                ObjectNode res = ContenidoAcl.JSON.createObjectNode();
                res.put("studentId", consulta.studentId());
                res.put("reset", true);
                consulta.completar(res);
            } else {
                consulta.fallar(new IllegalStateException("modelo-estudiante no pudo reiniciar el modelo"));
            }
            step = FIN;
            return;
        }
        if (r.getPerformative() == ACLMessage.INFORM) {
            JsonNode c = ContenidoAcl.leer(r.getContent());
            traza.addAll(ContenidoAcl.trazaDesde(c.path("trace")));
            modeloPrevio = ContenidoAcl.modeloDesde(consulta.studentId(), c);
        } else {
            modeloPrevio = new ModeloUsuario(consulta.studentId());
            registrar("execute", "modelo-estudiante no informó el modelo (" + ACLMessage.getPerformative(r.getPerformative())
                    + "); se usa un modelo vacío.");
        }
        step = 2;
    }

    private void solicitarTutoria() {
        ObjectNode contenido = ContenidoAcl.JSON.createObjectNode();
        contenido.put("consultation", consulta.numero());
        contenido.put("studentId", consulta.studentId());
        contenido.put("question", consulta.question());
        contenido.put("workspaceId", consulta.workspaceId());
        if (consulta.documentIds() == null) {
            contenido.putNull("documentIds");
        } else {
            contenido.set("documentIds", ContenidoAcl.arreglo(consulta.documentIds()));
        }
        contenido.set("known", ContenidoAcl.arreglo(modeloPrevio.conocidosOrdenados()));
        contenido.set("visited", ContenidoAcl.arreglo(modeloPrevio.visitadosOrdenados()));
        if (!consulta.history().isEmpty()) {
            ArrayNode historial = contenido.putArray("history");
            for (Consulta.TurnoHistorial turno : consulta.history()) {
                historial.addObject()
                        .put("role", turno.role())
                        .put("content", turno.content());
            }
        }
        enviar(ACLMessage.REQUEST, tutorAid, contenido, "tutor");
        step = 3;
    }

    private void recibirTutoria() {
        ACLMessage r = orientador.receive(mt);
        if (r == null) {
            block(ESPERA_MS);
            return;
        }
        if (r.getPerformative() == ACLMessage.INFORM) {
            JsonNode c = ContenidoAcl.leer(r.getContent());
            traza.addAll(ContenidoAcl.trazaDesde(c.path("trace")));
            respuesta = c.path("answer").asText("");
            String id = c.path("conceptId").isTextual() ? c.path("conceptId").asText() : null;
            conceptoId = dominio.contiene(id) ? id : null;
            if (c.path("sources").isArray()) {
                fuentes = (ArrayNode) c.path("sources");
            }
            ragUsado = c.path("ragUsed").asBoolean(false);
        } else {
            respuesta = "El tutor no pudo responder esta consulta. Intenta reformular la pregunta.";
            registrar("execute", "El tutor respondió " + ACLMessage.getPerformative(r.getPerformative()) + "; se entrega una respuesta genérica.");
        }
        if (conceptoId != null) {
            step = 4;
        } else {
            modeloActual = modeloPrevio;
            step = 6;
        }
    }

    private void informarEstudio() {
        Concepto concepto = dominio.buscar(conceptoId).orElseThrow();
        ClaseEnlace clasePrevia = motor.clasificar(concepto, modeloPrevio).clase();
        ObjectNode contenido = ContenidoAcl.JSON.createObjectNode();
        contenido.put("consultation", consulta.numero());
        contenido.put("studentId", consulta.studentId());
        contenido.put("conceptId", conceptoId);
        contenido.put("linkClass", clasePrevia.valor());
        enviar(ACLMessage.INFORM, modeloAid, contenido, "registro");
        step = 5;
    }

    private void recibirRegistro() {
        ACLMessage r = orientador.receive(mt);
        if (r == null) {
            block(ESPERA_MS);
            return;
        }
        if (r.getPerformative() == ACLMessage.INFORM) {
            JsonNode c = ContenidoAcl.leer(r.getContent());
            traza.addAll(ContenidoAcl.trazaDesde(c.path("trace")));
            modeloActual = ContenidoAcl.modeloDesde(consulta.studentId(), c);
        } else {
            modeloActual = modeloPrevio;
            registrar("execute", "modelo-estudiante no registró el estudio; se clasifica con el modelo previo.");
        }
        step = 6;
    }

    private void decidirRecomendacion() {
        if (consulta.estaCancelada()) {
            abandonar();
            return;
        }
        List<ConceptoClasificado> clasificados = motor.clasificarTodos(modeloActual);
        String clasificacion = clasificados.stream()
                .map(c -> c.concepto().id() + ": " + c.clase().valor() + (c.faltantes().isEmpty() ? "" : " (faltan " + c.faltantes() + ")"))
                .collect(Collectors.joining("; "));
        orientador.updateBeliefSegment("Clasificación de enlaces", consulta.studentId() + ": " + clasificacion);

        ConceptoClasificado pregunta = conceptoId == null ? null
                : clasificados.stream().filter(c -> c.concepto().id().equals(conceptoId)).findFirst().orElse(null);
        List<String> buenos = clasificados.stream().filter(c -> c.clase() == ClaseEnlace.BUENO).map(c -> c.concepto().id()).toList();

        // MONITOR (M): percepción tras coordinar a los otros agentes
        String percepcion = "Consulta " + consulta.numero() + ": el tutor respondió "
                + (pregunta == null ? "sin identificar un concepto del curso" : "sobre '" + conceptoId + "', ahora " + pregunta.clase().valor())
                + ". Clasificación AHA con el modelo actualizado de '" + consulta.studentId() + "': [" + clasificacion + "].";
        registrar("monitor", percepcion);

        // Si la regla AHA ya decide, analyze y plan se resuelven sin llamar al LLM
        Optional<AlineacionBdis.Decision> regla = orientador.getContexto().decisionPorReglas()
                ? AlineacionBdis.reglaRecomendacion(conceptoId, clasificados)
                : Optional.empty();

        // ANALYZE (A)
        if (consulta.estaCancelada()) {
            abandonar();
            return;
        }
        String analysis = regla.isPresent() ? regla.get().motivo() : orientador.analyzeWithLlm(percepcion,
                "Decide si conviene recomendar un concepto bueno (azul), sugerir un prerrequisito faltante del concepto de la pregunta "
                + "o solo responder. Un concepto malo no se recomienda.");
        System.out.println("[" + orientador.getLocalName() + " | MAPE-K Analyze]: " + analysis);
        registrar("analyze", analysis);

        // PLAN (P)
        if (consulta.estaCancelada()) {
            abandonar();
            return;
        }
        String plan = regla.isPresent() ? regla.get().comando() + " (" + AlineacionBdis.SIN_LLM + ")" : orientador.planWithLlm(analysis,
                "Usa únicamente tus skills. Responde EXACTAMENTE con una de estas opciones: RECOMENDAR_CONCEPTO|<id de un concepto bueno>, "
                + "SUGERIR_PRERREQUISITO|<id de un prerrequisito faltante y bueno del concepto de la pregunta> o RESPONDER. "
                + "Conceptos buenos: " + buenos + ". Prerrequisitos faltantes del concepto de la pregunta: "
                + (pregunta == null ? "[]" : pregunta.faltantes()) + ".");
        System.out.println("[" + orientador.getLocalName() + " | MAPE-K Plan]: " + plan);
        registrar("plan", plan);

        // EXECUTE (E): validar el plan contra BELIEFS y reglas AHA, o aplicar la regla determinista
        AlineacionBdis.Decision decision = regla.isPresent()
                ? regla.get()
                : AlineacionBdis.decidirRecomendacion(plan, conceptoId, clasificados);
        if (decision.ajustada()) {
            System.out.println("[" + orientador.getLocalName() + " | Alineación BDIS]: Ajustando plan a la regla AHA -> " + decision.comando());
        }
        registrar("execute", (decision.ajustada() ? "Alineación BDIS: " : "") + decision.comando() + ". " + decision.motivo());
        orientador.mutateIntentions("Ejecutar skill " + decision.comando() + " en la consulta " + consulta.numero()
                + " de '" + consulta.studentId() + "'");
        orientador.mutateBeliefs("Consulta " + consulta.numero() + " ('" + consulta.studentId() + "'): " + decision.descripcion());

        consulta.completar(construirRespuesta(decision, clasificados, pregunta));
        System.out.println(">>> [" + orientador.getLocalName() + "] Consulta " + consulta.numero() + " completada: "
                + decision.comando() + " (RAG " + (ragUsado ? "usado" : "no usado") + ")");
        step = FIN;
    }

    private ObjectNode construirRespuesta(AlineacionBdis.Decision decision, List<ConceptoClasificado> clasificados, ConceptoClasificado pregunta) {
        ObjectNode r = ContenidoAcl.JSON.createObjectNode();
        r.put("answer", respuesta);
        if (pregunta == null) {
            r.putNull("concept");
        } else {
            ObjectNode concepto = r.putObject("concept");
            concepto.put("id", pregunta.concepto().id());
            concepto.put("name", pregunta.concepto().nombre());
            concepto.put("partId", pregunta.concepto().parteId());
        }
        r.put("action", decision.skill());
        if (decision.conceptoId() == null) {
            r.putNull("recommendation");
        } else {
            Concepto recomendado = dominio.buscar(decision.conceptoId()).orElseThrow();
            ObjectNode rec = r.putObject("recommendation");
            rec.put("conceptId", recomendado.id());
            rec.put("name", recomendado.nombre());
            rec.put("reason", razon(decision, recomendado, pregunta));
        }
        ArrayNode conceptos = r.putArray("concepts");
        for (ConceptoClasificado c : clasificados) {
            ObjectNode k = conceptos.addObject();
            k.put("id", c.concepto().id());
            k.put("name", c.concepto().nombre());
            k.put("partId", c.concepto().parteId());
            k.put("linkClass", c.clase().valor());
            k.put("known", c.conocido());
            k.set("missing", ContenidoAcl.arreglo(c.faltantes()));
        }
        r.set("sources", fuentes);
        r.put("ragUsed", ragUsado);
        r.set("trace", ContenidoAcl.traza(traza));
        r.put("consultation", consulta.numero());
        return r;
    }

    /**
     * Razón de la recomendación. Llega tal cual al chat del estudiante, así que usa lenguaje de estudio
     * y no la jerga de AHA (clases bueno/neutral/malo, colores de enlace).
     */
    private static String razon(AlineacionBdis.Decision decision, Concepto recomendado, ConceptoClasificado pregunta) {
        if (AlineacionBdis.SUGERIR_PRERREQUISITO.equals(decision.skill()) && pregunta != null) {
            return "Para entender '" + pregunta.concepto().nombre() + "' te conviene estudiar antes '" + recomendado.nombre()
                    + "': ya cumples lo necesario para abordarlo.";
        }
        return "'" + recomendado.nombre() + "' es el siguiente tema recomendado: ya cumples sus prerrequisitos y aún no lo estudias.";
    }

    private void abandonar() {
        orientador.mutateIntentions("Abandonar la consulta " + consulta.numero() + ": Entorno agotó el tiempo de espera; "
                + "sus respuestas tardías se descartarán.");
        System.out.println("[" + orientador.getLocalName() + " | Consulta " + consulta.numero() + "]: abandonada por tiempo de espera en el paso " + step + ".");
        step = FIN;
    }

    private void enviar(int performativa, AID receptor, ObjectNode contenido, String prefijo) {
        ACLMessage mensaje = new ACLMessage(performativa);
        mensaje.addReceiver(receptor);
        mensaje.setLanguage("JSON");
        mensaje.setContent(ContenidoAcl.escribir(contenido));
        mensaje.setConversationId(consulta.conversationId());
        mensaje.setReplyWith(prefijo + "-" + consulta.numero() + "-" + System.nanoTime());
        orientador.send(mensaje);
        mt = MessageTemplate.and(
                MessageTemplate.MatchConversationId(consulta.conversationId()),
                MessageTemplate.MatchInReplyTo(mensaje.getReplyWith())
        );
    }

    private AID buscarServicio(String tipo, String nombrePorDefecto) {
        DFAgentDescription template = new DFAgentDescription();
        ServiceDescription sd = new ServiceDescription();
        sd.setType(tipo);
        template.addServices(sd);
        try {
            DFAgentDescription[] result = DFService.search(orientador, template);
            if (result.length > 0) {
                return result[0].getName();
            }
        } catch (Exception e) {
            System.err.println("[" + orientador.getLocalName() + " | DF]: búsqueda de '" + tipo + "' falló: " + e.getMessage());
        }
        return new AID(nombrePorDefecto, AID.ISLOCALNAME);
    }

    private void registrar(String fase, String texto) {
        traza.add(EntradaTraza.de(orientador.getLocalName(), fase, texto));
    }

    @Override
    public boolean done() {
        return step == FIN;
    }

    @Override
    public int onEnd() {
        orientador.finalizarConsulta();
        return 0;
    }
}
