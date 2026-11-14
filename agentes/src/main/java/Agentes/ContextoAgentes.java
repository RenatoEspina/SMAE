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
                              int maxHistorial, RegistroAgentes registro, Path directorioDatos) {

    public static final String DATA_DIR_POR_DEFECTO = "agentes/data";

    public ContextoAgentes(ModeloDominio dominio, MotorAdaptacion motor, LlmClient llm, RagClient rag,
                           int maxHistorial, RegistroAgentes registro) {
        this(dominio, motor, llm, rag, maxHistorial, registro, Path.of(DATA_DIR_POR_DEFECTO));
    }

    /** Contexto leído de variables de entorno, para agentes iniciados sin argumentos. */
    public static ContextoAgentes desdeEntorno() {
        ModeloDominio dominio = ModeloDominio.cargarDesdeEntorno();
        int historial = LlmClient.entero(System.getenv(), "SMAE_MAX_HISTORIAL", BDIAgent.MAX_HISTORIAL_POR_DEFECTO);
        String dir = System.getenv("SMAE_DATA_DIR");
        Path directorioDatos = Path.of(dir == null || dir.isBlank() ? DATA_DIR_POR_DEFECTO : dir.trim());
        return new ContextoAgentes(dominio, new MotorAdaptacion(dominio), new LlmClient(),
                RagClient.desdeEntorno(System.getenv()), historial, RegistroAgentes.NINGUNO, directorioDatos);
    }

    public static ContextoAgentes de(Agent agente) {
        Object[] args = agente.getArguments();
        if (args != null && args.length > 0 && args[0] instanceof ContextoAgentes contexto) {
            return contexto;
        }
        return desdeEntorno();
    }
}
