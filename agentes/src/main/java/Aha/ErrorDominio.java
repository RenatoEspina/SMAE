package Aha;

/**
 * Error de carga del modelo de dominio AHA: JSON inválido, expresiones de requisitos
 * mal formadas, conceptos desconocidos o fragmentos condicionales desbalanceados.
 */
public class ErrorDominio extends RuntimeException {
    public ErrorDominio(String mensaje) {
        super(mensaje);
    }

    public ErrorDominio(String mensaje, Throwable causa) {
        super(mensaje, causa);
    }
}
