package Aha;

/**
 * Anotación de enlaces de AHA: bueno (azul, recomendado), neutral (morado, ya visitado)
 * y malo (negro, requisitos sin cumplir).
 */
public enum ClaseEnlace {
    BUENO("bueno"),
    NEUTRAL("neutral"),
    MALO("malo");

    private final String valor;

    ClaseEnlace(String valor) {
        this.valor = valor;
    }

    /** Valor usado en el contrato C1 y en el contenido ACL. */
    public String valor() {
        return valor;
    }

    public static ClaseEnlace desdeValor(String valor) {
        for (ClaseEnlace c : values()) {
            if (c.valor.equals(valor)) {
                return c;
            }
        }
        throw new IllegalArgumentException("Clase de enlace desconocida: " + valor);
    }
}
