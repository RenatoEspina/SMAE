package Comportamientos;

import Agentes.*;

import jade.core.behaviours.CyclicBehaviour;

import java.util.ArrayList;
import java.util.List;

public abstract class MapekCyclicBehaviour extends CyclicBehaviour {
    protected final BDIAgent bdiAgent;

    // Traza del ciclo actual (contrato C1): cada agente devuelve la suya en la respuesta ACL
    private final List<EntradaTraza> trace = new ArrayList<>();

    public MapekCyclicBehaviour(BDIAgent agent) {
        super(agent);
        this.bdiAgent = agent;
    }

    @Override
    public final void action() {
        // 1. MONITOR (M): Capturar evento/mensaje del entorno como prompt
        String perception = monitor();
        if (perception == null) {
            block();
            return;
        }
        trace.clear();
        recordTrace("monitor", perception);

        try {
            // 2. ANALYZE (A): Razonar sobre la percepción y el Knowledge Base (K - BDI)
            String analysis = analyze(perception);
            System.out.println("[" + bdiAgent.getLocalName() + " | MAPE-K Analyze]: " + analysis);
            recordTrace("analyze", analysis);

            // 3. PLAN (P): Trazar el plan de acción con el LLM
            String plan = plan(analysis);
            System.out.println("[" + bdiAgent.getLocalName() + " | MAPE-K Plan]: " + plan);
            recordTrace("plan", plan);

            // 4. EXECUTE (E): Ejecutar el plan en el entorno JADE y actualizar K
            execute(plan);
        } catch (RuntimeException e) {
            System.err.println("[" + bdiAgent.getLocalName() + " | MAPE-K Error]: " + e);
            e.printStackTrace();
            onFailure(e);
        }
    }

    protected void recordTrace(String phase, String text) {
        trace.add(EntradaTraza.de(bdiAgent.getLocalName(), phase, text));
    }

    protected List<EntradaTraza> getTrace() {
        return List.copyOf(trace);
    }

    /** Responder FAILURE al mensaje en curso para que el orientador no espere indefinidamente. */
    protected void onFailure(RuntimeException error) {
    }

    protected abstract String monitor();
    protected abstract String analyze(String perceptionPrompt);
    protected abstract String plan(String analysisPrompt);
    protected abstract void execute(String planPrompt);
}
