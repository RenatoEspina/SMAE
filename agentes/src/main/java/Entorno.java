import Agentes.AgenteModeloEstudiante;
import Agentes.AgenteOrientador;
import Agentes.AgenteTutor;
import Agentes.BDIAgent;
import Agentes.Consulta;
import Agentes.ContextoAgentes;
import Agentes.ContenidoAcl;
import Agentes.LlmClient;
import Agentes.RagClient;
import Agentes.RegistroAgentes;
import Aha.Concepto;
import Aha.ConceptoClasificado;
import Aha.ErrorDominio;
import Aha.ModeloDominio;
import Aha.ModeloUsuario;
import Aha.MotorAdaptacion;
import Aha.Parte;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import jade.core.Profile;
import jade.core.ProfileImpl;
import jade.core.Runtime;
import jade.wrapper.AgentContainer;
import jade.wrapper.AgentController;
import jade.wrapper.ControllerException;
import jade.wrapper.StaleProxyException;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

/**
 * Clase central de SMAE: crea el contenedor principal de JADE, inicia los tres agentes, mantiene su
 * registro y expone la pasarela HTTP del contrato C1. Las consultas se procesan de una en una, en
 * orden FIFO, y se entregan al orientador por O2A.
 */
public class Entorno implements RegistroAgentes {

    /** Agentes de SMAE en el orden del contrato C1: nombre local, rol y clase. */
    private static final List<String[]> AGENTES = List.of(
            new String[]{AgenteOrientador.NOMBRE, AgenteOrientador.ROL, "Agentes.AgenteOrientador"},
            new String[]{AgenteModeloEstudiante.NOMBRE, AgenteModeloEstudiante.ROL, "Agentes.AgenteModeloEstudiante"},
            new String[]{AgenteTutor.NOMBRE, AgenteTutor.ROL, "Agentes.AgenteTutor"});

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Pattern STUDENT_ID = Pattern.compile("^[A-Za-z0-9_-]{3,80}$");
    private static final int MAX_QUESTION = 4000;
    private static final int MAX_CUERPO = 256 * 1024;
    private static final int MAX_DOCUMENTOS = 200;

    /** Configuración explícita (las pruebas la construyen; main la lee de variables de entorno). */
    public record Configuracion(String host, int puertoHttp, int puertoJade, String llmBaseUrl, String llmModelo,
                                int maxTokensRespuesta, String managerUrl, String appToken, int maxHistorial,
                                long timeoutConsultaMs, String rutaDominio, String dataDir,
                                String tutorIdentificacion, String decisionAha) {

        public static final String DATA_DIR_POR_DEFECTO = "agentes/data";
        public static final String TUTOR_IDENTIFICACION_POR_DEFECTO = "lexica-primero";
        public static final String TUTOR_IDENTIFICACION_LLM = "llm";
        public static final String DECISION_AHA_POR_DEFECTO = ContextoAgentes.DECISION_AHA_POR_DEFECTO;
        public static final String DECISION_AHA_LLM = ContextoAgentes.DECISION_AHA_LLM;

        public Configuracion(String host, int puertoHttp, int puertoJade, String llmBaseUrl, String llmModelo,
                             int maxTokensRespuesta, String managerUrl, String appToken, int maxHistorial,
                             long timeoutConsultaMs, String rutaDominio) {
            this(host, puertoHttp, puertoJade, llmBaseUrl, llmModelo, maxTokensRespuesta, managerUrl, appToken,
                    maxHistorial, timeoutConsultaMs, rutaDominio,
                    java.nio.file.Path.of(System.getProperty("java.io.tmpdir"),
                            "smae-datos-test-" + java.util.UUID.randomUUID()).toString(),
                    TUTOR_IDENTIFICACION_POR_DEFECTO);
        }

        public Configuracion(String host, int puertoHttp, int puertoJade, String llmBaseUrl, String llmModelo,
                             int maxTokensRespuesta, String managerUrl, String appToken, int maxHistorial,
                             long timeoutConsultaMs, String rutaDominio, String dataDir) {
            this(host, puertoHttp, puertoJade, llmBaseUrl, llmModelo, maxTokensRespuesta, managerUrl, appToken,
                    maxHistorial, timeoutConsultaMs, rutaDominio, dataDir, TUTOR_IDENTIFICACION_POR_DEFECTO);
        }

        /**
         * Sin modo de decisión explícito (constructores que usan las pruebas) se conserva el ciclo
         * MAPE-K completo con el LLM en orientador y modelo-estudiante; main lee SMAE_DECISION_AHA.
         */
        public Configuracion(String host, int puertoHttp, int puertoJade, String llmBaseUrl, String llmModelo,
                             int maxTokensRespuesta, String managerUrl, String appToken, int maxHistorial,
                             long timeoutConsultaMs, String rutaDominio, String dataDir, String tutorIdentificacion) {
            this(host, puertoHttp, puertoJade, llmBaseUrl, llmModelo, maxTokensRespuesta, managerUrl, appToken,
                    maxHistorial, timeoutConsultaMs, rutaDominio, dataDir, tutorIdentificacion, DECISION_AHA_LLM);
        }

        public static Configuracion desdeEntorno(Map<String, String> env) {
            String modoTutor = texto(env, "SMAE_TUTOR_IDENTIFICACION", TUTOR_IDENTIFICACION_POR_DEFECTO);
            if (!TUTOR_IDENTIFICACION_POR_DEFECTO.equals(modoTutor) && !TUTOR_IDENTIFICACION_LLM.equals(modoTutor)) {
                throw new IllegalArgumentException(
                        "SMAE_TUTOR_IDENTIFICACION debe ser 'lexica-primero' o 'llm' (valor recibido: '" + modoTutor + "')");
            }
            String decisionAha = texto(env, "SMAE_DECISION_AHA", DECISION_AHA_POR_DEFECTO);
            if (!DECISION_AHA_POR_DEFECTO.equals(decisionAha) && !DECISION_AHA_LLM.equals(decisionAha)) {
                throw new IllegalArgumentException(
                        "SMAE_DECISION_AHA debe ser 'reglas-primero' o 'llm' (valor recibido: '" + decisionAha + "')");
            }
            return new Configuracion(
                    texto(env, "SMAE_AGENTS_HOST", "127.0.0.1"),
                    entero(env, "SMAE_AGENTS_PORT", 8090),
                    entero(env, "SMAE_JADE_PORT", 1099),
                    texto(env, "LLM_BASE_URL", LlmClient.URL_POR_DEFECTO),
                    texto(env, "LLM_MODEL", LlmClient.MODELO_POR_DEFECTO),
                    entero(env, "SMAE_LLM_MAX_TOKENS_RESPUESTA", LlmClient.MAX_TOKENS_RESPUESTA_POR_DEFECTO),
                    texto(env, "SMAE_MANAGER_URL", RagClient.URL_POR_DEFECTO),
                    texto(env, "SMAE_APP_TOKEN", null),
                    entero(env, "SMAE_MAX_HISTORIAL", BDIAgent.MAX_HISTORIAL_POR_DEFECTO),
                    entero(env, "SMAE_CONSULTA_TIMEOUT_MS", 120000),
                    texto(env, ModeloDominio.VARIABLE_ENTORNO, null),
                    texto(env, "SMAE_DATA_DIR", DATA_DIR_POR_DEFECTO),
                    modoTutor,
                    decisionAha);
        }

        private static String texto(Map<String, String> env, String nombre, String porDefecto) {
            String valor = env.get(nombre);
            return valor == null || valor.isBlank() ? porDefecto : valor.trim();
        }

        private static int entero(Map<String, String> env, String nombre, int porDefecto) {
            String valor = env.get(nombre);
            if (valor == null || valor.isBlank()) {
                return porDefecto;
            }
            try {
                int n = Integer.parseInt(valor.trim());
                if (n < 0) {
                    throw new NumberFormatException();
                }
                return n;
            } catch (NumberFormatException e) {
                throw new IllegalArgumentException(nombre + " debe ser un entero no negativo (valor recibido: '" + valor + "')");
            }
        }
    }

    /** Resultado de validar el cuerpo de POST /consultas: error (400) o los campos normalizados. */
    public record Validacion(String error, String studentId, String question, String workspaceId,
                             List<String> documentIds, List<Consulta.TurnoHistorial> history) {
        public Validacion(String error, String studentId, String question, String workspaceId, List<String> documentIds) {
            this(error, studentId, question, workspaceId, documentIds, List.of());
        }

        public boolean valida() {
            return error == null;
        }

        static Validacion invalida(String error) {
            return new Validacion(error, null, null, null, null, List.of());
        }
    }

    /** Señal para las consultas pendientes cuando Entorno se detiene. */
    private static final class ServicioDetenido extends RuntimeException {
        ServicioDetenido() {
            super("El servicio de agentes se está deteniendo.");
        }
    }

    private final Configuracion cfg;
    private final ModeloDominio dominio;
    private final MotorAdaptacion motor;
    private final Map<String, BDIAgent> registro = new ConcurrentHashMap<>();
    private final AtomicInteger contadorConsultas = new AtomicInteger();
    private final Set<Consulta> pendientes = ConcurrentHashMap.newKeySet();
    private final ExecutorService despachador = Executors.newSingleThreadExecutor(r -> {
        Thread hilo = new Thread(r, "smae-despachador");
        hilo.setDaemon(true);
        return hilo;
    });
    private final ExecutorService hilosHttp = Executors.newVirtualThreadPerTaskExecutor();
    private final CountDownLatch terminado = new CountDownLatch(1);
    private final AtomicBoolean detenido = new AtomicBoolean(false);
    private final List<AgentController> controladores = new ArrayList<>();

    private HttpServer servidor;
    private AgentContainer contenedor;
    private AgentController orientador;

    private Entorno(Configuracion cfg, ModeloDominio dominio) {
        this.cfg = cfg;
        this.dominio = dominio;
        this.motor = new MotorAdaptacion(dominio);
    }

    public static void main(String[] args) {
        try {
            Entorno entorno = iniciar(Configuracion.desdeEntorno(System.getenv()));
            java.lang.Runtime.getRuntime().addShutdownHook(new Thread(entorno::detener, "smae-apagado"));
            entorno.esperarTerminacion();
        } catch (ErrorDominio e) {
            System.err.println("[Entorno] Modelo de dominio inválido: " + e.getMessage());
            System.exit(2);
        } catch (Exception e) {
            System.err.println("[Entorno] No se pudo iniciar SMAE: " + e.getMessage());
            e.printStackTrace();
            System.exit(1);
        }
    }

    /** Inicia una instancia completa: dominio, pasarela HTTP, contenedor JADE y los tres agentes. */
    public static Entorno iniciar(Configuracion cfg) throws IOException {
        ModeloDominio dominio = ModeloDominio.cargar(cfg.rutaDominio());
        Entorno entorno = new Entorno(cfg, dominio);
        try {
            entorno.arrancar();
        } catch (RuntimeException | IOException e) {
            entorno.detener();
            throw e;
        }
        return entorno;
    }

    private void arrancar() throws IOException {
        Runtime rt = Runtime.instance();
        // Nunca cerrar la JVM desde JADE: main usa un shutdown hook y las pruebas arrancan varias instancias
        rt.setCloseVM(false);
        Profile profile = new ProfileImpl();
        profile.setParameter(Profile.MAIN_HOST, "127.0.0.1");
        profile.setParameter(Profile.MAIN_PORT, String.valueOf(cfg.puertoJade()));
        profile.setParameter(Profile.LOCAL_HOST, "127.0.0.1");
        profile.setParameter(Profile.LOCAL_PORT, String.valueOf(cfg.puertoJade()));
        profile.setParameter(Profile.PLATFORM_ID, "SMAE");
        profile.setParameter(Profile.GUI, "false");
        profile.setParameter(Profile.NO_MTP, "true");
        // JADE escribe APDescription.txt en file-dir (por defecto, el directorio actual): se envía fuera del repositorio
        java.nio.file.Path archivosJade = java.nio.file.Path.of(System.getProperty("java.io.tmpdir"), "smae-jade");
        java.nio.file.Files.createDirectories(archivosJade);
        profile.setParameter(Profile.FILE_DIR, archivosJade.toString() + java.io.File.separator);
        contenedor = rt.createMainContainer(profile);
        if (contenedor == null) {
            throw new IllegalStateException("No se pudo crear el contenedor principal de JADE en el puerto " + cfg.puertoJade());
        }

        ContextoAgentes contexto = new ContextoAgentes(dominio, motor,
                new LlmClient(cfg.llmBaseUrl(), cfg.llmModelo(), cfg.maxTokensRespuesta(), LlmClient.TIMEOUT_POR_DEFECTO),
                new RagClient(cfg.managerUrl(), cfg.appToken(), RagClient.TIMEOUT_POR_DEFECTO),
                cfg.maxHistorial(), this,
                java.nio.file.Path.of(cfg.dataDir() == null || cfg.dataDir().isBlank()
                        ? Configuracion.DATA_DIR_POR_DEFECTO
                        : cfg.dataDir()),
                cfg.tutorIdentificacion() == null || cfg.tutorIdentificacion().isBlank()
                        ? Configuracion.TUTOR_IDENTIFICACION_POR_DEFECTO
                        : cfg.tutorIdentificacion(),
                cfg.decisionAha() == null || cfg.decisionAha().isBlank()
                        ? Configuracion.DECISION_AHA_POR_DEFECTO
                        : cfg.decisionAha());
        try {
            for (String[] agente : AGENTES) {
                AgentController controlador = contenedor.createNewAgent(agente[0], agente[2], new Object[]{contexto});
                controladores.add(controlador);
                if (agente[0].equals(AgenteOrientador.NOMBRE)) {
                    orientador = controlador;
                }
                controlador.start();
            }
        } catch (StaleProxyException e) {
            throw new IllegalStateException("No se pudieron iniciar los agentes: " + e.getMessage(), e);
        }

        // La pasarela se enlaza al final: un HttpServer enlazado pero nunca iniciado no libera su puerto con stop().
        // Si el puerto está ocupado, iniciar() llama a detener() y se cierran los agentes y el contenedor.
        HttpServer pasarela = HttpServer.create(new InetSocketAddress(cfg.host(), cfg.puertoHttp()), 0);
        pasarela.setExecutor(hilosHttp);
        pasarela.createContext("/", this::atender);
        pasarela.start();
        servidor = pasarela;
        System.out.println("=== ENTORNO SMAE (BDIS + MAPE-K + AHA) INICIADO: pasarela http://" + cfg.host() + ":" + puertoHttp()
                + ", JADE en el puerto " + cfg.puertoJade() + ", curso '" + dominio.curso() + "' (" + dominio.conceptos().size()
                + " conceptos), LLM " + cfg.llmBaseUrl() + " (" + cfg.llmModelo() + "), gestor " + cfg.managerUrl() + " ===");
    }

    /** Puerto real de la pasarela (útil cuando se configura 0). */
    public int puertoHttp() {
        return servidor.getAddress().getPort();
    }

    public void esperarTerminacion() throws InterruptedException {
        terminado.await();
    }

    /** Apagado ordenado: pasarela, consultas pendientes, agentes (se retiran del DF) y contenedor. */
    public void detener() {
        if (!detenido.compareAndSet(false, true)) {
            return;
        }
        System.out.println("=== DETENIENDO ENTORNO SMAE ===");
        // Primero las consultas pendientes reciben 503; las nuevas también (agentesListos() ya es falso)
        for (Consulta consulta : pendientes) {
            consulta.cancelar();
            consulta.fallar(new ServicioDetenido());
        }
        if (servidor != null) {
            servidor.stop(1);
        }
        despachador.shutdownNow();
        for (AgentController controlador : controladores) {
            try {
                controlador.kill();
            } catch (StaleProxyException e) {
                // el agente ya terminó
            }
        }
        long limite = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (!registro.isEmpty() && System.nanoTime() < limite) {
            try {
                Thread.sleep(50);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        if (contenedor != null) {
            try {
                // Matar la plataforma (no solo el contenedor): AgentContainer.kill() deja vivos a ams y df
                contenedor.getPlatformController().kill();
            } catch (ControllerException e) {
                // la plataforma ya terminó
            }
        }
        hilosHttp.shutdownNow();
        if (cfg.dataDir() != null) {
            java.nio.file.Path dir = java.nio.file.Path.of(cfg.dataDir());
            if (dir.getFileName() != null && dir.getFileName().toString().startsWith("smae-datos-test-")) {
                try (var stream = java.nio.file.Files.walk(dir)) {
                    stream.sorted(java.util.Comparator.reverseOrder())
                            .forEach(p -> {
                                try {
                                    java.nio.file.Files.deleteIfExists(p);
                                } catch (IOException ignored) {
                                }
                            });
                } catch (IOException ignored) {
                }
            }
        }
        terminado.countDown();
    }

    // --- Registro de agentes (RegistroAgentes) ---

    @Override
    public void registrarAgente(String nombre, BDIAgent agente) {
        registro.put(nombre, agente);
        System.out.println("[Entorno] Agente registrado: " + nombre + " (" + registro.size() + "/" + AGENTES.size() + ")");
    }

    @Override
    public void retirarAgente(String nombre) {
        registro.remove(nombre);
        System.out.println("[Entorno] Agente retirado: " + nombre);
    }

    public boolean agentesListos() {
        return !detenido.get() && AGENTES.stream().allMatch(a -> registro.containsKey(a[0]));
    }

    // --- Pasarela HTTP (contrato C1) ---

    private void atender(HttpExchange intercambio) throws IOException {
        try (intercambio) {
            String ruta = intercambio.getRequestURI().getPath();
            String metodo = intercambio.getRequestMethod();
            switch (ruta) {
                case "/health" -> {
                    if (metodo.equals("GET")) {
                        salud(intercambio);
                    } else {
                        enviarError(intercambio, 405, "Método no permitido; usa GET.");
                    }
                }
                case "/dominio" -> {
                    if (metodo.equals("GET")) {
                        dominioHttp(intercambio);
                    } else {
                        enviarError(intercambio, 405, "Método no permitido; usa GET.");
                    }
                }
                case "/consultas" -> {
                    if (metodo.equals("POST")) {
                        consultar(intercambio);
                    } else {
                        enviarError(intercambio, 405, "Método no permitido; usa POST.");
                    }
                }
                default -> {
                    String studentId = extraerEstudianteModelo(ruta);
                    if (studentId != null) {
                        if (metodo.equals("GET")) {
                            obtenerModelo(intercambio, studentId);
                        } else if (metodo.equals("DELETE")) {
                            reiniciarModelo(intercambio, studentId);
                        } else {
                            enviarError(intercambio, 405, "Método no permitido; usa GET o DELETE.");
                        }
                    } else {
                        enviarError(intercambio, 404, "Ruta no encontrada: " + ruta);
                    }
                }
            }
        } catch (RuntimeException e) {
            System.err.println("[Entorno] Error en la pasarela: " + e);
            e.printStackTrace();
        }
    }

    private void salud(HttpExchange intercambio) throws IOException {
        boolean listos = agentesListos();
        ObjectNode salud = JSON.createObjectNode();
        salud.put("ok", listos);
        ArrayNode agentes = salud.putArray("agents");
        for (String[] agente : AGENTES) {
            agentes.addObject().put("name", agente[0]).put("role", agente[1]).put("ready", registro.containsKey(agente[0]));
        }
        salud.putObject("domain").put("course", dominio.curso()).put("concepts", dominio.conceptos().size());
        enviarJson(intercambio, listos ? 200 : 503, salud);
    }

    private static String extraerEstudianteModelo(String ruta) {
        String prefijo = "/estudiantes/";
        String sufijo = "/modelo";
        if (ruta == null || !ruta.startsWith(prefijo) || !ruta.endsWith(sufijo)
                || ruta.length() < prefijo.length() + sufijo.length()) {
            return null;
        }
        String studentId = ruta.substring(prefijo.length(), ruta.length() - sufijo.length());
        return studentId.contains("/") ? null : studentId;
    }

    private void dominioHttp(HttpExchange intercambio) throws IOException {
        ObjectNode r = JSON.createObjectNode();
        r.put("course", dominio.curso());
        ArrayNode partes = r.putArray("parts");
        for (Parte p : dominio.partes()) {
            ObjectNode nodoParte = partes.addObject();
            nodoParte.put("id", p.id());
            nodoParte.put("name", p.nombre());
            ArrayNode conceptos = nodoParte.putArray("concepts");
            for (String cid : p.conceptos()) {
                Concepto c = dominio.buscar(cid).orElseThrow();
                conceptos.addObject().put("id", c.id()).put("name", c.nombre());
            }
        }
        enviarJson(intercambio, 200, r);
    }

    private void obtenerModelo(HttpExchange intercambio, String studentId) throws IOException {
        if (!STUDENT_ID.matcher(studentId).matches()) {
            enviarError(intercambio, 400, "studentId debe ser un texto que coincida con ^[A-Za-z0-9_-]{3,80}$.");
            return;
        }
        if (!agentesListos() || !(registro.get(AgenteModeloEstudiante.NOMBRE) instanceof AgenteModeloEstudiante modeloAgente)) {
            enviarError(intercambio, 503, "Los agentes aún no están listos.");
            return;
        }
        ModeloUsuario.Instantanea inst = modeloAgente.instantaneaDe(studentId);
        ModeloUsuario vista = ModeloUsuario.desde(studentId, inst.known(), inst.visited());
        ObjectNode r = JSON.createObjectNode();
        r.put("studentId", studentId);
        ArrayNode conceptos = r.putArray("concepts");
        for (ConceptoClasificado c : motor.clasificarTodos(vista)) {
            ObjectNode k = conceptos.addObject();
            k.put("id", c.concepto().id());
            k.put("name", c.concepto().nombre());
            k.put("partId", c.concepto().parteId());
            k.put("linkClass", c.clase().valor());
            k.put("known", c.conocido());
            k.set("missing", ContenidoAcl.arreglo(c.faltantes()));
        }
        r.set("known", ContenidoAcl.arreglo(inst.known()));
        r.set("visited", ContenidoAcl.arreglo(inst.visited()));
        ArrayNode log = r.putArray("log");
        for (ModeloUsuario.EntradaAcceso entrada : inst.log()) {
            log.addObject()
                    .put("conceptId", entrada.conceptId())
                    .put("action", entrada.action())
                    .put("consultation", entrada.consultation());
        }
        enviarJson(intercambio, 200, r);
    }

    private void reiniciarModelo(HttpExchange intercambio, String studentId) throws IOException {
        if (!STUDENT_ID.matcher(studentId).matches()) {
            enviarError(intercambio, 400, "studentId debe ser un texto que coincida con ^[A-Za-z0-9_-]{3,80}$.");
            return;
        }
        if (!agentesListos()) {
            enviarError(intercambio, 503, "Los agentes aún no están listos.");
            return;
        }
        ejecutarEnDespachador(intercambio, Consulta.reinicio(studentId));
    }

    private void consultar(HttpExchange intercambio) throws IOException {
        JsonNode cuerpo;
        try (InputStream entrada = intercambio.getRequestBody()) {
            byte[] bytes = entrada.readNBytes(MAX_CUERPO + 1);
            if (bytes.length > MAX_CUERPO) {
                enviarError(intercambio, 400, "El cuerpo supera el tamaño máximo de " + MAX_CUERPO + " bytes.");
                return;
            }
            cuerpo = JSON.readTree(new String(bytes, StandardCharsets.UTF_8));
        } catch (IOException e) {
            enviarError(intercambio, 400, "El cuerpo debe ser JSON válido.");
            return;
        }
        Validacion v = validarConsulta(cuerpo);
        if (!v.valida()) {
            enviarError(intercambio, 400, v.error());
            return;
        }
        if (!agentesListos()) {
            enviarError(intercambio, 503, "Los agentes aún no están listos.");
            return;
        }
        ejecutarEnDespachador(intercambio, new Consulta(v.studentId(), v.question(), v.workspaceId(), v.documentIds(), v.history()));
    }

    private void ejecutarEnDespachador(HttpExchange intercambio, Consulta consulta) throws IOException {
        long limite = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(cfg.timeoutConsultaMs());
        pendientes.add(consulta);
        try {
            despachador.execute(() -> despachar(consulta, limite));
            ObjectNode respuesta = consulta.resultado().get(cfg.timeoutConsultaMs(), TimeUnit.MILLISECONDS);
            enviarJson(intercambio, 200, respuesta);
        } catch (TimeoutException e) {
            consulta.cancelar();
            System.out.println("[Entorno] Consulta " + consulta.numero() + " vencida tras " + cfg.timeoutConsultaMs() + " ms.");
            enviarError(intercambio, 504, "Los agentes no respondieron dentro de " + cfg.timeoutConsultaMs() + " ms.");
        } catch (ExecutionException e) {
            if (e.getCause() instanceof ServicioDetenido) {
                enviarError(intercambio, 503, e.getCause().getMessage());
            } else {
                enviarError(intercambio, 500, "Error interno de los agentes: " + e.getCause().getMessage());
            }
        } catch (RejectedExecutionException | CancellationException e) {
            enviarError(intercambio, 503, "El servicio de agentes se está deteniendo.");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            consulta.cancelar();
            enviarError(intercambio, 503, "El servicio de agentes se está deteniendo.");
        } finally {
            pendientes.remove(consulta);
        }
    }

    /**
     * Hilo único del despachador (FIFO): entrega la consulta al orientador por O2A y espera su fin o su
     * vencimiento antes de entregar la siguiente.
     */
    private void despachar(Consulta consulta, long limite) {
        if (consulta.estaCancelada()) {
            return;
        }
        if (!consulta.esReinicio()) {
            consulta.asignarNumero(contadorConsultas.incrementAndGet());
        }
        try {
            orientador.putO2AObject(consulta, AgentController.ASYNC);
        } catch (StaleProxyException e) {
            consulta.fallar(new ServicioDetenido());
            return;
        }
        try {
            consulta.resultado().get(Math.max(0, limite - System.nanoTime()), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            consulta.cancelar();
        } catch (InterruptedException e) {
            consulta.cancelar();
            Thread.currentThread().interrupt();
        } catch (ExecutionException | CancellationException e) {
            // el hilo HTTP informa el error
        }
    }

    /** Valida el cuerpo de POST /consultas según el contrato C1. */
    public static Validacion validarConsulta(JsonNode cuerpo) {
        if (cuerpo == null || !cuerpo.isObject()) {
            return Validacion.invalida("El cuerpo debe ser un objeto JSON con studentId y question.");
        }
        JsonNode studentId = cuerpo.get("studentId");
        if (studentId == null || !studentId.isTextual() || !STUDENT_ID.matcher(studentId.asText()).matches()) {
            return Validacion.invalida("studentId debe ser un texto que coincida con ^[A-Za-z0-9_-]{3,80}$.");
        }
        JsonNode question = cuerpo.get("question");
        if (question == null || !question.isTextual()) {
            return Validacion.invalida("question debe ser un texto de 1 a " + MAX_QUESTION + " caracteres.");
        }
        String textoCrudo = question.asText();
        if (textoCrudo.length() > MAX_QUESTION || textoCrudo.strip().isEmpty()) {
            return Validacion.invalida("question debe ser un texto de 1 a " + MAX_QUESTION + " caracteres.");
        }
        String pregunta = textoCrudo.strip();
        String workspaceId = null;
        JsonNode workspace = cuerpo.get("workspaceId");
        if (workspace != null && !workspace.isNull()) {
            if (!workspace.isTextual()) {
                return Validacion.invalida("workspaceId debe ser un texto o null.");
            }
            workspaceId = workspace.asText().strip().isEmpty() ? null : workspace.asText().strip();
        }
        List<String> documentIds = null;
        JsonNode documentos = cuerpo.get("documentIds");
        if (documentos != null && !documentos.isNull()) {
            if (!documentos.isArray() || documentos.size() > MAX_DOCUMENTOS) {
                return Validacion.invalida("documentIds debe ser un arreglo de hasta " + MAX_DOCUMENTOS + " textos o null.");
            }
            documentIds = new ArrayList<>();
            for (JsonNode id : documentos) {
                if (!id.isTextual() || id.asText().isBlank()) {
                    return Validacion.invalida("documentIds solo admite textos no vacíos.");
                }
                documentIds.add(id.asText().strip());
            }
        }
        List<Consulta.TurnoHistorial> history = List.of();
        JsonNode historial = cuerpo.get("history");
        if (historial != null && !historial.isNull()) {
            if (!historial.isArray() || historial.size() > 50) {
                return Validacion.invalida("history debe ser un arreglo de hasta 50 mensajes o null.");
            }
            List<Consulta.TurnoHistorial> turnos = new ArrayList<>();
            for (JsonNode item : historial) {
                if (item == null || !item.isObject()) {
                    return Validacion.invalida("history solo admite objetos con role y content.");
                }
                JsonNode roleNode = item.get("role");
                JsonNode contentNode = item.get("content");
                if (roleNode == null || !roleNode.isTextual()) {
                    return Validacion.invalida("history.role debe ser 'user' o 'assistant'.");
                }
                String role = roleNode.asText();
                if (!"user".equals(role) && !"assistant".equals(role)) {
                    return Validacion.invalida("history.role debe ser 'user' o 'assistant'.");
                }
                if (contentNode == null || !contentNode.isTextual() || contentNode.asText().isBlank()
                        || contentNode.asText().length() > MAX_QUESTION) {
                    return Validacion.invalida("history.content debe ser un texto no vacío de hasta " + MAX_QUESTION + " caracteres.");
                }
                turnos.add(new Consulta.TurnoHistorial(role, contentNode.asText().strip()));
            }
            history = List.copyOf(turnos);
        }
        return new Validacion(null, studentId.asText(), pregunta, workspaceId,
                documentIds == null ? null : List.copyOf(documentIds), history);
    }

    private static void enviarError(HttpExchange intercambio, int estado, String mensaje) throws IOException {
        enviarJson(intercambio, estado, JSON.createObjectNode().put("error", mensaje));
    }

    private static void enviarJson(HttpExchange intercambio, int estado, JsonNode cuerpo) throws IOException {
        byte[] bytes = JSON.writeValueAsBytes(cuerpo);
        intercambio.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        intercambio.sendResponseHeaders(estado, bytes.length);
        try (OutputStream salida = intercambio.getResponseBody()) {
            salida.write(bytes);
        }
    }
}
