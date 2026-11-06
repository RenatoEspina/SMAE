package Agentes;

import Aha.ModeloDominio;
import Aha.MotorAdaptacion;
import jade.core.Agent;

/**
 * Configuración compartida que Entorno entrega a cada agente como primer argumento JADE:
 * el modelo de dominio AHA, los clientes LLM y RAG, el tamaño del historial y el registro.
 */
public record ContextoAgentes(ModeloDominio dominio, MotorAdaptacion motor, LlmClient llm, RagClient rag,
                              int maxHistorial, RegistroAgentes registro) {

    /** Contexto leído de variables de entorno, para agentes iniciados sin argumentos. */
    public static ContextoAgentes desdeEntorno() {
        ModeloDominio dominio = ModeloDominio.cargarDesdeEntorno();
        int historial = LlmClient.entero(System.getenv(), "SMAE_MAX_HISTORIAL", BDIAgent.MAX_HISTORIAL_POR_DEFECTO);
        return new ContextoAgentes(dominio, new MotorAdaptacion(dominio), new LlmClient(),
                RagClient.desdeEntorno(System.getenv()), historial, RegistroAgentes.NINGUNO);
    }

    public static ContextoAgentes de(Agent agente) {
        Object[] args = agente.getArguments();
        if (args != null && args.length > 0 && args[0] instanceof ContextoAgentes contexto) {
            return contexto;
        }
        return desdeEntorno();
    }
}
