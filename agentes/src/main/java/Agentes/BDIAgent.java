package Agentes;

import jade.core.Agent;
import jade.core.behaviours.Behaviour;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public abstract class BDIAgent extends Agent {

    public static final String HISTORIAL = "Historial de interacciones -> ";
    public static final String HISTORIAL_VACIO = HISTORIAL + "ninguna";
    public static final int MAX_HISTORIAL_POR_DEFECTO = 8;

    // K (Knowledge Base de MAPE-K) extendido a BDIS (Beliefs, Desires, Intentions, Skills)
    protected String beliefs = "";
    protected String desires = "";
    protected String intentions = "";
    protected String skills = "";

    // Conciencia de sesión: número de consulta atendida en esta ejecución (reemplaza la iteración del mercado)
    protected int consultationNumber = 0;

    // El servicio corre indefinidamente: el historial de BELIEFS conserva solo las últimas N entradas
    protected int maxHistory = MAX_HISTORIAL_POR_DEFECTO;

    protected LlmClient llmClient;

    public void setSessionContext(int consultationNumber) {
        this.consultationNumber = consultationNumber;
    }

    public int getConsultationNumber() {
        return consultationNumber;
    }

    public void setMaxHistory(int maxHistory) {
        this.maxHistory = Math.max(1, maxHistory);
    }

    public int getMaxHistory() {
        return maxHistory;
    }

    public void setLlmClient(LlmClient llmClient) {
        this.llmClient = llmClient;
    }

    public LlmClient getLlmClient() {
        if (llmClient == null) {
            llmClient = new LlmClient();
        }
        return llmClient;
    }

    // --- Gestión y Mutación de BDIS ---
    public String getBeliefs() {
        return beliefs;
    }

    public void setBeliefs(String beliefsPrompt) {
        this.beliefs = beliefsPrompt;
        logStateMutation("BELIEFS", this.beliefs);
    }

    public void mutateBeliefs(String feedbackInfo) {
        String entry = sanitize(feedbackInfo);
        if (this.beliefs.isEmpty()) {
            this.beliefs = entry;
        } else if (this.beliefs.contains(HISTORIAL_VACIO)) {
            this.beliefs = this.beliefs.replace(HISTORIAL_VACIO, HISTORIAL + entry);
        } else {
            int index = this.beliefs.lastIndexOf(HISTORIAL);
            if (index < 0) {
                this.beliefs += " | " + entry;
            } else {
                // Historial acotado: se agregan entradas al final y se descartan las más antiguas
                int start = index + HISTORIAL.length();
                List<String> entries = new ArrayList<>(Arrays.asList(this.beliefs.substring(start).split(" \\| ")));
                entries.add(entry);
                while (entries.size() > maxHistory) {
                    entries.removeFirst();
                }
                this.beliefs = this.beliefs.substring(0, start) + String.join(" | ", entries);
            }
        }
        logStateMutation("BELIEFS", this.beliefs);
    }

    /**
     * Refleja estado estructurado en el string de BELIEFS por reemplazo regex, como
     * {@code updatePriceInBeliefs} de Parte 5: reemplaza el primer segmento "Clave -> valor".
     */
    public void updateBeliefSegment(String key, String value) {
        String segment = key + " -> " + sanitize(value);
        Matcher matcher = Pattern.compile(Pattern.quote(key + " -> ") + "[^|]*?(?= \\| |$)").matcher(this.beliefs);
        String updated;
        if (matcher.find()) {
            updated = this.beliefs.substring(0, matcher.start()) + segment + this.beliefs.substring(matcher.end());
        } else if (this.beliefs.contains(HISTORIAL)) {
            int index = this.beliefs.lastIndexOf(HISTORIAL);
            updated = this.beliefs.substring(0, index) + segment + " | " + this.beliefs.substring(index);
        } else {
            updated = this.beliefs.isEmpty() ? segment : this.beliefs + " | " + segment;
        }
        setBeliefs(updated);
    }

    public String getDesires() {
        return desires;
    }

    public void setDesires(String desiresPrompt) {
        this.desires = desiresPrompt;
    }

    public String getIntentions() {
        return intentions;
    }

    public void setIntentions(String intentionsPrompt) {
        this.intentions = intentionsPrompt;
        logStateMutation("INTENTIONS", this.intentions);
    }

    public void mutateIntentions(String newIntentionPlan) {
        this.intentions = newIntentionPlan;
        logStateMutation("INTENTIONS", this.intentions);
    }

    public String getSkills() {
        return skills;
    }

    public void setSkills(String skillsPrompt) {
        this.skills = skillsPrompt;
    }

    public void adoptIntention(String intentionPrompt, Behaviour behaviour) {
        mutateIntentions(intentionPrompt);
        addBehaviour(behaviour);
    }

    private void logStateMutation(String component, String newValue) {
        System.out.println("[" + getLocalName() + " | Consulta " + consultationNumber + " | Mutación " + component + "]: " + newValue);
    }

    /** Las entradas no pueden contener el separador de segmentos " | ". */
    private static String sanitize(String text) {
        return text == null ? "" : text.replace('|', '/').replaceAll("\\s+", " ").trim();
    }

    // --- K (Knowledge Base): Rescata todo el contexto BDIS + Conciencia de Sesión ---
    public String getKnowledgePrompt() {
        return "=== KNOWLEDGE BASE (BDIS) ===\n"
                + "CONTEXTO DE SESIÓN: Atiendes la consulta número " + consultationNumber
                + " de esta ejecución de SMAE, un servicio continuo de apoyo estudiantil (no hay un número máximo de consultas;"
                + " tus BELIEFS conservan solo las últimas " + maxHistory + " interacciones).\n"
                + "BELIEFS (Lo que creo del mundo): " + beliefs + "\n"
                + "DESIRES (Mi objetivo): " + desires + "\n"
                + "INTENTIONS (Intención actual): " + intentions + "\n"
                + "SKILLS (Habilidades permitidas): " + skills + "\n";
    }

    // --- A (Analyze) de MAPE-K ---
    public String analyzeWithLlm(String monitorPerceptionPrompt, String analysisTaskPrompt) {
        String systemPrompt = "Eres el módulo ANALYZE (MAPE-K) de un agente BDIS de apoyo estudiantil, consciente de la consulta que atiende en la sesión actual. "
                + "Analiza en una sola oración la percepción frente a tus BELIEFS, DESIRES, INTENTIONS y SKILLS, según el modelo adaptativo AHA (conceptos buenos, neutrales y malos).";
        String userPrompt = getKnowledgePrompt()
                + "\n[MONITOR / RETROALIMENTACIÓN]: " + monitorPerceptionPrompt
                + "\n[TAREA DE ANÁLISIS]: " + analysisTaskPrompt;
        return getLlmClient().askLlm(systemPrompt, userPrompt);
    }

    // --- P (Plan) de MAPE-K ---
    public String planWithLlm(String analysisResultPrompt, String planFormatInstructions) {
        String systemPrompt = "Eres el módulo PLAN (MAPE-K) de un agente BDIS de apoyo estudiantil. "
                + "Debes plantear un plan usando ÚNICAMENTE tus SKILLS registradas para alcanzar tus DESIRES según tus BELIEFS y la consulta actual. "
                + "Responde ÚNICAMENTE con el comando exacto solicitado, sin texto adicional.";
        String userPrompt = getKnowledgePrompt()
                + "\n[ANÁLISIS]: " + analysisResultPrompt
                + "\n[FORMATO DE PLAN]: " + planFormatInstructions;
        return getLlmClient().askLlm(systemPrompt, userPrompt);
    }
}
