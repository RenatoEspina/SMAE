package Agentes;

import Aha.ModeloDominio;
import Aha.MotorAdaptacion;
import jade.core.Agent;

import java.nio.file.Path;

/**
 * Configuración compartida que Entorno entrega a cada agente como primer argumento JADE:
 * el modelo de dominio AHA, los clientes LLM y RAG, el tamaño del historial, el registro
 * y el directorio de datos persistentes.
 */
public record ContextoAgentes(ModeloDominio dominio, MotorAdaptacion motor, LlmClient llm, RagClient rag,
                              int maxHistorial, RegistroAgentes registro, Path directorioDatos,
                              String tutorIdentificacion, String decisionAha) {

    public static final String DATA_DIR_POR_DEFECTO = "agentes/data";
    public static final String TUTOR_IDENTIFICACION_POR_DEFECTO = "lexica-primero";
    /** El orientador omite analyze y plan con el LLM cuando la regla AHA ya decide. */
    public static final String DECISION_AHA_POR_DEFECTO = "reglas-primero";
    /** El orientador ejecuta analyze y plan con el LLM en todas las consultas; el registro siempre sigue la regla AHA. */
    public static final String DECISION_AHA_LLM = "llm";

    public ContextoAgentes(ModeloDominio dominio, MotorAdaptacion motor, LlmClient llm, RagClient rag,
                           int maxHistorial, RegistroAgentes registro) {
        this(dominio, motor, llm, rag, maxHistorial, registro, Path.of(DATA_DIR_POR_DEFECTO), TUTOR_IDENTIFICACION_POR_DEFECTO);
    }

    public ContextoAgentes(ModeloDominio dominio, MotorAdaptacion motor, LlmClient llm, RagClient rag,
                           int maxHistorial, RegistroAgentes registro, Path directorioDatos) {
        this(dominio, motor, llm, rag, maxHistorial, registro, directorioDatos, TUTOR_IDENTIFICACION_POR_DEFECTO);
    }

    public ContextoAgentes(ModeloDominio dominio, MotorAdaptacion motor, LlmClient llm, RagClient rag,
                           int maxHistorial, RegistroAgentes registro, Path directorioDatos, String tutorIdentificacion) {
        this(dominio, motor, llm, rag, maxHistorial, registro, directorioDatos, tutorIdentificacion, DECISION_AHA_POR_DEFECTO);
    }

    /** Verdadero si la regla AHA determinista puede decidir sin llamar al LLM. */
    public boolean decisionPorReglas() {
        return !DECISION_AHA_LLM.equalsIgnoreCase(decisionAha);
    }

    /** Contexto leído de variables de entorno, para agentes iniciados sin argumentos. */
    public static ContextoAgentes desdeEntorno() {
        ModeloDominio dominio = ModeloDominio.cargarDesdeEntorno();
        int historial = LlmClient.entero(System.getenv(), "SMAE_MAX_HISTORIAL", BDIAgent.MAX_HISTORIAL_POR_DEFECTO);
        String dir = System.getenv("SMAE_DATA_DIR");
        Path directorioDatos = Path.of(dir == null || dir.isBlank() ? DATA_DIR_POR_DEFECTO : dir.trim());
        String modo = System.getenv("SMAE_TUTOR_IDENTIFICACION");
        String tutorIdentificacion = modo == null || modo.isBlank() ? TUTOR_IDENTIFICACION_POR_DEFECTO : modo.trim();
        String decision = System.getenv("SMAE_DECISION_AHA");
        String decisionAha = decision == null || decision.isBlank() ? DECISION_AHA_POR_DEFECTO : decision.trim();
        return new ContextoAgentes(dominio, new MotorAdaptacion(dominio), new LlmClient(),
                RagClient.desdeEntorno(System.getenv()), historial, RegistroAgentes.NINGUNO, directorioDatos, tutorIdentificacion,
                decisionAha);
    }

    public static ContextoAgentes de(Agent agente) {
        Object[] args = agente.getArguments();
        if (args != null && args.length > 0 && args[0] instanceof ContextoAgentes contexto) {
            return contexto;
        }
        return desdeEntorno();
    }
}
