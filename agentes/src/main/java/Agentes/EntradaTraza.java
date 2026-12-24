package Agentes;

/**
 * Entrada de la traza del contrato C1: qué agente, en qué fase de MAPE-K y qué percibió, analizó,
 * planificó o ejecutó. Cada agente devuelve sus entradas y el orientador las une en orden.
 */
public record EntradaTraza(String agent, String phase, String text) {

    private static final int MAX_TEXTO = 600;

    public static EntradaTraza de(String agente, String fase, String texto) {
        String limpio = texto == null ? "" : texto.strip();
        if (limpio.length() > MAX_TEXTO) {
            limpio = limpio.substring(0, MAX_TEXTO) + "…";
        }
        return new EntradaTraza(agente, fase, limpio);
    }
}
