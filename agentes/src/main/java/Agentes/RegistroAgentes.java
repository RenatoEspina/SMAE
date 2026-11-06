package Agentes;

/**
 * Registro de agentes activos que mantiene Entorno (como registerSeller/registerBuyer en Parte 5).
 * Entorno está en el paquete por defecto, por eso los agentes lo reciben como argumento.
 */
public interface RegistroAgentes {

    void registrarAgente(String nombre, BDIAgent agente);

    void retirarAgente(String nombre);

    /** Registro vacío para agentes iniciados fuera de Entorno. */
    RegistroAgentes NINGUNO = new RegistroAgentes() {
        public void registrarAgente(String nombre, BDIAgent agente) {
        }

        public void retirarAgente(String nombre) {
        }
    };
}
